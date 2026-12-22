import { Injectable } from '@nestjs/common';
import { ApiError } from '../common/errors/api-error';
import { GuardiansService } from '../students/guardians.service';
import { RequestContext } from '../tenancy/request-context';
import { TenantTx } from '../tenancy/tenant-tx';
import type { Tx } from '../tenancy/prisma-client';
import { assertTemplateVariables, Lang, MessageKind } from './templates.registry';

export interface EnqueueItem {
  studentId: string;
  /** Unique per school and message: school + student + kind + session + term/date + version. Same key = same message. */
  idempotencyKey: string;
  templateName: string;
  language: Lang;
  /** Ordered values for {{1}}..{{n}}; single line (build them with variables.ts). */
  variables: string[];
  /** Required for templates with a document header: the private storage path of the PDF and the name parents see. */
  media?: { ref: string; filename: string };
}

export interface EnqueueBatch {
  kind: MessageKind;
  label?: string;
  /** Free-form description of the send (section, session, term, notice id, audience). Stored on the batch. */
  ref?: Record<string, unknown>;
  items: EnqueueItem[];
}

export type EnqueueStatus = 'queued' | 'skipped' | 'duplicate';
export type SkipReason = 'NO_NUMBER' | 'INVALID_NUMBER' | 'OPTED_OUT' | 'NO_CONSENT';

export interface EnqueueItemResult { student_id: string; status: EnqueueStatus; message_id: string | null; reason?: SkipReason }
export interface EnqueueResult { batch_id: string; queued: number; skipped: number; duplicates: number; items: EnqueueItemResult[] }

export interface ExistingMessage { status: string; errorCode: string | null; sendStartedAt: Date | null }
/** True when sending with a key that already has this message puts it on the queue again; otherwise the send counts as a duplicate. */
export const isRevivable = (m: ExistingMessage): boolean =>
  !m.sendStartedAt && (m.status === 'skipped' || m.status === 'cancelled' || (m.status === 'failed' && m.errorCode === 'MEDIA_ERROR'));

const E164 = /^\+[1-9][0-9]{7,14}$/;

/**
 * The only way other modules put WhatsApp messages on the queue (results, notices, diary). It runs in the caller's
 * transaction (TenantTx; pass `db` explicitly under SystemTx) so the batch, the messages and the caller's own changes commit together.
 *
 * Per item it applies, in this order: template and variable validation (a bad value rejects the whole batch with 422 before
 * anything is written), consent from the student's primary guardian (no number, no opt-in or STOP gives a `skipped` row with
 * the reason, never a send), and the idempotency key (an existing message is never created twice and is reported as
 * `duplicate`). A previously `skipped` or `cancelled` message with the same key is revived once the parent can be messaged.
 * A cancelled message whose send had already started is not revived: the parent may have it.
 * A `failed` message is not revived here; it waits for a manual retry. The one exception is MEDIA_ERROR: its PDF could not be
 * read, so nothing reached Meta, and only a new send brings a new PDF.
 */
@Injectable()
export class EnqueueService {
  constructor(private readonly tenant: TenantTx, private readonly ctx: RequestContext, private readonly guardians: GuardiansService) {}

  enqueue(batch: EnqueueBatch, opts: { db?: Tx; schoolId?: string } = {}): Promise<EnqueueResult> {
    return opts.db ? this.run(opts.db, batch, opts.schoolId) : this.tenant.run((db) => this.run(db, batch, opts.schoolId));
  }

  private async run(db: Tx, batch: EnqueueBatch, schoolIdArg?: string): Promise<EnqueueResult> {
    const auth = this.ctx.auth;
    const schoolId = schoolIdArg ?? auth?.schoolId;
    if (!schoolId) throw new Error('EnqueueService needs a school (caller identity or opts.schoolId)');

    // 1. Validate everything before writing anything.
    for (const [i, it] of batch.items.entries()) {
      const spec = assertTemplateVariables(it.templateName, it.variables, `items.${i}.variables`);
      const bad = (field: string, message: string) => ApiError.validation([{ field: `items.${i}.${field}`, code: 'invalid', message }]);
      if (spec.kind !== batch.kind) throw bad('template_name', `${it.templateName} cannot be used for a ${batch.kind} batch`);
      if (spec.header === 'document' && !it.media) throw bad('media', `${it.templateName} needs a PDF`);
      if (spec.header === 'none' && it.media) throw bad('media', `${it.templateName} takes no PDF`);
      if (it.language !== 'en' && it.language !== 'ur') throw bad('language', 'language must be en or ur');
      if (typeof it.idempotencyKey !== 'string' || it.idempotencyKey.length < 8 || it.idempotencyKey.length > 200) throw bad('idempotency_key', 'idempotency key must be 8 to 200 characters');
    }
    const ids = [...new Set(batch.items.map((i) => i.studentId))];
    if (ids.length) {
      const found = await db.$queryRawUnsafe<{ id: string }[]>(`SELECT id FROM students WHERE id = ANY($1::uuid[])`, ids);
      const have = new Set(found.map((r) => r.id));
      const missing = ids.filter((id) => !have.has(id));
      if (missing.length) throw ApiError.validation(missing.map((id) => ({ field: 'items.student_id', code: 'unknown_student', message: `Student ${id} not found in this school` })));
    }

    // 2. The batch.
    const b = (await db.$queryRawUnsafe<{ id: string }[]>(
      `INSERT INTO message_batches (school_id, kind, label, ref, created_by, created_by_name) VALUES ($1::uuid,$2,$3,$4::jsonb,$5::uuid,$6) RETURNING id`,
      schoolId, batch.kind, batch.label ?? null, JSON.stringify(batch.ref ?? {}), auth?.userId ?? null, auth?.displayName ?? auth?.email ?? null))[0];

    // 3. Items.
    const results: EnqueueItemResult[] = [];
    for (const it of batch.items) results.push(await this.one(db, schoolId, b.id, batch.kind, it));

    const count = (s: EnqueueStatus) => results.filter((r) => r.status === s).length;
    const out = { batch_id: b.id, queued: count('queued'), skipped: count('skipped'), duplicates: count('duplicate'), items: results };
    await db.$executeRawUnsafe(`UPDATE message_batches SET total = $2, skipped = $3, duplicates = $4 WHERE id = $1::uuid`, b.id, results.length, out.skipped, out.duplicates);
    return out;
  }

  private async one(db: Tx, schoolId: string, batchId: string, kind: MessageKind, it: EnqueueItem): Promise<EnqueueItemResult> {
    const contact = await this.guardians.getPrimaryContact(db, it.studentId);
    let skip: SkipReason | undefined;
    if (!contact || !contact.whatsappE164) skip = 'NO_NUMBER';
    else if (!E164.test(contact.whatsappE164)) skip = 'INVALID_NUMBER';
    else if (contact.optedOutByStop) skip = 'OPTED_OUT';
    else if (!contact.optedIn) skip = 'NO_CONSENT';
    const status = skip ? 'skipped' : 'pending';
    const number = skip === 'NO_NUMBER' || skip === 'INVALID_NUMBER' ? null : contact?.whatsappE164 ?? null;

    const params = [schoolId, batchId, it.studentId, contact?.guardianId ?? null, kind, it.idempotencyKey, number, it.templateName, it.language,
      JSON.stringify(it.variables), it.media?.ref ?? null, it.media?.filename ?? null, status, skip ?? null];
    const ins = await db.$queryRawUnsafe<{ id: string }[]>(
      `INSERT INTO messages (school_id, batch_id, student_id, guardian_id, kind, idempotency_key, recipient_e164, template_name, language, variables, media_ref, media_filename, status, error_code)
       VALUES ($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5,$6,$7,$8,$9,$10::jsonb,$11,$12,$13,$14)
       ON CONFLICT (school_id, idempotency_key) DO NOTHING RETURNING id`, ...params);
    if (ins.length) return skip ? { student_id: it.studentId, status: 'skipped', message_id: ins[0].id, reason: skip } : { student_id: it.studentId, status: 'queued', message_id: ins[0].id };

    // Key already used: look at what is there.
    const ex = (await db.$queryRawUnsafe<({ id: string } & ExistingMessage)[]>(`SELECT id, status, error_code AS "errorCode", send_started_at AS "sendStartedAt" FROM messages WHERE school_id = $1::uuid AND idempotency_key = $2 FOR UPDATE`, schoolId, it.idempotencyKey))[0];
    if (ex && isRevivable(ex)) {
      if (skip) return { student_id: it.studentId, status: 'skipped', message_id: ex.id, reason: skip };
      await db.$executeRawUnsafe(
        `UPDATE messages SET status = 'pending', batch_id = $2::uuid, guardian_id = $3::uuid, recipient_e164 = $4, language = $5, template_name = $6, variables = $7::jsonb,
           media_ref = $8, media_filename = $9, media_id = NULL, media_uploaded_at = NULL, attempts = 0, next_attempt_at = now(), error_code = NULL, error_message = NULL
         WHERE id = $1::uuid`, ex.id, batchId, contact?.guardianId ?? null, number, it.language, it.templateName, JSON.stringify(it.variables), it.media?.ref ?? null, it.media?.filename ?? null);
      return { student_id: it.studentId, status: 'queued', message_id: ex.id };
    }
    return { student_id: it.studentId, status: 'duplicate', message_id: ex?.id ?? null };
  }
}
