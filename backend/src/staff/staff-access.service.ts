import { Injectable } from '@nestjs/common';
import { ApiError } from '../common/errors/api-error';
import { AuthContext } from '../tenancy/auth-context';
import { RequestContext } from '../tenancy/request-context';
import { TenantTx } from '../tenancy/tenant-tx';

/**
 * Per-user permissions that live in the database rather than the token (a token can be up to an hour old).
 * can_send: lets a teacher send the diary and notices. Results are never covered by it (results routes stay @Roles('admin')).
 */
@Injectable()
export class StaffAccessService {
  constructor(private readonly tx: TenantTx, private readonly ctx: RequestContext) {}

  /** Admin: always. Teacher: only when active, not deleted and flagged by an admin. Everyone else: no. Cached for the request. */
  async canSend(auth: AuthContext | undefined = this.ctx.auth): Promise<boolean> {
    if (!auth) return false;
    if (auth.role === 'admin') return true;
    if (auth.role !== 'teacher') return false;
    const cache = this.ctx.store()?.cache;
    const key = `canSend:${auth.userId}`;
    if (cache?.has(key)) return cache.get(key) as boolean;
    const ok = await this.tx.run(async (db) => {
      const s = await db.staffProfile.findFirst({ where: { authUserId: auth.userId, role: 'teacher', isActive: true, deletedAt: null }, select: { canSend: true } });
      return !!s?.canSend;
    });
    cache?.set(key, ok);
    return ok;
  }

  async assertCanSend(): Promise<void> {
    if (!(await this.canSend())) throw ApiError.forbidden('You have not been given permission to send. Ask an admin.');
  }
}
