import { Injectable } from '@nestjs/common';
import { ApiError } from '../common/errors/api-error';
import { RequestContext } from './request-context';
import { Tx } from './prisma-client';
import { TxRunner } from './tx-runner';

/**
 * The only door to tenant data for request handling.
 *
 *   await this.tx.run((db) => db.student.findMany());
 *
 * The school and role come from the verified token held in the request context, never from an argument, so a service cannot
 * pick another school or forget to scope. With no verified identity it throws (fail closed). Nested run() calls reuse the
 * outer transaction.
 */
@Injectable()
export class TenantTx {
  constructor(private readonly runner: TxRunner, private readonly ctx: RequestContext) {}

  /** `timeoutMs` is for the rare work that needs longer than DB_TX_TIMEOUT_MS; it counts only when this call opens the transaction. */
  run<T>(fn: (tx: Tx) => Promise<T>, opts: { timeoutMs?: number } = {}): Promise<T> {
    const auth = this.ctx.auth;
    if (!auth) throw ApiError.unauthenticated();
    return this.runner.execute({ kind: 'tenant', schoolId: auth.schoolId, role: auth.role }, fn, opts.timeoutMs);
  }
}
