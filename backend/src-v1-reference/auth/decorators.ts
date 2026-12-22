import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import type { AuthUser, RoleName } from './auth.types';

export const ROLES_KEY = 'roles';
export const IS_PUBLIC_KEY = 'isPublic';
export const TEACHER_SCOPE_KEY = 'teacherScope';

/** Roles allowed on a route. A route without @Roles is open to any authenticated non-gate user. */
export const Roles = (...roles: RoleName[]) => SetMetadata(ROLES_KEY, roles);
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);

export interface TeacherScopeOptions {
  /** Where to read ids from (query, params, body). Defaults shown. */
  class?: string[];
  section?: string[];
  subject?: string[];
  /** Require this send permission on the matching assignment. */
  permission?: 'can_send_notices' | 'can_send_reports';
}
/** Enforce teacher-assignment scoping on a route (admins pass through). */
export const TeacherScope = (opts: TeacherScopeOptions = {}) => SetMetadata(TEACHER_SCOPE_KEY, opts);

export const CurrentUser = createParamDecorator((_d: unknown, ctx: ExecutionContext): AuthUser => {
  return ctx.switchToHttp().getRequest().user;
});
