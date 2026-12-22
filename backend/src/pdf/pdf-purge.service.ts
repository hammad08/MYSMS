import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { AppConfig } from '../common/config/config';
import { APP_CONFIG } from '../common/config/config.module';
import { PDF_STORAGE, PdfStorage } from './storage/pdf-storage';

export const RETENTION_DAYS = 7;
const DAY_MS = 86_400_000;
const BATCH = 100;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Deletes stored PDFs once they are more than 7 full days old. Files are grouped by UTC day, so a file lives between 7 and 8 days
 * and is never removed early. Runs at start-up and every hour (off when NODE_ENV=test or PDF_PURGE=off). Deleting twice is harmless,
 * so several API processes need no lock.
 */
@Injectable()
export class PdfPurgeService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('PdfPurge');
  private timer: NodeJS.Timeout | null = null;
  private inFlight: Promise<void> | null = null;

  constructor(@Inject(PDF_STORAGE) private readonly storage: PdfStorage, @Inject(APP_CONFIG) private readonly cfg: AppConfig) {}

  onModuleInit(): void {
    if (this.cfg.nodeEnv === 'test' || process.env.PDF_PURGE === 'off') return;
    this.tick();
    this.timer = setInterval(() => this.tick(), 3_600_000);
    this.timer.unref();
  }
  async onModuleDestroy(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    await this.inFlight;
  }

  private tick(): void {
    if (this.inFlight) return;
    this.inFlight = this.purge().then((n) => { if (n) this.log.log(`deleted ${n} stored PDFs older than ${RETENTION_DAYS} days`); }, (e: Error) => this.log.error(`purge failed: ${e.message}`)).finally(() => { this.inFlight = null; });
  }

  /** Returns how many files were deleted. */
  async purge(now = new Date()): Promise<number> {
    // The newest day whose last file is 7 days old: today minus 8.
    const lastDay = new Date(now.getTime() - (RETENTION_DAYS + 1) * DAY_MS).toISOString().slice(0, 10);
    let deleted = 0;
    // Day folders sort oldest first, so the ones to delete are always at the front.
    for (const d of await this.storage.list('', 1000)) if (d.isFolder && DAY.test(d.name) && d.name <= lastDay) deleted += await this.clear(d.name);
    return deleted;
  }

  private async clear(folder: string): Promise<number> {
    let deleted = 0, before = '';
    for (;;) {
      const items = await this.storage.list(folder, BATCH);
      const seen = items.map((x) => x.name).join('/');
      if (!items.length) return deleted;
      if (seen === before) throw new Error('deleted PDFs are still listed'); // never loop on a store that ignores deletes
      before = seen;
      for (const x of items) if (x.isFolder) deleted += await this.clear(`${folder}/${x.name}`);
      const files = items.filter((x) => !x.isFolder).map((x) => `${folder}/${x.name}`);
      if (files.length) await this.storage.remove(files);
      deleted += files.length;
    }
  }
}
