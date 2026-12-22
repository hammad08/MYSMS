import { CanActivate, ExecutionContext, Injectable, Logger } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ApiError } from '../common/errors/api-error';
import { Role } from '../tenancy/auth-context';
import { IS_PUBLIC, ROLES_KEY } from './decorators';
import { isGateRoute } from './gate-routes';

/** Global, after AuthGuard. A non-public handler with no @Roles is refused, so a forgotten decorator closes the route instead of opening it. */
@Injectable()
export class RolesGuard implements CanActivate {
  private readonly log = new Logger('Roles');
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;
    const roles = this.reflector.getAllAndOverride<Role[]>(ROLES_KEY, targets);
    const auth = context.switchToHttp().getRequest().auth;
    if (!auth) throw ApiError.unauthenticated();
    if (!roles || roles.length === 0) {
      this.log.error(`Route ${context.getClass().name}.${context.getHandler().name} has no @Roles or @Public; refusing`);
      throw ApiError.forbidden();
    }
    // The gate scanner account is confined by an allow-list in code, on top of @Roles, so a loose @Roles elsewhere cannot widen it.
    if (auth.role === 'gate') {
      const req = context.switchToHttp().getRequest();
      if (!isGateRoute(req.method, req.originalUrl ?? req.url)) throw ApiError.forbidden();
    }
    if (!roles.includes(auth.role)) throw ApiError.forbidden();
    return true;
  }
}
