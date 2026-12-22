import { Injectable } from '@nestjs/common';
import { ApiError } from '../common/errors/api-error';
import { RequestContext } from '../tenancy/request-context';
import type { Prisma, Tx } from '../tenancy/prisma-client';
import { TenantTx } from '../tenancy/tenant-tx';
import { auditJson } from './audit.sanitize';

export interface AuditDetails {
  before?: unknown;
  after?: unknown;
  /** Required by contract for unpublish and attendance corrections; shown in the viewer. */
  reason?: string | null;
  /** Any other key is stored inside `after` (so `{ count: 5 }` is kept without a before/after pair). */
  [extra: string]: unknown;
}

export interface AuditOptions {
  /** Needed when there is no school on the caller (super admin, jobs). Inside a tenant transaction it must equal the caller's school or the database refuses. */
  schoolId?: string;
  /** For jobs and scripts with no request identity. */
  actor?: { id?: string | null; role?: string | null; name?: string | null };
}

/**
 * Append-only audit trail. Call it INSIDE the transaction of the action it records:
 *
 *   await this.tx.run(async (db) => { ...change...; await this.audit.log('student.update', 'student', id, { before, after }); });
 *
 * It joins the transaction already open on this request (TenantTx or SystemTx), so the change and its audit row commit or
 * roll back together. Outside a transaction it opens a tenant one. Details are sanitised before storing: secrets and CNICs
 * are removed, phone numbers keep only their last 4 digits. There is no update or delete method, and the database blocks both.
 */
@Injectable()
export class AuditService {
  constructor(private readonly ctx: RequestContext, private readonly tenant: TenantTx) {}

  async log(action: string, entity: string, entityId: string | null | undefined, details: AuditDetails = {}, opts: AuditOptions = {}): Promise<void> {
    const { before, after, reason, ...extra } = details;
    const afterValue = Object.keys(extra).length ? { ...(isPlainObject(after) ? after : after === undefined ? {} : { value: after }), ...extra } : after;
    const auth = this.ctx.auth;
    const schoolId = opts.schoolId ?? auth?.schoolId ?? null;
    if (!schoolId) throw new Error('AuditService.log needs a school id (pass opts.schoolId when the caller has none)');
    const data: Prisma.AuditLogUncheckedCreateInput = {
      schoolId,
      actorId: opts.actor ? opts.actor.id ?? null : auth?.userId ?? null,
      actorRole: opts.actor ? opts.actor.role ?? null : auth?.role ?? null,
      actorName: clip((opts.actor ? opts.actor.name : auth?.displayName ?? auth?.email) ?? null, 120),
      action: clip(action, 100)!, entity: clip(entity, 100)!, entityId: entityId == null ? null : clip(String(entityId), 100),
      ...jsonField('before', auditJson(before)),
      ...jsonField('after', auditJson(afterValue)),
      reason: reason ? clip(String(reason), 500) : null,
      requestId: this.ctx.store()?.requestId && this.ctx.requestId !== 'unknown' ? this.ctx.requestId : null,
    };
    const active = this.ctx.store()?.activeTx?.client as Tx | undefined;
    if (active) { await active.auditLog.create({ data }); return; }
    if (!auth) throw ApiError.unauthenticated();
    await this.tenant.run((db) => db.auditLog.create({ data }));
  }
}

const isPlainObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const clip = (s: string | null, n: number) => (s == null ? null : s.slice(0, n));
/** Omitted when empty so the column stays SQL NULL (the Prisma JsonNull value is not needed). */
const jsonField = (k: 'before' | 'after', v: unknown) => (v == null ? {} : { [k]: v as Prisma.InputJsonValue });
