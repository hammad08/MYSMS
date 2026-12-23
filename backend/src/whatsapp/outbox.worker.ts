import { randomUUID } from 'crypto';
import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { AppConfig } from '../common/config/config';
import { APP_CONFIG } from '../common/config/config.module';
import { maskPhone } from '../common/http/mask';
import { SystemTx } from '../tenancy/system-tx';
import type { Tx } from '../tenancy/prisma-client';
import { MediaLoaderRegistry, MediaNotFoundError } from './media-loader';
import { scrub } from './meta/classify';
import { META_CLIENT, MetaApiError, MetaClient, MetaCredentials } from './meta/meta-client';
import { PlatformConfigService } from './platform-config.service';

/** 1 first attempt + up to 3 retries. */
export const MAX_RETRIES = 3;
export const MAX_ATTEMPTS = 1 + MAX_RETRIES;
/** Delay before retry n (1-based): 1 minute, 5 minutes, 15 minutes. */
export const RETRY_DELAYS_MS = [60_000, 300_000, 900_000];
/** A claimed row is invisible to other workers for this long; if the worker dies the row becomes claimable again. */
export const LEASE_MS = 5 * 60_000;
const UNKNOWN_TEXT = 'No answer from WhatsApp, so the parent may already have this message. Check before sending it again.';
/** Meta media ids last 30 days; PDFs are only sent right after creation, so reuse is limited to a short window. */
const MEDIA_REUSE_DAYS = 7;

interface Claimed {
  id: string; school_id: string; student_id: string; guardian_id: string | null; recipient_e164: string | null; template_name: string; language: 'en' | 'ur';
  variables: string[]; media_ref: string | null; media_filename: string | null; media_id: string | null; attempts: number;
}

export interface TickResult { configured: boolean; claimed: number; sent: number; retried: number; failed: number; cancelled: number; released: number; unresolved: number }

/**
 * The send worker. Runs inside the API process on a timer (off when NODE_ENV=test or WHATSAPP_WORKER=off; tests call tick()).
 *
 * Claiming: one short transaction selects due `pending` rows with FOR UPDATE SKIP LOCKED and, in the same statement, bumps
 * `attempts` and pushes `next_attempt_at` out by the lease. After the commit no other worker can see the row, so the slow HTTP
 * call to Meta happens outside any database transaction. The outcome is written in a second short transaction.
 * No double sends: just before that call the row is marked (send_started_at). A marked row is never claimed again; if no clear
 * answer is ever recorded it becomes `failed` with DELIVERY_UNKNOWN, and only a person can send it again.
 * Pacing: rows are sent one after another, spaced by the platform's send_rate_per_sec.
 */
@Injectable()
export class OutboxWorker implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('WhatsappWorker');
  private timer: NodeJS.Timeout | null = null;
  private inFlight: Promise<unknown> | null = null;
  /** Spacing between sends. Tests replace it. */
  pace: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms));

  constructor(
    private readonly system: SystemTx, private readonly config: PlatformConfigService, private readonly media: MediaLoaderRegistry,
    @Inject(META_CLIENT) private readonly meta: MetaClient, @Inject(APP_CONFIG) private readonly cfg: AppConfig,
  ) {}

  onModuleInit(): void {
    if (this.cfg.nodeEnv !== 'test' && process.env.WHATSAPP_WORKER !== 'off') this.start();
  }

  async onModuleDestroy(): Promise<void> {
    this.stop();
    await this.inFlight?.catch(() => undefined);
  }

  start(intervalMs = Number(process.env.WHATSAPP_WORKER_INTERVAL_MS) || 2000): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      if (this.inFlight) return; // never overlap in one process; other processes are kept apart by SKIP LOCKED
      this.inFlight = this.tick().catch((e) => this.log.error(`tick failed: ${scrub(e)}`)).finally(() => { this.inFlight = null; });
    }, intervalMs);
    this.timer.unref();
    this.log.log(`worker started, every ${intervalMs} ms`);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** One pass: claim a slice of due rows and send them. Safe to call concurrently from several workers. */
  async tick(opts: { limit?: number } = {}): Promise<TickResult> {
    const res: TickResult = { configured: true, claimed: 0, sent: 0, retried: 0, failed: 0, cancelled: 0, released: 0, unresolved: 0 };
    const { creds, ratePerSec } = await this.system.run((db) => this.config.load(db));
    if (!creds) { res.configured = false; return res; }
    res.unresolved = await this.system.run((db) => this.settleUnanswered(db));
    const limit = opts.limit ?? Math.min(100, Math.max(1, ratePerSec * 2));
    const rows = await this.system.run((db) => this.claim(db, limit));
    res.claimed = rows.length;
    for (const [i, row] of rows.entries()) {
      if (i > 0) await this.pace(Math.ceil(1000 / ratePerSec));
      const outcome = await this.process(row, creds);
      res[outcome.kind]++;
      if (outcome.stopTick) {
        // Meta asked us to slow down: give back the rest of the slice instead of hammering.
        const rest = rows.slice(i + 1).map((r) => r.id);
        if (rest.length) { await this.system.run((db) => this.release(db, rest, outcome.delayMs)); res.released = rest.length; }
        break;
      }
    }
    return res;
  }

  /**
   * Rows whose send started but whose outcome was never written (crash, database error) once the lease has run out. Includes rows
   * cancelled during the send: the cancel came too late to be sure, so they are shown as unknown too.
   */
  private settleUnanswered(db: Tx): Promise<number> {
    return db.$executeRawUnsafe(
      `UPDATE messages SET status = 'failed', error_code = 'DELIVERY_UNKNOWN', error_message = $1
       WHERE status IN ('pending', 'cancelled') AND send_started_at IS NOT NULL AND next_attempt_at <= now()`, UNKNOWN_TEXT);
  }

  /**
   * Last step before the HTTP call. Only one worker can win it: the row must still be pending, unmarked and on the attempt this
   * worker claimed (a slow worker may have lost its lease). Renews the lease so it covers the call.
   */
  private async begin(db: Tx, row: Claimed, token: string): Promise<boolean> {
    return (await db.$executeRawUnsafe(
      `UPDATE messages SET send_started_at = now(), send_token = $2::uuid, next_attempt_at = now() + ($4 || ' milliseconds')::interval
       WHERE id = $1::uuid AND status = 'pending' AND send_started_at IS NULL AND attempts = $3`, row.id, token, row.attempts, String(LEASE_MS))) === 1;
  }

  private claim(db: Tx, limit: number): Promise<Claimed[]> {
    return db.$queryRawUnsafe<Claimed[]>(
      `WITH due AS (
         SELECT id FROM messages WHERE status = 'pending' AND send_started_at IS NULL AND next_attempt_at <= now()
         ORDER BY next_attempt_at, created_at LIMIT $1 FOR UPDATE SKIP LOCKED
       )
       UPDATE messages m SET attempts = m.attempts + 1, next_attempt_at = now() + ($2 || ' milliseconds')::interval
       FROM due WHERE m.id = due.id
       RETURNING m.id, m.school_id, m.student_id, m.guardian_id, m.recipient_e164, m.template_name, m.language, m.variables, m.media_ref, m.media_filename, m.media_id, m.attempts`,
      limit, String(LEASE_MS));
  }

  private release(db: Tx, ids: string[], delayMs: number): Promise<number> {
    return db.$executeRawUnsafe(
      `UPDATE messages SET attempts = GREATEST(attempts - 1, 0), next_attempt_at = now() + ($2 || ' milliseconds')::interval WHERE id = ANY($1::uuid[]) AND status = 'pending'`, ids, String(delayMs));
  }

  private async process(row: Claimed, creds: MetaCredentials): Promise<{ kind: 'sent' | 'retried' | 'failed' | 'cancelled'; stopTick?: boolean; delayMs: number }> {
    // Re-check just before sending: cancelled meanwhile? consent withdrawn (STOP)? template approved?
    const pre = await this.system.run((db) => this.precheck(db, row));
    if (pre.action === 'skip') return { kind: 'cancelled', delayMs: 0 };
    if (pre.action === 'cancel') {
      await this.system.run((db) => this.finish(db, row.id, 'cancelled', pre.code));
      this.log.log(`message ${row.id} cancelled (${pre.code}) for ${maskPhone(row.recipient_e164)}`);
      return { kind: 'cancelled', delayMs: 0 };
    }
    if (pre.action === 'fail') return this.fail(row, pre.code, pre.message, false);

    let messageId: string;
    try {
      let document: { mediaId: string; filename: string } | undefined;
      if (row.media_ref) document = { mediaId: await this.ensureMedia(row, creds), filename: row.media_filename ?? 'document.pdf' };
      const token = randomUUID();
      if (!(await this.system.run((db) => this.begin(db, row, token)))) return { kind: 'cancelled', delayMs: 0 };
      ({ messageId } = await this.meta.sendTemplate(creds, {
        to: row.recipient_e164!, templateName: row.template_name, language: row.language, variables: row.variables, document, callbackData: token,
      }));
    } catch (e) {
      const err = e instanceof MetaApiError ? e : new MetaApiError(scrub(e, creds.accessToken), 'TRANSIENT_ERROR', true);
      return this.fail(row, err.code, err.message, err.retryable, err.retryAfterMs);
    }
    // Meta has the message. From here nothing may lead to another send, so a database error only leaves the row marked.
    try {
      await this.system.run((db) => db.$executeRawUnsafe(
        `UPDATE messages SET status = 'sent', meta_message_id = $2, sent_at = now(), error_code = NULL, error_message = NULL
         WHERE id = $1::uuid AND status IN ('pending', 'cancelled')`, row.id, messageId));
      this.log.log(`message ${row.id} sent to ${maskPhone(row.recipient_e164)}`);
    } catch (e) {
      this.log.error(`message ${row.id} was sent but its status could not be saved: ${scrub(e, creds.accessToken)}`);
    }
    return { kind: 'sent', delayMs: 0 };
  }

  private async precheck(db: Tx, row: Claimed): Promise<{ action: 'send' } | { action: 'skip' } | { action: 'cancel'; code: string } | { action: 'fail'; code: string; message: string }> {
    const cur = (await db.$queryRawUnsafe<{ status: string; opted: boolean | null; number: string | null; tpl: string | null }[]>(
      `SELECT m.status,
              COALESCE(g.whatsapp_opt_in AND g.deleted_at IS NULL, false)
                AND NOT EXISTS (SELECT 1 FROM whatsapp_stops s WHERE s.school_id = m.school_id AND s.whatsapp_number = m.recipient_e164) AS opted, g.whatsapp_number AS number,
              (SELECT t.status FROM whatsapp_templates t WHERE t.name = m.template_name AND t.language = m.language) AS tpl
       FROM messages m LEFT JOIN guardians g ON g.school_id = m.school_id AND g.id = m.guardian_id WHERE m.id = $1::uuid`, row.id))[0];
    if (!cur || cur.status !== 'pending') return { action: 'skip' };
    if (!row.guardian_id || !row.recipient_e164) return { action: 'cancel', code: 'NO_NUMBER' };
    if (!cur.opted) return { action: 'cancel', code: 'OPTED_OUT' };
    if (cur.number !== row.recipient_e164) return { action: 'cancel', code: 'NUMBER_CHANGED' };
    if (cur.tpl !== 'approved') return { action: 'fail', code: 'TEMPLATE_NOT_APPROVED', message: `Template ${row.template_name} (${row.language}) is ${cur.tpl ?? 'not registered'}` };
    return { action: 'send' };
  }

  /** Meta media id for the row's PDF: own id, a sibling's recent upload (one PDF per section diary), or a fresh upload. */
  private async ensureMedia(row: Claimed, creds: MetaCredentials): Promise<string> {
    if (row.media_id) return row.media_id;
    const known = await this.system.run(async (db) => (await db.$queryRawUnsafe<{ media_id: string }[]>(
      `SELECT media_id FROM messages WHERE school_id = $1::uuid AND media_ref = $2 AND media_id IS NOT NULL AND media_uploaded_at > now() - ($3 || ' days')::interval
       ORDER BY media_uploaded_at DESC LIMIT 1`, row.school_id, row.media_ref, String(MEDIA_REUSE_DAYS)))[0]?.media_id);
    if (known) return known;
    const loader = this.media.get();
    if (!loader) throw new MetaApiError('No media loader is registered', 'MEDIA_ERROR', false);
    let file;
    try { file = await loader.load(row.media_ref!, { schoolId: row.school_id }); } catch (e) {
      // Nothing has gone to Meta yet, so a storage outage is safe to retry.
      throw new MetaApiError(`Could not read the PDF: ${scrub(e)}`, 'MEDIA_ERROR', !(e instanceof MediaNotFoundError));
    }
    const { mediaId } = await this.meta.uploadMedia(creds, { data: file.data, filename: row.media_filename ?? 'document.pdf', mimeType: file.mimeType ?? 'application/pdf' });
    await this.system.run((db) => db.$executeRawUnsafe(
      `UPDATE messages SET media_id = $3, media_uploaded_at = now() WHERE school_id = $1::uuid AND media_ref = $2 AND status = 'pending' AND media_id IS NULL`, row.school_id, row.media_ref, mediaId));
    return mediaId;
  }

  private finish(db: Tx, id: string, status: 'cancelled', code: string): Promise<number> {
    return db.$executeRawUnsafe(`UPDATE messages SET status = $2, error_code = $3 WHERE id = $1::uuid AND status = 'pending'`, id, status, code);
  }

  private async fail(row: Claimed, code: string, message: string, retryable: boolean, retryAfterMs?: number) {
    if (code === 'DELIVERY_UNKNOWN') message = UNKNOWN_TEXT;
    // Meta clearly refused it (or was never reached): the row may be sent again. Also for a row cancelled during the call.
    else await this.system.run((db) => db.$executeRawUnsafe(`UPDATE messages SET send_started_at = NULL WHERE id = $1::uuid AND send_started_at IS NOT NULL AND attempts = $2`, row.id, row.attempts));
    const exhausted = row.attempts >= MAX_ATTEMPTS;
    if (retryable && !exhausted) {
      const delay = Math.max(RETRY_DELAYS_MS[Math.min(row.attempts, RETRY_DELAYS_MS.length) - 1] ?? RETRY_DELAYS_MS[0], retryAfterMs ?? 0);
      await this.system.run((db) => db.$executeRawUnsafe(
        `UPDATE messages SET status = 'pending', error_code = $2, error_message = $3, next_attempt_at = now() + ($4 || ' milliseconds')::interval WHERE id = $1::uuid AND status = 'pending' AND attempts = $5`,
        row.id, code, scrub(message), String(delay), row.attempts));
      this.log.warn(`message ${row.id} to ${maskPhone(row.recipient_e164)}: ${code}, retry ${row.attempts}/${MAX_RETRIES} in ${Math.round(delay / 1000)}s`);
      return { kind: 'retried' as const, stopTick: code === 'RATE_LIMITED', delayMs: delay };
    }
    await this.system.run((db) => db.$executeRawUnsafe(
      `UPDATE messages SET status = 'failed', error_code = $2, error_message = $3 WHERE id = $1::uuid AND (status = 'pending' OR (status = 'cancelled' AND $2 = 'DELIVERY_UNKNOWN')) AND attempts = $4`, row.id, code, scrub(message), row.attempts));
    this.log.warn(`message ${row.id} to ${maskPhone(row.recipient_e164)} failed: ${code}${retryable ? ' (retries used up)' : ''}`);
    return { kind: 'failed' as const, delayMs: 0 };
  }
}
