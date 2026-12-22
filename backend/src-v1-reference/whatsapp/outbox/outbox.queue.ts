import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Queue } from 'bullmq';
import IORedis from 'ioredis';
import { BACKOFF_BASE_MS, MAX_ATTEMPTS, OUTBOX_QUEUE_NAME, OutboxJobData, OutboxQueue } from './outbox.types';

export function redisConnection(url = process.env.REDIS_URL ?? 'redis://localhost:6379'): IORedis {
  // BullMQ workers require maxRetriesPerRequest = null.
  return new IORedis(url, { maxRetriesPerRequest: null });
}

export const defaultJobOptions = {
  attempts: MAX_ATTEMPTS,
  backoff: { type: 'exponential' as const, delay: BACKOFF_BASE_MS },
  removeOnComplete: true,
  removeOnFail: true, // lets a later retry re-add the same job id
};

/** BullMQ producer. Job id = outbox row id, so the same row is never queued twice at once. */
@Injectable()
export class BullOutboxQueue implements OutboxQueue, OnModuleDestroy {
  private queue?: Queue<OutboxJobData>;
  private conn?: IORedis;

  private get q(): Queue<OutboxJobData> {
    if (!this.queue) {
      this.conn = redisConnection();
      this.queue = new Queue<OutboxJobData>(OUTBOX_QUEUE_NAME, { connection: this.conn, defaultJobOptions });
    }
    return this.queue;
  }

  async add(outboxId: string): Promise<void> {
    await this.q.add('send', { outboxId }, { jobId: outboxId });
  }

  async addBulk(ids: string[]): Promise<void> {
    if (ids.length) await this.q.addBulk(ids.map((id) => ({ name: 'send', data: { outboxId: id }, opts: { jobId: id } })));
  }

  async onModuleDestroy() {
    await this.queue?.close();
    this.conn?.disconnect();
  }
}
