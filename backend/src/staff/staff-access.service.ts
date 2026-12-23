import { Injectable } from '@nestjs/common';
import { ApiError } from '../common/errors/api-error';
import { AuthContext } from '../tenancy/auth-context';
import { RequestContext } from '../tenancy/request-context';
import { TenantTx } from '../tenancy/tenant-tx';

export type Sendable = 'results' | 'diary' | 'notices';
const FLAG = { results: 'canSendResults', diary: 'canSendDiary', notices: 'canSendNotices' } as const;

/**
 * Per-user permissions that live in the database rather than the token (a token can be up to an hour old).
 * can_send_results, can_send_diary and can_send_notices: what an admin lets this teacher send to the parents of their own classes.
 */
@Injectable()
export class StaffAccessService {
  constructor(private readonly tx: TenantTx, private readonly ctx: RequestContext) {}

  /** Admin: always. Teacher: only when active, not deleted and flagged by an admin. Everyone else: no. Cached for the request. */
  async canSend(what: Sendable, auth: AuthContext | undefined = this.ctx.auth): Promise<boolean> {
    if (!auth) return false;
    if (auth.role === 'admin') return true;
    if (auth.role !== 'teacher') return false;
    const cache = this.ctx.store()?.cache;
    const key = `canSend:${what}:${auth.userId}`;
    if (cache?.has(key)) return cache.get(key) as boolean;
    const ok = await this.tx.run(async (db) => {
      const s = await db.staffProfile.findFirst({ where: { authUserId: auth.userId, role: 'teacher', isActive: true, deletedAt: null }, select: { canSendResults: true, canSendDiary: true, canSendNotices: true } });
      return !!s?.[FLAG[what]];
    });
    cache?.set(key, ok);
    return ok;
  }

  /** One of them is enough. */
  async assertCanSend(...what: Sendable[]): Promise<void> {
    for (const w of what) if (await this.canSend(w)) return;
    throw ApiError.forbidden(`You have not been given permission to send ${what.length > 1 ? 'to parents' : what[0] === 'diary' ? 'the diary' : what[0]}. Ask an admin.`);
  }
}
