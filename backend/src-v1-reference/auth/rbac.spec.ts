import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { GATE_ALLOWLIST, RolesGuard } from './roles.guard';
import { TeacherScopeGuard } from './teacher-scope.guard';
import { TeacherScopeService } from './teacher-scope.service';
import { Roles, TeacherScope } from './decorators';

function ctx(handler: any, req: any, cls: any = class {}): ExecutionContext {
  return { getHandler: () => handler, getClass: () => cls, switchToHttp: () => ({ getRequest: () => req }) } as any;
}
const req = (role: string, method: string, url: string, extra: any = {}) => ({ user: { id: 'u1', role, name: 'x' }, method, originalUrl: `/api/v1${url}`, params: {}, query: {}, body: {}, ...extra });

class Dummy {
  @Roles('admin', 'teacher', 'gate') scan() {}
  @Roles('admin', 'teacher') list() {}
  @Roles('admin', 'teacher', 'gate') sneaky() {} // gate listed by mistake on a non-scan route
  @Roles('admin') adminOnly() {}
  @TeacherScope() scoped() {}
}
const d = new Dummy();

describe('RolesGuard', () => {
  const guard = new RolesGuard(new Reflector());
  it('gate can scan and read today list', () => {
    expect(guard.canActivate(ctx(d.scan, req('gate', 'POST', '/attendance/scan')))).toBe(true);
    expect(guard.canActivate(ctx(d.scan, req('gate', 'POST', '/attendance/scan/batch')))).toBe(true);
    expect(guard.canActivate(ctx(d.scan, req('gate', 'GET', '/attendance/today?class=1&section=2')))).toBe(true);
  });
  it('gate is blocked from every other endpoint', () => {
    for (const [m, u] of [['GET', '/students'], ['PUT', '/attendance/manual'], ['GET', '/users'], ['POST', '/attendance/today'], ['GET', '/marks'], ['POST', '/notices/send']]) {
      expect(() => guard.canActivate(ctx(d.list, req('gate', m, u)))).toThrow(expect.objectContaining({ status: 403 }));
    }
    // allowlist wins over a mistaken @Roles('gate')
    expect(() => guard.canActivate(ctx(d.sneaky, req('gate', 'GET', '/students')))).toThrow(expect.objectContaining({ status: 403 }));
    // unannotated routes are closed to gate as well
    expect(() => guard.canActivate(ctx(function other() {}, req('gate', 'GET', '/results/class')))).toThrow();
    expect(GATE_ALLOWLIST.length).toBeGreaterThan(0);
  });
  it('enforces @Roles for teacher/admin', () => {
    expect(() => guard.canActivate(ctx(d.adminOnly, req('teacher', 'GET', '/users')))).toThrow(expect.objectContaining({ status: 403 }));
    expect(guard.canActivate(ctx(d.adminOnly, req('admin', 'GET', '/users')))).toBe(true);
    expect(guard.canActivate(ctx(d.list, req('teacher', 'GET', '/students')))).toBe(true);
  });
});

describe('Teacher assignment scoping', () => {
  const assignments = [{ id: 'a1', class_id: 'c1', section_id: 's1', subject_id: null }, { id: 'a2', class_id: 'c1', section_id: 's2', subject_id: 'math' }];
  const prisma = {
    teacherAssignment: {
      // emulates the where clause for the cases under test
      findFirst: jest.fn(async ({ where }: any) =>
        assignments.find((a) => a.class_id === where.class_id && a.section_id === where.section_id &&
          (!where.OR || where.OR.some((o: any) => o.subject_id === a.subject_id))) ?? null),
    },
  };
  const svc = new TeacherScopeService(prisma as any);
  const guard = new TeacherScopeGuard(new Reflector(), svc);
  const teacher = { id: 'u1', role: 'teacher' as const, name: 't' };

  it('allows assigned section, rejects unassigned section', async () => {
    await expect(svc.assertAccess(teacher, { classId: 'c1', sectionId: 's1' })).resolves.toBeUndefined();
    await expect(svc.assertAccess(teacher, { classId: 'c1', sectionId: 's9' })).rejects.toMatchObject({ status: 403 });
    await expect(svc.assertAccess(teacher, { classId: 'c9', sectionId: 's1' })).rejects.toMatchObject({ status: 403 });
  });
  it('subject-limited assignment rejects other subjects; whole-section assignment allows any', async () => {
    await expect(svc.assertAccess(teacher, { classId: 'c1', sectionId: 's2', subjectId: 'math' })).resolves.toBeUndefined();
    await expect(svc.assertAccess(teacher, { classId: 'c1', sectionId: 's2', subjectId: 'art' })).rejects.toMatchObject({ status: 403 });
    await expect(svc.assertAccess(teacher, { classId: 'c1', sectionId: 's1', subjectId: 'art' })).resolves.toBeUndefined();
  });
  it('admin bypasses, gate never passes', async () => {
    await expect(svc.assertAccess({ id: 'a', role: 'admin', name: 'a' }, { classId: 'zz', sectionId: 'zz' })).resolves.toBeUndefined();
    await expect(svc.assertAccess({ id: 'g', role: 'gate', name: 'g' }, { classId: 'c1', sectionId: 's1' })).rejects.toMatchObject({ status: 403 });
  });
  it('guard reads class/section from the request and blocks unassigned section', async () => {
    const ok = req('teacher', 'GET', '/marks', { query: { class: 'c1', section: 's1' } });
    const bad = req('teacher', 'GET', '/marks', { query: { class: 'c1', section: 's9' } });
    const missing = req('teacher', 'GET', '/marks', { query: {} });
    await expect(guard.canActivate(ctx(d.scoped, ok))).resolves.toBe(true);
    await expect(guard.canActivate(ctx(d.scoped, bad))).rejects.toMatchObject({ status: 403 });
    await expect(guard.canActivate(ctx(d.scoped, missing))).rejects.toMatchObject({ status: 422 });
  });
});
