import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { ApiError } from '../common/errors/api-error';
import { TenantTx } from '../tenancy/tenant-tx';
import { AuthContext } from '../tenancy/auth-context';

/**
 * Global, after RolesGuard. A token stays valid for up to an hour, so for people of a school the database has the last word: whoever
 * was switched off, was given another role or belongs to a closed school is refused at once, on every route. The answer is 401 and not
 * 403, so that the app renews the sign-in: with a new role that helps, and otherwise the app shows the sign-in page.
 */
@Injectable()
export class ActiveStaffGuard implements CanActivate {
  constructor(private readonly tx: TenantTx) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const auth: AuthContext | undefined = context.switchToHttp().getRequest().auth; // none on public routes
    if (!auth?.schoolId) return true;
    const active = await this.tx.run((db) => db.staffProfile.findFirst({
      where: { authUserId: auth.userId, role: auth.role, isActive: true, deletedAt: null, school: { isActive: true, deletedAt: null } }, select: { id: true },
    }));
    if (!active) throw ApiError.unauthenticated('This account is not active for this school');
    return true;
  }
}
