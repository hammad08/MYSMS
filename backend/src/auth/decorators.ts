import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import { AuthContext, Role } from '../tenancy/auth-context';

export const IS_PUBLIC = 'auth:public';
export const ROLES_KEY = 'auth:roles';

/** No token needed. Use sparingly: health, login, refresh, webhooks (which verify their own signature). */
export const Public = () => SetMetadata(IS_PUBLIC, true);
/** Roles allowed on a handler or controller. Every non-public handler must declare them; a handler without them is refused (fail closed). */
export const Roles = (...roles: Role[]) => SetMetadata(ROLES_KEY, roles);
/** The verified caller. */
export const CurrentUser = createParamDecorator((_d: unknown, ctx: ExecutionContext): AuthContext => ctx.switchToHttp().getRequest().auth);
