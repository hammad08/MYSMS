import { Injectable } from '@nestjs/common';
import { HashService } from '../common/crypto/hash.service';
import { ApiError } from '../common/errors/api-error';
import { GuardiansService, PrimaryContact } from '../students/guardians.service';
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

const E164 = /^\+[1-9][0-9]{7,14}$/;
export const isE164 = (n: string | null | undefined): n is string => !!n && E164.test(n);

/** Stands in for the PDF of a message that is not going out (no consent, or sent before). If it is used after all, the message fails with MEDIA_ERROR. */
export const PDF_NOT_MADE = 'not-made';

export interface ExistingMessage { status: string; errorCode: string | null; sendStartedAt: Date | null }
/** True when sending with a key that already has this message puts it on the queue again; otherwise the send counts as a duplicate. */
export const isRevivable = (m: ExistingMessage): boolean =>
  !m.sendStartedAt && (m.status === 'skipped' || m.status === 'cancelled' || (m.status === 'failed' && m.errorCode === 'MEDIA_ERROR'));
/** True when the parent has this message or may have it: it arrived, is being sent right now, or its answer from WhatsApp was lost. */
export const mayHaveArrived = (m: ExistingMessage): boolean =>
  (m.status === 'failed' ? m.errorCode === 'DELIVERY_UNKNOWN' : !!m.sendStartedAt || ['sent', 'delivered', 'read'].includes(m.status));

/** A notice goes once to a phone number, so its key holds the number (as a keyed hash) and not the child. */
export const noticeKey = (hash: HashService, noticeId: string, e164: string): string => `notice:${noticeId}:${hash.hmac('notice-recipient', e164).slice(0, 32)}`;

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

    // 3. Items: insert all at once, then look one by one at those whose key was used before.
    const contacts = await this.guardians.getPrimaryContacts(db, ids);
    const rows = batch.items.map((it) => this.row(it, contacts.get(it.studentId)));
    const added = new Map((await db.$queryRawUnsafe<{ id: string; key: string }[]>(
      `INSERT INTO messages (school_id, batch_id, student_id, guardian_id, kind, idempotency_key, recipient_e164, template_name, language, variables, media_ref, media_filename, status, error_code)
       SELECT $1::uuid, $2::uuid, r.student_id, r.guardian_id, $3, r.key, r.number, r.template, r.language, r.variables, r.media_ref, r.media_filename, CASE WHEN r.skip IS NULL THEN 'pending' ELSE 'skipped' END, r.skip
       FROM jsonb_to_recordset($4::jsonb) AS r(student_id uuid, guardian_id uuid, key text, number text, template text, language text, variables jsonb, media_ref text, media_filename text, skip text)
       ON CONFLICT (school_id, idempotency_key) DO NOTHING RETURNING id, idempotency_key AS key`, schoolId, b.id, batch.kind, JSON.stringify(rows))).map((r) => [r.key, r.id]));
    const results: EnqueueItemResult[] = [];
    for (const r of rows) {
      const id = added.get(r.key);
      added.delete(r.key); // the same key again in this batch is a duplicate
      results.push(id ? outcome(r, id) : await this.existing(db, schoolId, b.id, r));
    }

    const count = (s: EnqueueStatus) => results.filter((r) => r.status === s).length;
    const out = { batch_id: b.id, queued: count('queued'), skipped: count('skipped'), duplicates: count('duplicate'), items: results };
    await db.$executeRawUnsafe(`UPDATE message_batches SET total = $2, skipped = $3, duplicates = $4 WHERE id = $1::uuid`, b.id, results.length, out.skipped, out.duplicates);
    return out;
  }

  private row(it: EnqueueItem, contact: PrimaryContact | undefined): Row {
    let skip: SkipReason | null = null;
    if (!contact?.whatsappE164) skip = 'NO_NUMBER';
    else if (!isE164(contact.whatsappE164)) skip = 'INVALID_NUMBER';
    else if (contact.optedOutByStop) skip = 'OPTED_OUT';
    else if (!contact.optedIn) skip = 'NO_CONSENT';
    return {
      student_id: it.studentId, guardian_id: contact?.guardianId ?? null, key: it.idempotencyKey, number: isE164(contact?.whatsappE164) ? contact!.whatsappE164 : null,
      template: it.templateName, language: it.language, variables: it.variables, media_ref: it.media?.ref ?? null, media_filename: it.media?.filename ?? null, skip,
    };
  }

  private async existing(db: Tx, schoolId: string, batchId: string, r: Row): Promise<EnqueueItemResult> {
    const ex = (await db.$queryRawUnsafe<({ id: string } & ExistingMessage)[]>(
      `SELECT id, status, error_code AS "errorCode", send_started_at AS "sendStartedAt" FROM messages WHERE school_id = $1::uuid AND idempotency_key = $2 FOR UPDATE`, schoolId, r.key))[0];
    if (!ex || !isRevivable(ex)) return { student_id: r.student_id, status: 'duplicate', message_id: ex?.id ?? null };
    if (!r.skip) {
      await db.$executeRawUnsafe(
        `UPDATE messages SET status = 'pending', batch_id = $2::uuid, guardian_id = $3::uuid, recipient_e164 = $4, language = $5, template_name = $6, variables = $7::jsonb,
           media_ref = $8, media_filename = $9, student_id = $10::uuid, media_id = NULL, media_uploaded_at = NULL, attempts = 0, next_attempt_at = now(), error_code = NULL, error_message = NULL
         WHERE id = $1::uuid`, ex.id, batchId, r.guardian_id, r.number, r.language, r.template, JSON.stringify(r.variables), r.media_ref, r.media_filename, r.student_id); // a brother or sister may have stood for the family before
    }
    return outcome(r, ex.id);
  }
}

interface Row {
  student_id: string; guardian_id: string | null; key: string; number: string | null; template: string; language: Lang; variables: string[];
  media_ref: string | null; media_filename: string | null; skip: SkipReason | null;
}
const outcome = (r: Row, id: string): EnqueueItemResult => (r.skip
  ? { student_id: r.student_id, status: 'skipped', message_id: id, reason: r.skip } : { student_id: r.student_id, status: 'queued', message_id: id });
