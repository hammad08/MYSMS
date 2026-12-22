import { Inject, Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../auth/prisma.service';
import { AuthUser } from '../../auth/auth.types';
import { conflict, forbidden, notFound } from '../../auth/errors';
import { AuditService } from '../../audit/audit.service';
import { idempotencyKey, resendKey } from './idempotency';
import {
  BatchKind, EnqueueItem, EnqueueMeta, EnqueueResult, FINAL_SENT, OUTBOX_QUEUE, OutboxQueue, OutboxStatus, STATUSES, isRetryableCode,
} from './outbox.types';

@Injectable()
export class OutboxService {
  private readonly logger = new Logger('Outbox');
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Inject(OUTBOX_QUEUE) private readonly queue: OutboxQueue,
  ) {}

  /** Creates the batch and one outbox row per (student, guardian); existing idempotency keys are skipped, not errors. */
  async enqueueBatch(kind: BatchKind, items: EnqueueItem[], meta: EnqueueMeta): Promise<EnqueueResult> {
    const keyed = new Map<string, EnqueueItem>();
    for (const it of items) {
      const k = idempotencyKey(kind, it.contentId, it.studentId, it.guardianId, it.termOrDate ?? '');
      if (!keyed.has(k)) keyed.set(k, it); // duplicates inside one call collapse to one row
    }
    const keys = [...keyed.keys()];
    const db = this.prisma as any;

    const { batchId, existing } = await db.$transaction(async (tx: any) => {
      const existingRows: { idempotency_key: string; status: OutboxStatus }[] = keys.length
        ? await tx.messageOutbox.findMany({ where: { idempotency_key: { in: keys } }, select: { idempotency_key: true, status: true } })
        : [];
      const taken = new Map(existingRows.map((r) => [r.idempotency_key, r.status]));
      const batch = await tx.messageBatch.create({
        data: { kind, created_by: meta.createdBy, audience: meta.audience, session_id: meta.sessionId ?? null, term_id: meta.termId ?? null },
      });
      const fresh = keys.filter((k) => !taken.has(k));
      if (fresh.length) {
        await tx.messageOutbox.createMany({
          // skipDuplicates also covers a concurrent insert of the same key between our read and write.
          skipDuplicates: true,
          data: fresh.map((k) => {
            const it = keyed.get(k)!;
            return {
              batch_id: batch.id, student_id: it.studentId, guardian_id: it.guardianId, to_e164: it.toE164,
              template_id: it.templateId, payload: it.payload, idempotency_key: k, status: 'pending',
            };
          }),
        });
      }
      return { batchId: batch.id as string, existing: taken };
    });

    const mine: { id: string }[] = await db.messageOutbox.findMany({ where: { batch_id: batchId, status: 'pending' }, select: { id: true } });
    const mineIds = mine.map((r) => r.id);
    await this.queueRows(mineIds);

    const skipped = [...existing].map(([k, status]) => ({
      student_id: keyed.get(k)!.studentId, guardian_id: keyed.get(k)!.guardianId, reason: 'already_sent_or_queued' as const, status,
    }));
    await this.audit.record({
      actor: meta.createdBy, action: `${kind}.send_batch`, entityType: 'message_batch', entityId: batchId,
      after: { kind, audience: meta.audience, created: mineIds.length, skipped_duplicates: skipped.length },
    });
    return { batch_id: batchId, created: mineIds.length, skipped_duplicates: skipped.length, skipped };
  }

  /** pending/failed -> queued first (so the worker sees a queued row), then add the jobs. If Redis fails, revert. */
  private async queueRows(ids: string[], from: OutboxStatus = 'pending'): Promise<void> {
    if (!ids.length) return;
    const db = this.prisma as any;
    await db.messageOutbox.updateMany({ where: { id: { in: ids }, status: from }, data: { status: 'queued', queued_at: new Date() } });
    try {
      await this.queue.addBulk(ids);
    } catch (e) {
      this.logger.error(`Could not queue ${ids.length} message(s): ${(e as Error).message}`);
      await db.messageOutbox.updateMany({ where: { id: { in: ids }, status: 'queued' }, data: { status: from } });
    }
  }

  /** Worker bootstrap sweep: queue rows left pending (e.g. Redis was down when they were created). */
  async requeuePending(limit = 1000): Promise<number> {
    const rows: { id: string }[] = await (this.prisma as any).messageOutbox.findMany({ where: { status: 'pending' }, select: { id: true }, take: limit });
    await this.queueRows(rows.map((r) => r.id));
    return rows.length;
  }

  /** Explicit resend of an already processed row: new row, new key (root key + resend counter), audited. */
  async resend(outboxId: string, user: AuthUser) {
    const db = this.prisma as any;
    const row = await db.messageOutbox.findUnique({ where: { id: outboxId } });
    if (!row) throw notFound('Message not found');
    await this.assertBatchAccess(row.batch_id, user);
    if (row.status === 'pending' || row.status === 'queued') throw conflict('Message is still waiting to be sent');
    const payload = (row.payload ?? {}) as Record<string, unknown>;
    const rootKey = ((payload._resend as { root_key?: string } | undefined)?.root_key) ?? row.idempotency_key;
    for (let n = 1; n <= 50; n++) {
      const key = resendKey(rootKey, n);
      if (await db.messageOutbox.findUnique({ where: { idempotency_key: key } })) continue;
      const created = await db.messageOutbox.create({
        data: {
          batch_id: row.batch_id, student_id: row.student_id, guardian_id: row.guardian_id, to_e164: row.to_e164, template_id: row.template_id,
          payload: { ...payload, _resend: { root_key: rootKey, n, of: row.id } }, idempotency_key: key, status: 'pending',
        },
      });
      await this.queueRows([created.id]);
      await this.audit.record({
        actor: user.id, action: 'message.resend', entityType: 'message_outbox', entityId: created.id,
        before: { id: row.id, status: row.status }, after: { id: created.id, batch_id: row.batch_id, resend_n: n },
      });
      return this.toMessage(created, await this.studentRef(row.student_id));
    }
    throw conflict('Too many resends for this message');
  }

  // ---- reads -------------------------------------------------------------------------------

  private async assertBatchAccess(batchId: string, user: AuthUser) {
    const batch = await (this.prisma as any).messageBatch.findUnique({ where: { id: batchId } });
    if (!batch) throw notFound('Batch not found');
    if (user.role === 'admin') return batch;
    if (user.role === 'teacher' && batch.created_by === user.id) return batch; // teachers: only their own batches
    throw forbidden();
  }

  async counts(batchId: string) {
    const groups: { status: OutboxStatus; _count: { _all: number } }[] = await (this.prisma as any).messageOutbox.groupBy({
      by: ['status'], where: { batch_id: batchId }, _count: { _all: true },
    });
    const c: Record<string, number> = { total: 0 };
    for (const s of STATUSES) c[s] = 0;
    for (const g of groups) { c[g.status] = g._count._all; c.total += g._count._all; }
    return c;
  }

  private async batchView(batch: any, skipped?: number) {
    return {
      id: batch.id, kind: batch.kind, created_by: batch.created_by, created_at: batch.created_at,
      counts: await this.counts(batch.id), ...(skipped !== undefined ? { skipped_duplicates: skipped } : {}),
    };
  }

  async getBatch(id: string, user: AuthUser) {
    return this.batchView(await this.assertBatchAccess(id, user));
  }

  private async studentRef(id: string) {
    const s = await (this.prisma as any).student?.findUnique?.({ where: { id }, select: { id: true, admission_no: true, full_name: true } });
    return s ?? { id };
  }

  private toMessage(r: any, student: any) {
    return {
      id: r.id, batch_id: r.batch_id, student, guardian_id: r.guardian_id, to_e164: r.to_e164, status: r.status, attempts: r.attempts,
      ...(r.error_code ? { error_code: r.error_code } : {}), ...(r.error_message ? { error_message: r.error_message } : {}),
      retryable: r.status === 'failed' && isRetryableCode(r.error_code), sent_at: r.sent_at ?? null, updated_at: r.updated_at,
    };
  }

  async listMessages(batchId: string, user: AuthUser, q: { page?: number; page_size?: number; status?: string }) {
    await this.assertBatchAccess(batchId, user);
    const page = q.page ?? 1, pageSize = q.page_size ?? 50;
    const where = { batch_id: batchId, ...(q.status ? { status: q.status } : {}) };
    const db = this.prisma as any;
    const [rows, total] = await Promise.all([
      db.messageOutbox.findMany({
        where, orderBy: [{ updated_at: 'desc' }, { id: 'asc' }], skip: (page - 1) * pageSize, take: pageSize,
        include: { student: { select: { id: true, admission_no: true, full_name: true } } },
      }),
      db.messageOutbox.count({ where }),
    ]);
    return { data: rows.map((r: any) => this.toMessage(r, r.student ?? { id: r.student_id })), meta: { page, page_size: pageSize, total } };
  }

  // ---- retry -------------------------------------------------------------------------------

  /** Re-queue failed rows whose error is retryable. Invalid numbers / unapproved templates are left alone. */
  async retryBatch(batchId: string, user: AuthUser) {
    const batch = await this.assertBatchAccess(batchId, user);
    const db = this.prisma as any;
    const failed: { id: string; error_code: string | null }[] = await db.messageOutbox.findMany({
      where: { batch_id: batchId, status: 'failed' }, select: { id: true, error_code: true },
    });
    const ids = failed.filter((r) => isRetryableCode(r.error_code)).map((r) => r.id);
    if (ids.length) {
      await this.queueRows(ids, 'failed');
      await this.audit.record({ actor: user.id, action: 'batch.retry', entityType: 'message_batch', entityId: batchId, after: { requeued: ids.length } });
    }
    return this.batchView(batch);
  }

  async retryMessage(id: string, user: AuthUser) {
    const db = this.prisma as any;
    const row = await db.messageOutbox.findUnique({ where: { id } });
    if (!row) throw notFound('Message not found');
    await this.assertBatchAccess(row.batch_id, user);
    if (row.status !== 'failed') throw conflict(`Only failed messages can be retried (status is ${row.status})`);
    if (!isRetryableCode(row.error_code)) throw conflict(`Error ${row.error_code} is not retryable; fix the number or template first`);
    await this.queueRows([id], 'failed');
    await this.audit.record({ actor: user.id, action: 'message.retry', entityType: 'message_outbox', entityId: id, before: { status: row.status, error_code: row.error_code } });
    const fresh = (await db.messageOutbox.findUnique({ where: { id } })) ?? row;
    return this.toMessage(fresh, await this.studentRef(row.student_id));
  }
}

export { FINAL_SENT };
