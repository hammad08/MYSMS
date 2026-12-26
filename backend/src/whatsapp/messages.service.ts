import { Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { HashService } from '../common/crypto/hash.service';
import { ApiError } from '../common/errors/api-error';
import { maskPhone } from '../common/http/mask';
import { paginate } from '../common/http/pagination';
import { StaffAccessService } from '../staff/staff-access.service';
import { RequestContext } from '../tenancy/request-context';
import { TeacherScopeService } from '../tenancy/teacher-scope.service';
import { TenantTx } from '../tenancy/tenant-tx';
import type { Tx } from '../tenancy/prisma-client';
import { noticeKey } from './enqueue.service';
import { BatchListQuery, MessageListQuery } from './messages.dto';

const STATUSES = ['pending', 'sent', 'delivered', 'read', 'failed', 'skipped', 'cancelled'] as const;
const iso = (d: Date | string | null) => (d ? new Date(d).toISOString() : null);

interface MsgRow {
  id: string; batch_id: string; student_id: string; student_name: string | null; admission_no: string | null; kind: string; status: string; template_name: string;
  language: string; recipient_e164: string | null; attempts: number; error_code: string | null; error_message: string | null;
  sent_at: Date | null; delivered_at: Date | null; read_at: Date | null; created_at: Date; updated_at: Date;
}

/** Never includes the full number, the Meta message id, the variables or the PDF path. */
const messageView = (r: MsgRow) => ({
  id: r.id, batch_id: r.batch_id, student_id: r.student_id, student_name: r.student_name, admission_no: r.admission_no, kind: r.kind, status: r.status,
  template_name: r.template_name, language: r.language, recipient_masked: r.recipient_e164 ? maskPhone(r.recipient_e164) : null, attempts: r.attempts,
  error_code: r.error_code, error_message: r.error_message, sent_at: iso(r.sent_at), delivered_at: iso(r.delivered_at), read_at: iso(r.read_at),
  created_at: iso(r.created_at), updated_at: iso(r.updated_at),
});

const MSG_SELECT = `SELECT m.id, m.batch_id, m.student_id, s.name AS student_name, s.admission_no, m.kind, m.status, m.template_name, m.language, m.recipient_e164,
  m.attempts, m.error_code, m.error_message, m.sent_at, m.delivered_at, m.read_at, m.created_at, m.updated_at
  FROM messages m LEFT JOIN students s ON s.school_id = m.school_id AND s.id = m.student_id`;

/** Results a teacher may see and send again: of the children now in their sections, and those sent for these sections. ? is the list of sections. */
const OWN_RESULT = `(m.kind = 'result' AND m.id IN (SELECT r.id FROM messages r JOIN message_batches b ON b.school_id = r.school_id AND b.id = r.batch_id, (SELECT ?::text[] AS ids) own
  WHERE r.kind = 'result' AND (b.ref->>'section_id' = ANY(own.ids) OR EXISTS (SELECT 1 FROM enrollments e WHERE e.student_id = r.student_id AND e.academic_year_id::text = b.ref->>'session_id' AND e.deleted_at IS NULL AND e.section_id::text = ANY(own.ids)))))`;

/**
 * What a teacher may see: SQL conditions on message_batches b and on messages m. Results and diaries belong to the section; a
 * notice to the teacher who wrote it, and of an admin's send of it they see only the children now in their own sections.
 */
interface Seen { batch: string; message: string }

@Injectable()
export class MessagesService {
  constructor(private readonly tenant: TenantTx, private readonly audit: AuditService, private readonly hash: HashService, private readonly scope: TeacherScopeService,
    private readonly access: StaffAccessService, private readonly ctx: RequestContext) {}

  /** Null for an admin, who sees all. Otherwise adds two parameters. What the conditions leave out looks as if it did not exist. */
  private async seen(params: unknown[]): Promise<Seen | null> {
    const own = await this.scope.sectionIds();
    if (!own) return null;
    const [results, diary, notices] = [await this.access.canSend('results'), await this.access.canSend('diary'), await this.access.canSend('notices')];
    params.push(own, this.ctx.auth!.userId);
    const ids = `$${params.length - 1}::text[]`, me = `$${params.length}::uuid`;
    const section = `b.ref->>'section_id' = ANY(${ids})`;
    const wrote = `EXISTS (SELECT 1 FROM notices n WHERE n.id::text = b.ref->>'notice_id' AND n.created_by = ${me})`;
    // In the current session, as StudentAccessService decides: assignments of last session stay, its pupils may not be theirs now.
    const child = (m: string) => `EXISTS (SELECT 1 FROM enrollments e WHERE e.student_id = ${m}.student_id AND e.deleted_at IS NULL AND e.section_id::text = ANY(${ids})
      AND NOT EXISTS (SELECT 1 FROM academic_years y WHERE y.school_id = e.school_id AND y.is_current AND y.deleted_at IS NULL AND y.id <> e.academic_year_id))`;
    return {
      batch: `((${results} AND b.kind = 'result' AND ${section}) OR (${diary} AND b.kind = 'diary' AND ${section})
        OR (${notices} AND b.kind = 'notice' AND ${wrote} AND EXISTS (SELECT 1 FROM messages x WHERE x.school_id = b.school_id AND x.batch_id = b.id AND ${child('x')})))`,
      message: `((${results} AND ${OWN_RESULT.replace('?::text[]', ids)}) OR (${diary} AND m.kind = 'diary' AND EXISTS (SELECT 1 FROM message_batches b WHERE b.id = m.batch_id AND ${section}))
        OR (${notices} AND m.kind = 'notice' AND ${child('m')} AND EXISTS (SELECT 1 FROM message_batches b WHERE b.id = m.batch_id AND ${wrote})))`,
    };
  }

  async list(q: MessageListQuery) {
    const params: unknown[] = [], seen = await this.seen(params), where = seen ? [seen.message] : [];
    return this.tenant.run(async (db) => {
      const add = (sql: string, v: unknown) => { params.push(v); where.push(sql.replace('?', `$${params.length}`)); };
      if (q.batchId) add('m.batch_id = ?::uuid', q.batchId);
      if (q.studentId) add('m.student_id = ?::uuid', q.studentId);
      if (q.status) add('m.status = ?', q.status);
      if (q.kind) add('m.kind = ?', q.kind);
      const w = where.length ? ` WHERE ${where.join(' AND ')}` : '';
      const total = Number((await db.$queryRawUnsafe<{ n: number }[]>(`SELECT count(*)::int AS n FROM messages m${w}`, ...params))[0].n);
      const rows = await db.$queryRawUnsafe<MsgRow[]>(`${MSG_SELECT}${w} ORDER BY m.created_at DESC, m.id LIMIT ${q.page_size} OFFSET ${(q.page - 1) * q.page_size}`, ...params);
      return paginate(rows.map(messageView), total, q);
    });
  }

  private async batchRows(db: Tx, seen: Seen | null, where: string, params: unknown[], tail = '') {
    const counts = STATUSES.map((s) => `count(m.id) FILTER (WHERE m.status = '${s}')::int AS c_${s}`).join(', ');
    return db.$queryRawUnsafe<any[]>(
      `SELECT b.id, b.kind, b.label, b.ref, b.created_by_name, b.total, b.skipped, b.duplicates, b.cancelled_at, b.created_at, ${counts}
       FROM message_batches b LEFT JOIN messages m ON m.school_id = b.school_id AND m.batch_id = b.id${seen ? ` AND ${seen.message}` : ''} WHERE ${where} GROUP BY b.id ORDER BY b.created_at DESC, b.id ${tail}`, ...params);
  }

  /** A teacher's numbers count only the messages they see. */
  private batchView(r: any, seen: Seen | null) {
    const counts = Object.fromEntries(STATUSES.map((s) => [s, Number(r[`c_${s}`])])) as Record<(typeof STATUSES)[number], number>;
    const status = r.cancelled_at ? 'cancelled' : counts.pending > 0 ? 'sending' : 'completed';
    return {
      id: r.id, kind: r.kind, label: r.label, ref: r.ref, created_by_name: r.created_by_name, created_at: iso(r.created_at), status,
      total: seen ? Object.values(counts).reduce((a, n) => a + n, 0) : r.total, skipped_at_enqueue: seen ? counts.skipped : r.skipped, duplicates: seen ? 0 : r.duplicates, counts, cancelled_at: iso(r.cancelled_at),
    };
  }

  async listBatches(q: BatchListQuery) {
    const params: unknown[] = [], seen = await this.seen(params), where = [seen?.batch ?? 'true'];
    // The same send again, after its answer was lost: it brought nobody anything.
    where.push('NOT (b.duplicates > 0 AND b.duplicates = b.total)');
    if (q.kind) { params.push(q.kind); where.push(`b.kind = $${params.length}`); }
    const w = where.join(' AND ');
    return this.tenant.run(async (db) => {
      const total = Number((await db.$queryRawUnsafe<{ n: number }[]>(`SELECT count(*)::int AS n FROM message_batches b WHERE ${w}`, ...params))[0].n);
      const rows = await this.batchRows(db, seen, w, params, `LIMIT ${q.page_size} OFFSET ${(q.page - 1) * q.page_size}`);
      return paginate(rows.map((r) => this.batchView(r, seen)), total, q);
    });
  }

  async getBatch(id: string) {
    const params: unknown[] = [id], seen = await this.seen(params);
    return this.tenant.run(async (db) => {
      const rows = await this.batchRows(db, seen, `b.id = $1::uuid AND ${seen?.batch ?? 'true'}`, params);
      if (!rows.length) throw ApiError.notFound('Batch not found');
      const msgs = await db.$queryRawUnsafe<MsgRow[]>(`${MSG_SELECT} WHERE m.batch_id = $1::uuid AND ${seen?.message ?? 'true'} ORDER BY s.name NULLS LAST, m.created_at`, ...params);
      return { ...this.batchView(rows[0], seen), messages: msgs.map(messageView) };
    });
  }

  /** Puts a failed message back in the queue with the guardian's CURRENT number (the usual fix is a corrected number). */
  private async retryOne(db: Tx, id: string): Promise<{ ok: true } | { ok: false; reason: string }> {
    // A send of the same notice holds this lock too, so the two cannot both decide to message one number.
    await db.$queryRawUnsafe(`SELECT n.id FROM notices n JOIN messages m ON m.kind = 'notice' AND split_part(m.idempotency_key, ':', 2) = n.id::text WHERE m.id = $1::uuid FOR UPDATE OF n`, id);
    const cur = (await db.$queryRawUnsafe<{ status: string; guardian_id: string | null; student_id: string | null; kind: string; key: string; number: string | null; error_code: string | null; withdrawn: boolean; replaced: boolean }[]>(
      `SELECT m.status, m.guardian_id, m.student_id, m.kind, m.idempotency_key AS key, m.recipient_e164 AS number, m.error_code, (m.kind = 'result' AND b.ref ? 'version' AND NOT EXISTS (
          SELECT 1 FROM result_publications p WHERE p.section_id::text = b.ref->>'section_id' AND p.term_no::text = b.ref->>'term_no' AND p.status = 'published'
            AND (p.version::text = b.ref->>'version' OR EXISTS (SELECT 1 FROM message_batches u WHERE u.kind = 'result' AND u.ref->>'section_id' = p.section_id::text
              AND u.ref->>'term_no' = p.term_no::text AND u.ref->>'version' = p.version::text AND u.ref->'unchanged' ? m.id::text)))) AS withdrawn,
         (m.kind IN ('result', 'diary') AND EXISTS (SELECT 1 FROM messages n WHERE n.kind = m.kind AND n.student_id = m.student_id AND n.created_at > m.created_at AND n.status NOT IN ('skipped', 'cancelled')
            AND split_part(n.idempotency_key, ':', 2) = split_part(m.idempotency_key, ':', 2) AND (m.kind = 'diary' OR split_part(n.idempotency_key, ':', 3) = split_part(m.idempotency_key, ':', 3)))) AS replaced
       FROM messages m JOIN message_batches b ON b.school_id = m.school_id AND b.id = m.batch_id WHERE m.id = $1::uuid FOR UPDATE OF m`, id))[0];
    if (!cur) throw ApiError.notFound('Message not found');
    if (cur.status !== 'failed') return { ok: false, reason: `Only a failed message can be retried (this one is ${cur.status})` };
    if (cur.withdrawn) return { ok: false, reason: 'These results were unpublished after this message was made. Send the results again instead' };
    if (cur.replaced) return { ok: false, reason: 'A corrected version has been sent to this parent since this one' };
    // The contact it was made for, or the student's present one when that contact was replaced.
    const g = cur.guardian_id
      ? (await db.$queryRawUnsafe<{ id: string; number: string; opted: boolean }[]>(
        `SELECT g.id, g.whatsapp_number AS number, g.whatsapp_opt_in AS opted FROM guardians g JOIN students s ON s.id = g.student_id
         WHERE g.deleted_at IS NULL AND s.deleted_at IS NULL AND (g.id = $1::uuid OR g.is_primary AND g.student_id = $2::uuid AND s.id = $2::uuid) ORDER BY (g.id = $1::uuid) DESC LIMIT 1`, cur.guardian_id, cur.student_id))[0]
      : undefined;
    if (!g) return { ok: false, reason: 'The parent contact no longer exists' };
    if (!g.opted) return { ok: false, reason: 'The parent has not agreed to WhatsApp messages or has opted out' };
    let key = cur.key;
    if (cur.kind === 'notice' && g.number !== cur.number) {
      if (cur.error_code === 'DELIVERY_UNKNOWN') return { ok: false, reason: 'The old number may already have this notice. Send the notice again to reach the new number' };
      key = noticeKey(this.hash, cur.key.split(':')[1], g.number);
      const taken = await db.$queryRawUnsafe<unknown[]>(`SELECT 1 FROM messages WHERE idempotency_key = $1 AND id <> $2::uuid`, key, id);
      if (taken.length) return { ok: false, reason: 'This notice already has a message for the parent\'s current number' };
    }
    await db.$executeRawUnsafe(
      `UPDATE messages SET status = 'pending', attempts = 0, next_attempt_at = now(), send_started_at = NULL, recipient_e164 = $2, idempotency_key = $3, guardian_id = $4::uuid, error_code = NULL, error_message = NULL, media_id = NULL, media_uploaded_at = NULL
       WHERE id = $1::uuid AND status = 'failed'`, id, g.number, key, g.id);
    return { ok: true };
  }

  async retry(id: string) {
    const params: unknown[] = [id], seen = await this.seen(params);
    return this.tenant.run(async (db) => {
      if (seen && !(await db.$queryRawUnsafe<unknown[]>(`SELECT 1 FROM messages m WHERE m.id = $1::uuid AND ${seen.message}`, ...params)).length) throw ApiError.notFound('Message not found');
      const r = await this.retryOne(db, id);
      if (!r.ok) throw ApiError.conflict(r.reason);
      await this.audit.log('message.retry', 'message', id, { count: 1 });
      return { id, status: 'pending' };
    });
  }

  cancel(id: string) {
    return this.tenant.run(async (db) => {
      const cur = (await db.$queryRawUnsafe<{ status: string }[]>(`SELECT status FROM messages WHERE id = $1::uuid FOR UPDATE`, id))[0];
      if (!cur) throw ApiError.notFound('Message not found');
      if (cur.status !== 'pending') throw ApiError.conflict(`Only a pending message can be cancelled (this one is ${cur.status})`);
      await db.$executeRawUnsafe(`UPDATE messages SET status = 'cancelled', error_code = 'CANCELLED' WHERE id = $1::uuid AND status = 'pending'`, id);
      await this.audit.log('message.cancel', 'message', id, { count: 1 });
      return { id, status: 'cancelled' };
    });
  }

  cancelBatch(batchId: string) {
    return this.tenant.run(async (db) => {
      const b = (await db.$queryRawUnsafe<{ id: string }[]>(`SELECT id FROM message_batches WHERE id = $1::uuid FOR UPDATE`, batchId))[0];
      if (!b) throw ApiError.notFound('Batch not found');
      const n = await db.$executeRawUnsafe(`UPDATE messages SET status = 'cancelled', error_code = 'CANCELLED' WHERE batch_id = $1::uuid AND status = 'pending'`, batchId);
      await db.$executeRawUnsafe(`UPDATE message_batches SET cancelled_at = COALESCE(cancelled_at, now()) WHERE id = $1::uuid`, batchId);
      await this.audit.log('message.batch_cancel', 'message_batch', batchId, { count: Number(n) });
      return { batch_id: batchId, cancelled: Number(n) };
    });
  }

  async retryFailed(batchId: string) {
    const params: unknown[] = [batchId], seen = await this.seen(params);
    return this.tenant.run(async (db) => {
      const b = (await db.$queryRawUnsafe<{ id: string }[]>(`SELECT b.id FROM message_batches b WHERE b.id = $1::uuid AND ${seen?.batch ?? 'true'}`, ...params))[0];
      if (!b) throw ApiError.notFound('Batch not found');
      const failed = await db.$queryRawUnsafe<{ id: string; error_code: string | null }[]>(`SELECT m.id, m.error_code FROM messages m WHERE m.batch_id = $1::uuid AND m.status = 'failed' AND ${seen?.message ?? 'true'} ORDER BY m.created_at`, ...params);
      let retried = 0; const notEligible: { id: string; reason: string }[] = [];
      for (const { id, error_code } of failed) {
        // May already have reached the parent, so a bulk action must not repeat it. Retrying that one message is a deliberate choice.
        if (error_code === 'DELIVERY_UNKNOWN') { notEligible.push({ id, reason: 'The parent may already have this message. Check, then retry it on its own' }); continue; }
        const r = await this.retryOne(db, id);
        if (r.ok) retried++; else notEligible.push({ id, reason: r.reason });
      }
      await this.audit.log('message.batch_retry_failed', 'message_batch', batchId, { count: retried });
      return { batch_id: batchId, retried, not_eligible: notEligible };
    });
  }
}
