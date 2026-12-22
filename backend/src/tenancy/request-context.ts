import { Injectable } from '@nestjs/common';
import { AsyncLocalStorage } from 'async_hooks';
import { AuthContext } from './auth-context';

export interface Store {
  requestId: string;
  auth?: AuthContext;
  /** Set while a TenantTx / SystemTx callback runs, so nested calls reuse the same transaction. */
  activeTx?: { kind: 'tenant' | 'system'; client: unknown };
  cache: Map<string, unknown>;
}

/** Per-request state kept in AsyncLocalStorage (one instance, no request-scoped providers, so no performance cost). */
@Injectable()
export class RequestContext {
  private readonly als = new AsyncLocalStorage<Store>();

  run<T>(requestId: string, fn: () => T): T {
    return this.als.run({ requestId, cache: new Map() }, fn);
  }
  /** Run with an explicit store; used by the transaction runners to mark the active transaction. */
  runWith<T>(store: Store, fn: () => T): T { return this.als.run(store, fn); }
  store(): Store | undefined { return this.als.getStore(); }
  get requestId(): string { return this.als.getStore()?.requestId ?? 'unknown'; }
  get auth(): AuthContext | undefined { return this.als.getStore()?.auth; }
  /** Called by the auth guard (and by login, after verifying the token it just received) and nowhere else. */
  setAuth(auth: AuthContext): void {
    const s = this.als.getStore();
    if (!s) throw new Error('No request context');
    s.auth = auth;
  }
}
