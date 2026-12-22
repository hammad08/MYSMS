import { Inject, Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import { AppConfig } from '../common/config/config';
import { APP_CONFIG } from '../common/config/config.module';
import { loadPrismaClientModule, PrismaClient } from './prisma-client';

/**
 * Owns the connection pool and the Prisma client (engineType "client" + adapter-pg). Deliberately NOT exported from the
 * tenancy module: feature code gets data only through TenantTx.run (or SystemTx.run in server jobs), so a query can never
 * run outside a transaction that has the tenant settings applied.
 */
@Injectable()
export class PrismaService implements OnModuleDestroy {
  private readonly log = new Logger('Prisma');
  readonly pool: Pool;
  readonly client: PrismaClient;

  constructor(@Inject(APP_CONFIG) cfg: AppConfig) {
    this.pool = new Pool({ connectionString: cfg.db.url, max: cfg.db.poolMax, connectionTimeoutMillis: 5000, idleTimeoutMillis: 30000 });
    this.pool.on('error', (e) => this.log.error(`idle client error: ${e.message}`));
    const { PrismaClient: Client } = loadPrismaClientModule();
    this.client = new Client({ adapter: new PrismaPg(this.pool) });
  }

  /** Cheap connectivity probe for /health. Runs no tenant data query. */
  async ping(timeoutMs = 2000): Promise<boolean> {
    try {
      await Promise.race([
        this.pool.query('SELECT 1'),
        new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), timeoutMs).unref()),
      ]);
      return true;
    } catch { return false; }
  }

  async onModuleDestroy() {
    await this.client.$disconnect().catch(() => undefined);
    await this.pool.end().catch(() => undefined);
  }
}

/** Exported probe used by /health; exposes nothing else of the pool. */
@Injectable()
export class DbHealth {
  constructor(private readonly prisma: PrismaService) {}
  check(): Promise<boolean> { return this.prisma.ping(); }
}
