import { Injectable } from '@nestjs/common';
import { Tx } from './prisma-client';
import { TxRunner } from './tx-runner';

/**
 * Role 'system' bypasses the tenant policy. For server-initiated work only: queue workers, the WhatsApp webhook, school
 * creation. It takes no school or role argument and never reads the request, so no client-controlled value can reach it.
 * Do not call it from a handler on behalf of a user action that TenantTx can do. It refuses to run inside a tenant transaction.
 */
@Injectable()
export class SystemTx {
  constructor(private readonly runner: TxRunner) {}

  run<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.runner.execute({ kind: 'system', schoolId: null, role: 'system' }, fn);
  }
}
