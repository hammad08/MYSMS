import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { TEACHER_SCOPE_KEY, TeacherScopeOptions } from './decorators';
import { TeacherScopeService } from './teacher-scope.service';
import { validation } from './errors';
import type { AuthUser } from './auth.types';

const first = (req: any, keys: string[]): string | undefined => {
  for (const k of keys) for (const src of [req.params, req.query, req.body]) {
    const v = src?.[k];
    if (typeof v === 'string' && v) return v;
  }
  return undefined;
};

/** Global guard: acts only on routes decorated with @TeacherScope(). */
@Injectable()
export class TeacherScopeGuard implements CanActivate {
  constructor(private readonly reflector: Reflector, private readonly scope: TeacherScopeService) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const opts = this.reflector.getAllAndOverride<TeacherScopeOptions | undefined>(TEACHER_SCOPE_KEY, [ctx.getHandler(), ctx.getClass()]);
    if (!opts) return true;
    const req = ctx.switchToHttp().getRequest();
    const user = req.user as AuthUser;
    if (user.role === 'admin') return true;
    const classId = first(req, opts.class ?? ['class', 'class_id', 'classId']);
    const sectionId = first(req, opts.section ?? ['section', 'section_id', 'sectionId']);
    const subjectId = first(req, opts.subject ?? ['subject', 'subject_id', 'subjectId']);
    if (!classId || !sectionId) throw validation('class and section are required', [
      ...(!classId ? [{ field: 'class', message: 'required' }] : []),
      ...(!sectionId ? [{ field: 'section', message: 'required' }] : []),
    ]);
    await this.scope.assertAccess(user, { classId, sectionId, subjectId, sessionId: first(req, ['session', 'session_id']), permission: opts.permission });
    return true;
  }
}
