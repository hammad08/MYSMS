import { Injectable } from '@nestjs/common';
import { ApiError } from '../common/errors/api-error';
import { paginate, skipTake } from '../common/http/pagination';
import { RequestContext } from '../tenancy/request-context';
import { SystemTx } from '../tenancy/system-tx';
import { TenantTx } from '../tenancy/tenant-tx';
import { AuditLogQuery } from './audit.dto';

/** Always an object, as the contract says: one entry the app cannot read would close the whole log to it. */
const details = (v: unknown) => (v == null ? null : typeof v === 'object' && !Array.isArray(v) ? v : { items: v });

const toDto = (r: any) => ({
  id: r.id, school_id: r.schoolId, actor_id: r.actorId, actor_name: r.actorName, action: r.action, entity: r.entity, entity_id: r.entityId,
  before: details(r.before), after: details(r.after), reason: r.reason, request_id: r.requestId, created_at: r.createdAt.toISOString(),
});

/** Read side of the audit trail. Admin: own school (row level security does the scoping). Super admin: every school, optionally one. */
@Injectable()
export class AuditViewer {
  constructor(private readonly ctx: RequestContext, private readonly tenant: TenantTx, private readonly system: SystemTx) {}

  async list(q: AuditLogQuery) {
    const auth = this.ctx.auth!;
    const where: Record<string, unknown> = {
      ...(q.entity ? { entity: { in: q.entity.split(',').map((e) => e.trim()).filter(Boolean) } } : {}),
      ...(q.actor ? { actorId: q.actor } : {}),
      ...(q.from || q.to ? { createdAt: { ...(q.from ? { gte: new Date(q.from) } : {}), ...(q.to ? { lte: new Date(q.to) } : {}) } } : {}),
    };
    if (q.from && q.to && new Date(q.from) > new Date(q.to)) throw ApiError.validation([{ field: 'from', code: 'range', message: 'from must not be after to' }]);
    const run = async (db: any) => {
      const [rows, total] = await Promise.all([
        db.auditLog.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], ...skipTake(q) }),
        db.auditLog.count({ where }),
      ]);
      return paginate(rows.map(toDto), total, q);
    };
    if (auth.role === 'super_admin') {
      if (q.schoolId) where.schoolId = q.schoolId;
      return this.system.run(run);
    }
    if (q.schoolId && q.schoolId !== auth.schoolId) throw ApiError.forbidden('schoolId is for the super admin');
    return this.tenant.run(run);
  }
}
