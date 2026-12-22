import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Job, Worker } from 'bullmq';
import { PrismaService } from '../../auth/prisma.service';
import { CryptoService } from '../config/crypto.service';
import { WHATSAPP_API_CLIENT } from '../config/whatsapp-api.client';
import { classifyError, scrub } from './classify';
import { redisConnection } from './outbox.queue';
import {
  DEFAULT_SEND_RATE, FINAL_SENT, MAX_ATTEMPTS, OUTBOX_QUEUE_NAME, OutboxJobData, TransientSendError, WhatsAppSendClient,
} from './outbox.types';

export interface JobContext { attempt: number; maxAttempts: number }

/** Rate (messages per second) from whatsapp_config.send_rate_per_sec, else env WHATSAPP_RATE_PER_SEC, else 10. */
export async function resolveSendRate(prisma: PrismaService, env: Record<string, string | undefined> = process.env): Promise<number> {
  const cfg = await (prisma as any).whatsappConfig.findFirst({ select: { send_rate_per_sec: true } });
  const n = Number(cfg?.send_rate_per_sec ?? env.WHATSAPP_RATE_PER_SEC ?? DEFAULT_SEND_RATE);
  return Number.isInteger(n) && n > 0 ? n : DEFAULT_SEND_RATE;
}

export function workerOptions(rate: number) {
  return { concurrency: Math.min(10, Math.max(1, rate)), limiter: { max: rate, duration: 1000 } };
}

/** One job = one outbox row. Holds all send logic; the BullMQ wiring is in OutboxWorker below. */
@Injectable()
export class OutboxProcessor {
  private readonly logger = new Logger('OutboxProcessor');
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    @Inject(WHATSAPP_API_CLIENT) private readonly client: WhatsAppSendClient,
  ) {}

  async process(outboxId: string, ctx: JobContext): Promise<'sent' | 'skipped' | 'failed'> {
    const db = this.prisma as any;
    const row = await db.messageOutbox.findUnique({ where: { id: outboxId }, include: { template: true } });
    if (!row) return 'skipped';
    // Re-check inside the job: never send a row that was already sent, delivered, read or failed.
    if (row.status !== 'pending' && row.status !== 'queued') {
      this.logger.log(`skip ${outboxId}: status ${row.status}`);
      return 'skipped';
    }
    // Atomic claim guards against two workers holding the same row.
    const claim = await db.messageOutbox.updateMany({
      where: { id: outboxId, status: { in: ['pending', 'queued'] } }, data: { attempts: { increment: 1 } },
    });
    if (claim.count === 0) return 'skipped';

    const tpl = row.template;
    if (!tpl) return this.fail(outboxId, 'TEMPLATE_NOT_FOUND', 'Template no longer exists');
    if (tpl.status !== 'approved') return this.fail(outboxId, 'TEMPLATE_NOT_APPROVED', `Template ${tpl.name} is ${tpl.status}`);

    const cfg = await db.whatsappConfig.findFirst();
    if (!cfg) return this.fail(outboxId, 'NOT_CONFIGURED', 'WhatsApp is not configured');

    let token: string | undefined;
    try {
      token = this.crypto.decrypt(cfg.access_token_encrypted); // used only here, never logged or stored
      const components = Array.isArray((row.payload as any)?.components) ? (row.payload as any).components : [];
      const { messageId } = await this.client.sendTemplate({
        phoneNumberId: cfg.phone_number_id, accessToken: token, to: String(row.to_e164).replace(/^\+/, ''),
        templateName: tpl.name, language: tpl.language, components,
      });
      await db.messageOutbox.updateMany({
        // Do not clobber a newer webhook status.
        where: { id: outboxId, status: { in: ['pending', 'queued'] } },
        data: { status: 'sent', wa_message_id: messageId, sent_at: new Date(), error_code: null, error_message: null },
      });
      return 'sent';
    } catch (e) {
      const c = classifyError(e, token);
      if (c.transient && ctx.attempt < ctx.maxAttempts) {
        await db.messageOutbox.updateMany({
          where: { id: outboxId, status: { in: ['pending', 'queued'] } }, data: { status: 'queued', error_code: c.code, error_message: c.message },
        });
        throw new TransientSendError(c.message, c.code); // BullMQ re-runs it after exponential backoff
      }
      return this.fail(outboxId, c.code, c.message);
    }
  }

  private async fail(id: string, code: string, message: string): Promise<'failed'> {
    await (this.prisma as any).messageOutbox.updateMany({
      where: { id, status: { in: ['pending', 'queued'] } }, data: { status: 'failed', error_code: code, error_message: scrub(message) },
    });
    this.logger.warn(`message ${id} failed: ${code}`);
    return 'failed';
  }
}

/** Runs the BullMQ Worker. Only the worker process (src/worker.ts) imports this provider. */
@Injectable()
export class OutboxWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('OutboxWorker');
  private worker?: Worker<OutboxJobData>;
  constructor(private readonly prisma: PrismaService, private readonly processor: OutboxProcessor) {}

  async onModuleInit() {
    const rate = await resolveSendRate(this.prisma);
    this.worker = new Worker<OutboxJobData>(
      OUTBOX_QUEUE_NAME,
      (job: Job<OutboxJobData>) => this.processor.process(job.data.outboxId, { attempt: job.attemptsMade + 1, maxAttempts: job.opts.attempts ?? MAX_ATTEMPTS }),
      { connection: redisConnection(), ...workerOptions(rate) },
    );
    this.worker.on('failed', (job, err) => this.logger.warn(`job ${job?.id} attempt ${job?.attemptsMade} failed: ${scrub(err.message)}`));
    this.worker.on('error', (err) => this.logger.error(scrub(err.message)));
    this.logger.log(`worker started, limit ${rate} msg/sec`);
  }

  async onModuleDestroy() {
    await this.worker?.close();
  }
}

export { FINAL_SENT };
