import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { IS_PUBLIC_KEY, ROLES_KEY } from './decorators';
import { forbidden } from './errors';
import type { RoleName } from './auth.types';

/**
 * Routes a gate (scanner) user may reach, regardless of what @Roles says.
 * Defense in depth: even if someone adds @Roles('gate', ...) to another route, the gate stays locked out.
 * Matched on `METHOD path` with the global prefix stripped.
 */
export const GATE_ALLOWLIST: RegExp[] = [
  /^POST \/attendance\/scan$/,
  /^POST \/attendance\/scan\/batch$/,
  /^GET \/attendance\/today$/,
  // session housekeeping every role needs
  /^GET \/me$/,
  /^POST \/auth\/logout$/,
  /^POST \/auth\/change-password$/,
];

export function routeKey(req: { method: string; originalUrl?: string; url?: string }): string {
  const raw = (req.originalUrl ?? req.url ?? '').split('?')[0].replace(/\/+$/, '');
  const path = raw.replace(/^\/api\/v1/, '') || '/';
  return `${req.method.toUpperCase()} ${path}`;
}

/** Global guard (runs after JwtAuthGuard). */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(ctx: ExecutionContext): boolean {
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, targets)) return true;
    const req = ctx.switchToHttp().getRequest();
    const user = req.user as { role: RoleName } | undefined;
    if (!user) throw forbidden();
    const roles = this.reflector.getAllAndOverride<RoleName[] | undefined>(ROLES_KEY, targets);

    if (user.role === 'gate') {
      const key = routeKey(req);
      const reachable = GATE_ALLOWLIST.some((re) => re.test(key));
      // Gate needs both: allowlisted route AND (no @Roles for shared endpoints, or gate listed).
      if (!reachable || (roles && !roles.includes('gate'))) throw forbidden('Gate accounts can only use scanning');
      return true;
    }
    if (roles && roles.length > 0 && !roles.includes(user.role)) throw forbidden('Your role cannot perform this action');
    return true;
  }
}
