import { Inject, Injectable } from '@nestjs/common';
import { AppConfig } from '../common/config/config';
import { APP_CONFIG } from '../common/config/config.module';
import { PrismaService } from './prisma.service';
import { Tx } from './prisma-client';
import { RequestContext } from './request-context';

export type TxKind = 'tenant' | 'system';
export interface TxIdentity { kind: TxKind; schoolId: string | null; role: string }

/** Internal: opens the interactive transaction, applies app.school_id / app.role, runs the work. Used only by TenantTx and SystemTx. */
@Injectable()
export class TxRunner {
  constructor(private readonly prisma: PrismaService, private readonly ctx: RequestContext, @Inject(APP_CONFIG) private readonly cfg: AppConfig) {}

  async execute<T>(id: TxIdentity, fn: (tx: Tx) => Promise<T>, timeoutMs = this.cfg.db.txTimeoutMs): Promise<T> {
    const base = this.ctx.store();
    const active = base?.activeTx;
    if (active) {
      if (active.kind !== id.kind) throw new Error(`Cannot open a ${id.kind} transaction inside a ${active.kind} transaction`);
      return fn(active.client as Tx);
    }
    return this.prisma.client.$transaction(async (tx: Tx) => {
      if (this.cfg.db.setRole) await tx.$executeRawUnsafe(`SET LOCAL ROLE ${this.cfg.db.setRole}`);
      // is_local = true: the settings die with the transaction, so a pooled connection never carries a tenant to the next request.
      await tx.$queryRaw`SELECT set_config('app.school_id', ${id.schoolId ?? ''}, true), set_config('app.role', ${id.role}, true)`;
      if (!base) return fn(tx);
      return this.ctx.runWith({ ...base, activeTx: { kind: id.kind, client: tx } }, () => fn(tx));
    }, { timeout: timeoutMs, maxWait: 5000 });
  }
}
