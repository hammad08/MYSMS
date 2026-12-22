import 'reflect-metadata';
import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AcademicService } from './academic.service';
import { AcademicController } from './academic.controller';
import { SettingsController } from '../settings/settings.controller';
import { RolesGuard } from '../auth/roles.guard';
import { AUDITED_KEY } from '../audit/audited.decorator';

function mockPrisma() {
  const sessions = [
    { id: 'a', name: '2025-26', start_date: new Date('2025-04-01'), end_date: new Date('2026-03-31'), is_current: true },
    { id: 'b', name: '2026-27', start_date: new Date('2026-04-01'), end_date: new Date('2027-03-31'), is_current: false },
  ];
  const tx = {
    academicSession: {
      findUnique: jest.fn(async ({ where }: any) => sessions.find((s) => s.id === where.id) ?? null),
      updateMany: jest.fn(async ({ where, data }: any) => { sessions.filter((s) => s.is_current && s.id !== where.NOT.id).forEach((s) => Object.assign(s, data)); }),
      update: jest.fn(async ({ where, data }: any) => Object.assign(sessions.find((s) => s.id === where.id)!, data)),
    },
  };
  const sections: any[] = [{ id: 's1', class_id: 'c1', name: 'A' }];
  const prisma: any = {
    sessions,
    $transaction: jest.fn(async (fn: any) => fn(tx)),
    class: { findUnique: jest.fn(async ({ where }: any) => (where.id === 'c1' ? { id: 'c1' } : null)) },
    section: {
      findUnique: jest.fn(async ({ where }: any) => sections.find((s) => s.class_id === where.class_id_name.class_id && s.name === where.class_id_name.name) ?? null),
      create: jest.fn(async ({ data }: any) => ({ id: 'new', ...data })),
    },
  };
  return prisma;
}

describe('AcademicService', () => {
  it('set-current leaves exactly one current session, in one transaction', async () => {
    const prisma = mockPrisma();
    const svc = new AcademicService(prisma);
    const res = await svc.setCurrent('b');
    expect(res).toMatchObject({ id: 'b', is_current: true, start_date: '2026-04-01' });
    expect(prisma.sessions.filter((s: any) => s.is_current).map((s: any) => s.id)).toEqual(['b']);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it('set-current on unknown session is 404 and changes nothing', async () => {
    const prisma = mockPrisma();
    await expect(new AcademicService(prisma).setCurrent('zzz')).rejects.toMatchObject({ status: 404 });
    expect(prisma.sessions.filter((s: any) => s.is_current).map((s: any) => s.id)).toEqual(['a']);
  });

  it('rejects a duplicate section name in the same class with 409', async () => {
    const prisma = mockPrisma();
    const svc = new AcademicService(prisma);
    await expect(svc.createSection('c1', { name: 'A' })).rejects.toMatchObject({ status: 409, response: { code: 'CONFLICT' } });
    expect(prisma.section.create).not.toHaveBeenCalled();
    await expect(svc.createSection('c1', { name: 'B' })).resolves.toMatchObject({ class_id: 'c1', name: 'B' });
  });

  it('maps a unique-violation race to 409', async () => {
    const prisma = mockPrisma();
    prisma.section.create.mockRejectedValueOnce({ code: 'P2002' });
    await expect(new AcademicService(prisma).createSection('c1', { name: 'Z' })).rejects.toMatchObject({ status: 409 });
  });

  it('rejects session with end before start (422)', async () => {
    await expect(new AcademicService(mockPrisma()).createSession({ name: 'x', start_date: '2026-04-01', end_date: '2026-01-01' }))
      .rejects.toMatchObject({ status: 422, response: { code: 'VALIDATION_ERROR' } });
  });
});

describe('RBAC on academic and settings controllers', () => {
  const guard = new RolesGuard(new Reflector());
  const ctx = (cls: any, handler: string, role: string, method: string): ExecutionContext =>
    ({ getHandler: () => cls.prototype[handler], getClass: () => cls, switchToHttp: () => ({ getRequest: () => ({ user: { id: 'u', role }, method, originalUrl: '/api/v1/x' }) }) }) as any;

  const writes: [any, string][] = [
    [AcademicController, 'createSession'], [AcademicController, 'setCurrent'], [AcademicController, 'createClass'],
    [AcademicController, 'createSection'], [AcademicController, 'createSubject'], [AcademicController, 'setClassSubjects'],
    [SettingsController, 'put'],
  ];
  it.each(writes)('teacher cannot call %p.%s, admin can', (cls, h) => {
    expect(() => guard.canActivate(ctx(cls, h, 'teacher', 'POST'))).toThrow(expect.objectContaining({ status: 403 }));
    expect(guard.canActivate(ctx(cls, h, 'admin', 'POST'))).toBe(true);
    expect(Reflect.getMetadata(AUDITED_KEY, cls.prototype[h])).toBeDefined();
  });
  it('teacher can read, gate cannot', () => {
    expect(guard.canActivate(ctx(AcademicController, 'listSessions', 'teacher', 'GET'))).toBe(true);
    expect(guard.canActivate(ctx(SettingsController, 'get', 'teacher', 'GET'))).toBe(true);
    expect(() => guard.canActivate(ctx(AcademicController, 'listClasses', 'gate', 'GET'))).toThrow();
  });
});
