import { Injectable, Logger } from '@nestjs/common';
import { maskPhone } from '../common/http/mask';
import { GuardiansService } from '../students/guardians.service';
import type { Tx } from '../tenancy/prisma-client';
import { SystemTx } from '../tenancy/system-tx';
import { scrub } from './meta/classify';
import { isOptOutText } from './optout-keywords';

export interface WebhookSummary { updated: number; ignored: number; unknown: number; optOuts: number }
type Incoming = 'sent' | 'delivered' | 'read' | 'failed';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const INCOMING: ReadonlySet<string> = new Set(['sent', 'delivered', 'read', 'failed']);

/** Rank of a status; failed, skipped and cancelled are final (99) so no later event can change them. */
const RANK_SQL = `CASE status WHEN 'pending' THEN 0 WHEN 'sent' THEN 1 WHEN 'delivered' THEN 2 WHEN 'read' THEN 3 ELSE 99 END`;
const clip = (v: unknown, n: number): string | null => (v === undefined || v === null ? null : scrub(String(v)).slice(0, n));

/** Applies Meta's callbacks. Called only after the signature was verified. Tenant is resolved from the message id under SystemTx. */
@Injectable()
export class WebhookService {
  private readonly log = new Logger('WhatsappWebhook');
  constructor(private readonly system: SystemTx, private readonly guardians: GuardiansService) {}

  /** Parses the verified raw body. Never throws: Meta must get a 200 or it retries forever. */
  async handleRaw(raw: Buffer | undefined): Promise<WebhookSummary> {
    let body: any;
    try { body = JSON.parse((raw ?? Buffer.alloc(0)).toString('utf8')); } catch {
      this.log.warn('Webhook body is not valid JSON; ignored');
      return { updated: 0, ignored: 0, unknown: 0, optOuts: 0 };
    }
    return this.handle(body);
  }

  async handle(body: any): Promise<WebhookSummary> {
    const sum: WebhookSummary = { updated: 0, ignored: 0, unknown: 0, optOuts: 0 };
    for (const e of Array.isArray(body?.entry) ? body.entry : []) {
      for (const ch of Array.isArray(e?.changes) ? e.changes : []) {
        for (const st of Array.isArray(ch?.value?.statuses) ? ch.value.statuses : []) {
          try { await this.applyStatus(st, sum); } catch { this.log.warn('Failed to apply a status update (details omitted)'); }
        }
        for (const m of Array.isArray(ch?.value?.messages) ? ch.value.messages : []) {
          try { await this.applyInbound(m, sum); } catch { this.log.warn('Failed to handle an inbound message (details omitted)'); }
        }
      }
    }
    if (sum.unknown) this.log.log(`Webhook: ${sum.unknown} status(es) for unknown message ids ignored`);
    return sum;
  }

  /** Forward-only and idempotent: one UPDATE whose WHERE clause refuses any move that is not strictly forward. */
  private async applyStatus(st: any, sum: WebhookSummary): Promise<void> {
    const id = typeof st?.id === 'string' && st.id.length <= 200 ? st.id : null;
    const status = typeof st?.status === 'string' ? st.status : '';
    if (!id || !INCOMING.has(status)) { sum.ignored++; return; }
    const next = status as Incoming;
    const err = Array.isArray(st.errors) ? st.errors[0] : undefined;
    await this.system.run(async (db) => {
      await this.attach(db, st, id);
      const sql = next === 'failed'
        ? `UPDATE messages SET status = 'failed', error_code = $2, error_message = $3 WHERE meta_message_id = $1 AND status IN ('pending', 'sent') RETURNING id`
        : `UPDATE messages SET status = $2,
             sent_at = COALESCE(sent_at, now()),
             delivered_at = CASE WHEN $2 IN ('delivered', 'read') THEN COALESCE(delivered_at, now()) ELSE delivered_at END,
             read_at = CASE WHEN $2 = 'read' THEN COALESCE(read_at, now()) ELSE read_at END
           WHERE meta_message_id = $1 AND ${RANK_SQL} < CASE $2 WHEN 'sent' THEN 1 WHEN 'delivered' THEN 2 ELSE 3 END RETURNING id`;
      const params = next === 'failed' ? [id, clip(err?.code !== undefined ? `META_${err.code}` : 'META_FAILED', 64), clip(err?.title ?? err?.message, 500)] : [id, next];
      const changed = await db.$queryRawUnsafe<{ id: string }[]>(sql, ...params);
      if (changed.length) { sum.updated += changed.length; return; }
      const exists = await db.$queryRawUnsafe<{ id: string }[]>(`SELECT id FROM messages WHERE meta_message_id = $1`, id);
      if (exists.length) sum.ignored++; else sum.unknown++;
    });
  }

  /**
   * Meta accepted a send whose answer we never got: the webhook carries our send token, so the row can be linked to Meta's id and
   * corrected to `sent`. The normal status update then applies on top. A token from an earlier attempt matches nothing.
   */
  private async attach(db: Tx, st: any, metaId: string): Promise<void> {
    const token = st?.biz_opaque_callback_data;
    if (typeof token !== 'string' || !UUID.test(token)) return;
    await db.$executeRawUnsafe(
      `UPDATE messages SET meta_message_id = $2, status = 'sent', sent_at = COALESCE(sent_at, now()), error_code = NULL, error_message = NULL
       WHERE send_token = $1::uuid AND meta_message_id IS DISTINCT FROM $2 AND status IN ('pending', 'cancelled', 'failed')`, token, metaId);
  }

  /** Inbound text: a STOP-style reply opts the number out for every school and cancels its queued messages. */
  private async applyInbound(m: any, sum: WebhookSummary): Promise<void> {
    if (m?.type !== 'text' || !isOptOutText(m?.text?.body)) return;
    const digits = typeof m.from === 'string' ? m.from.replace(/\D/g, '') : '';
    const e164 = `+${digits}`;
    if (!/^\+[1-9][0-9]{7,14}$/.test(e164)) return;
    await this.system.run(async (db) => {
      const changed = await this.guardians.recordOptOutByNumber(db, e164, 'stop_reply');
      const cancelled = await db.$executeRawUnsafe(
        `UPDATE messages SET status = 'cancelled', error_code = 'OPTED_OUT' WHERE recipient_e164 = $1 AND status = 'pending'`, e164);
      this.log.log(`STOP from ${maskPhone(e164)}: ${changed} guardian(s) opted out, ${cancelled} queued message(s) cancelled`);
    });
    sum.optOuts++;
  }
}
