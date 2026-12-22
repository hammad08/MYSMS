import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../auth/prisma.service';

type Incoming = 'sent' | 'delivered' | 'read' | 'failed';

/** Statuses a row may currently have for the incoming status to be applied (forward-only). */
const ALLOWED_FROM: Record<Incoming, string[]> = {
  sent: ['pending', 'queued'],
  delivered: ['pending', 'queued', 'sent'],
  read: ['pending', 'queued', 'sent', 'delivered'],
  failed: ['pending', 'queued', 'sent'],
};

export interface WebhookSummary { updated: number; ignored: number; unknown: number }

const str = (v: unknown, max: number): string | null =>
  v === undefined || v === null ? null : String(v).slice(0, max);

@Injectable()
export class WebhookService {
  private readonly log = new Logger('WhatsappWebhook');
  constructor(private readonly prisma: PrismaService) {}

  /** Parses the raw body after the signature was verified. Never throws. */
  async handleRaw(raw: Buffer | undefined): Promise<WebhookSummary> {
    let body: any;
    try {
      body = JSON.parse((raw ?? Buffer.alloc(0)).toString('utf8'));
    } catch {
      this.log.warn('Webhook body is not valid JSON; ignored');
      return { updated: 0, ignored: 0, unknown: 0 };
    }
    return this.handle(body);
  }

  async handle(body: any): Promise<WebhookSummary> {
    const sum: WebhookSummary = { updated: 0, ignored: 0, unknown: 0 };
    try {
      const entries = Array.isArray(body?.entry) ? body.entry : [];
      for (const e of entries) {
        for (const ch of Array.isArray(e?.changes) ? e.changes : []) {
          // Only statuses are read; messages[] (inbound) is deliberately never touched.
          for (const st of Array.isArray(ch?.value?.statuses) ? ch.value.statuses : []) {
            await this.applyStatus(st, sum);
          }
        }
      }
    } catch {
      this.log.warn('Webhook processing error (details omitted)');
    }
    if (sum.unknown > 0) this.log.log(`Webhook: ${sum.unknown} status(es) for unknown message ids ignored`);
    return sum;
  }

  private async applyStatus(st: any, sum: WebhookSummary): Promise<void> {
    const id = typeof st?.id === 'string' ? st.id : null;
    const status = st?.status as Incoming;
    if (!id || !(status in ALLOWED_FROM)) { sum.ignored++; return; }
    const data: Record<string, unknown> = { status };
    if (status === 'failed') {
      const err = Array.isArray(st.errors) ? st.errors[0] : undefined;
      data.error_code = str(err?.code, 64);
      data.error_message = str(err?.title ?? err?.message, 500);
    }
    try {
      const r = await this.prisma.messageOutbox.updateMany({
        where: { wa_message_id: id, status: { in: ALLOWED_FROM[status] as any } },
        data: data as any,
      });
      if (r.count > 0) { sum.updated += r.count; return; }
      const exists = await this.prisma.messageOutbox.findFirst({ where: { wa_message_id: id }, select: { id: true } });
      if (exists) sum.ignored++; else sum.unknown++;
    } catch {
      this.log.warn('Failed to apply a status update (details omitted)');
    }
  }
}
