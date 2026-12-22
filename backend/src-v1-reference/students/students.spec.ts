import 'reflect-metadata';
import { Reflector } from '@nestjs/core';
import { lastValueFrom, of } from 'rxjs';
import { StudentsService } from './students.service';
import { StudentsController } from './students.controller';
import { TeacherScopeService } from '../auth/teacher-scope.service';
import { AuditInterceptor } from '../audit/audit.interceptor';
import { stripSecrets } from '../audit/sanitize';
import { auditSafe, maskPhone, normalizePhone } from './phone';
import { parseCsv } from './csv';

const admin: any = { id: 'u-admin', role: 'admin', name: 'A' };
const teacher: any = { id: 'u-teacher', role: 'teacher', name: 'T' };
const SESSION = 'ses1', CLASS_A = 'cl1', SEC_A = 'sec1', SEC_B = 'sec2', CLASS_B = 'cl2';

function jpeg(size = 100) { const b = Buffer.alloc(size, 1); b[0] = 0xff; b[1] = 0xd8; b[2] = 0xff; return b; }
const p2002 = () => Object.assign(new Error('unique'), { code: 'P2002' });

function mockPrisma(over: any = {}) {
  const guardians: any[] = [];
  const prisma: any = {
    guardians,
    student: {
      findUnique: jest.fn(async () => null),
      findMany: jest.fn(async () => []),
      count: jest.fn(async () => 0),
      create: jest.fn(async ({ data }: any) => ({ id: 's-new', is_active: true, ...data, guardians: data.guardians?.create ?? [], enrollments: [] })),
      update: jest.fn(async () => ({})),
    },
    enrollment: { findUnique: jest.fn(async () => null), findFirst: jest.fn(async () => null), create: jest.fn(async ({ data }: any) => ({ id: 'e1', ...data })) },
    academicSession: { findUnique: jest.fn(async ({ where }: any) => (where.id === SESSION ? { id: SESSION } : null)), findMany: jest.fn(async () => [{ id: SESSION, name: '2026-27', is_current: true }]) },
    section: { findUnique: jest.fn(async ({ where }: any) => ({ [SEC_A]: { id: SEC_A, class_id: CLASS_A }, [SEC_B]: { id: SEC_B, class_id: CLASS_B } } as any)[where.id] ?? null) },
    class: { findMany: jest.fn(async () => [{ id: CLASS_A, name: 'Five', sections: [{ id: SEC_A, name: 'A' }] }]) },
    teacherAssignment: { findMany: jest.fn(async () => []), findFirst: jest.fn(async () => null) },
    guardian: {
      findFirst: jest.fn(async ({ where }: any) => guardians.find((g) => g.id === where.id && g.student_id === where.student_id) ?? null),
      findMany: jest.fn(async () => guardians),
      count: jest.fn(async () => guardians.length),
      updateMany: jest.fn(async ({ where, data }: any) => { guardians.filter((g) => g.student_id === where.student_id && (!where.id || g.id !== where.id.not)).forEach((g) => Object.assign(g, data)); }),
      create: jest.fn(async ({ data }: any) => { const g = { id: `g${guardians.length + 1}`, ...data }; guardians.push(g); return g; }),
      update: jest.fn(async ({ where, data }: any) => { const g = guardians.find((x) => x.id === where.id); Object.keys(data).forEach((k) => data[k] === undefined || (g[k] = data[k])); return g; }),
    },
    $transaction: jest.fn(async (fn: any) => fn(prisma)),
    ...over,
  };
  prisma.student.findUnique.mockImplementation(async ({ where }: any) => (where.id === 's1' ? { id: 's1', photo_url: null, is_active: true, guardians: [], enrollments: [] } : null));
  return prisma;
}
const storage = () => ({ save: jest.fn(async () => ({ url: 'http://x/uploads/students/abc.jpg' })), remove: jest.fn(async () => undefined) });
const build = (prisma: any, st: any = storage()) => ({ svc: new StudentsService(prisma, new TeacherScopeService(prisma), st), st });

describe('phone normalisation', () => {
  it.each([
    ['03001234567', '+923001234567'],
    ['0300-1234567', '+923001234567'],
    ['3001234567', '+923001234567'],
    ['+92 300 1234567', '+923001234567'],
    ['00923001234567', '+923001234567'],
    ['923001234567', '+923001234567'],
    ['+1 415 555 2671', '+14155552671'],
  ])('%s -> %s', (raw, e164) => expect(normalizePhone(raw)).toBe(e164));
  it.each(['', 'abc', '12345', '0300123', '+9230012345678901', '+92 300 12x4567', null])('rejects %p', (raw) => expect(normalizePhone(raw)).toBeNull());
  it('masks all but the last 4 digits', () => {
    expect(maskPhone('+923001234567')).toBe('+********4567');
    expect(maskPhone('+923001234567')).not.toContain('30012');
  });
});

describe('student create', () => {
  it('rejects an invalid guardian number with a field error and writes nothing', async () => {
    const prisma = mockPrisma();
    const { svc } = build(prisma);
    await expect(svc.create({ admission_no: 'A1', full_name: 'X', guardians: [{ name: 'P', whatsapp_e164: '12345' }] } as any)).rejects.toMatchObject({
      status: 422, response: { code: 'VALIDATION_ERROR', fields: [{ field: 'guardians.0.whatsapp_e164' }] },
    });
    expect(prisma.student.create).not.toHaveBeenCalled();
  });
  it('normalises local numbers and makes the first guardian primary', async () => {
    const prisma = mockPrisma();
    prisma.student.findUnique.mockImplementation(async ({ where }: any) => (where.admission_no ? null : { id: 's-new', admission_no: 'A1', full_name: 'X', is_active: true, guardians: [], enrollments: [] }));
    const { svc } = build(prisma);
    await svc.create({ admission_no: 'A1', full_name: 'X', guardians: [{ name: 'P', whatsapp_e164: '03001234567' }, { name: 'Q', whatsapp_e164: '03111234567' }] } as any);
    const data = prisma.student.create.mock.calls[0][0].data;
    expect(data.guardians.create.map((g: any) => [g.whatsapp_e164, g.is_primary])).toEqual([['+923001234567', true], ['+923111234567', false]]);
  });
  it('rejects two primary guardians', async () => {
    const { svc } = build(mockPrisma());
    await expect(svc.create({ admission_no: 'A1', full_name: 'X', guardians: [{ name: 'P', whatsapp_e164: '03001234567', is_primary: true }, { name: 'Q', whatsapp_e164: '03111234567', is_primary: true }] } as any)).rejects.toMatchObject({ status: 422 });
  });
  it('duplicate admission_no returns 409 CONFLICT', async () => {
    const prisma = mockPrisma();
    prisma.student.findUnique.mockResolvedValue({ id: 'other' });
    await expect(build(prisma).svc.create({ admission_no: 'A1', full_name: 'X' } as any)).rejects.toMatchObject({ status: 409, response: { code: 'CONFLICT' } });
    expect(prisma.student.create).not.toHaveBeenCalled();
  });
  it('a race on the unique index also returns 409', async () => {
    const prisma = mockPrisma();
    prisma.student.findUnique.mockResolvedValue(null);
    prisma.student.create.mockRejectedValue(p2002());
    await expect(build(prisma).svc.create({ admission_no: 'A1', full_name: 'X' } as any)).rejects.toMatchObject({ status: 409 });
  });
  it('rejects a section that does not belong to the class', async () => {
    const prisma = mockPrisma();
    await expect(build(prisma).svc.create({ admission_no: 'A1', full_name: 'X', enrollment: { session_id: SESSION, class_id: CLASS_A, section_id: SEC_B } } as any)).rejects.toMatchObject({ status: 422, response: { fields: [{ field: 'enrollment.section_id' }] } });
  });
});

describe('enroll', () => {
  const dto = { session_id: SESSION, class_id: CLASS_A, section_id: SEC_A };
  it('creates one enrollment, then 409 for the same session', async () => {
    const prisma = mockPrisma();
    const { svc } = build(prisma);
    await expect(svc.enroll('s1', dto)).resolves.toMatchObject({ student_id: 's1', session_id: SESSION });
    prisma.enrollment.findUnique.mockResolvedValue({ id: 'e1' });
    await expect(svc.enroll('s1', dto)).rejects.toMatchObject({ status: 409 });
  });
  it('rejects a section from another class', async () => {
    await expect(build(mockPrisma()).svc.enroll('s1', { ...dto, section_id: SEC_B })).rejects.toMatchObject({ status: 422 });
  });
  it('unknown student is 404', async () => {
    await expect(build(mockPrisma()).svc.enroll('nope', dto)).rejects.toMatchObject({ status: 404 });
  });
});

describe('teacher scoping', () => {
  const rows = [
    { id: 'in', full_name: 'In', admission_no: '1', is_active: true, enrollments: [{ id: 'e', student_id: 'in', session_id: SESSION, class_id: CLASS_A, section_id: SEC_A }], guardians: [] },
    { id: 'out', full_name: 'Out', admission_no: '2', is_active: true, enrollments: [{ id: 'e2', student_id: 'out', session_id: SESSION, class_id: CLASS_B, section_id: SEC_B }], guardians: [] },
  ];
  // Evaluates the enrollment OR filter the service builds, so a wrong filter shows up as wrong rows.
  const evalWhere = (where: any) => rows.filter((r) => !where.enrollments || where.enrollments.some.OR?.some((p: any) => r.enrollments.some((e) => e.class_id === p.class_id && e.section_id === p.section_id)));
  const setup = (assigned: any[]) => {
    const prisma = mockPrisma();
    prisma.teacherAssignment.findMany.mockResolvedValue(assigned);
    prisma.student.findMany.mockImplementation(async ({ where }: any) => evalWhere(where));
    prisma.student.count.mockImplementation(async ({ where }: any) => evalWhere(where).length);
    return prisma;
  };
  it('sees only students of assigned sections, current session only', async () => {
    const prisma = setup([{ class_id: CLASS_A, section_id: SEC_A, subject_id: null }]);
    const res = await build(prisma).svc.list(teacher, { page: 1, page_size: 50 } as any);
    expect(res.data.map((s: any) => s.id)).toEqual(['in']);
    expect(res.meta.total).toBe(1);
    expect(prisma.student.findMany.mock.calls[0][0].where.enrollments.some.session).toEqual({ is_current: true });
  });
  it('a teacher with no assignments sees nothing and no query runs', async () => {
    const prisma = setup([]);
    const res = await build(prisma).svc.list(teacher, { page: 1, page_size: 50 } as any);
    expect(res).toEqual({ data: [], meta: { page: 1, page_size: 50, total: 0 } });
    expect(prisma.student.findMany).not.toHaveBeenCalled();
  });
  it('asking for an unassigned section yields no students', async () => {
    const prisma = setup([{ class_id: CLASS_A, section_id: SEC_A, subject_id: null }]);
    prisma.student.findMany.mockImplementation(async ({ where }: any) => {
      const e = where.enrollments.some;
      return evalWhere(where).filter((r) => r.enrollments.some((x) => x.section_id === e.section_id));
    });
    const res = await build(prisma).svc.list(teacher, { page: 1, page_size: 50, class: CLASS_B, section: SEC_B } as any);
    expect(res.data).toEqual([]);
  });
  it('cannot open a student or guardians of an unassigned section (403)', async () => {
    const prisma = setup([]);
    prisma.student.findUnique.mockResolvedValue({ id: 'out' });
    prisma.enrollment.findFirst.mockResolvedValue({ class_id: CLASS_B, section_id: SEC_B, session_id: SESSION });
    const { svc } = build(prisma);
    await expect(svc.get(teacher, 'out')).rejects.toMatchObject({ status: 403 });
    await expect(svc.listGuardians(teacher, 'out')).rejects.toMatchObject({ status: 403 });
  });
  it('admin list is unrestricted', async () => {
    const prisma = setup([]);
    const res = await build(prisma).svc.list(admin, { page: 1, page_size: 50 } as any);
    expect(res.data).toHaveLength(2);
  });
  it('write routes are admin-only', () => {
    const roles = (name: string) => Reflect.getMetadata('roles', (StudentsController.prototype as any)[name]);
    for (const m of ['create', 'update', 'photo', 'enroll', 'createGuardian', 'updateGuardian', 'importCsv']) expect(roles(m)).toEqual(['admin']);
  });
});

describe('guardians: exactly one primary', () => {
  it('first is primary; a new primary demotes the old one; patching the primary off is rejected', async () => {
    const prisma = mockPrisma();
    const { svc } = build(prisma);
    const g1 = await svc.createGuardian('s1', { name: 'A', whatsapp_e164: '03001234567' });
    expect(g1.is_primary).toBe(true);
    const g2 = await svc.createGuardian('s1', { name: 'B', whatsapp_e164: '03111234567' });
    expect(g2.is_primary).toBe(false);
    const g3 = await svc.createGuardian('s1', { name: 'C', whatsapp_e164: '03211234567', is_primary: true });
    expect(g3.is_primary).toBe(true);
    expect(prisma.guardians.filter((g: any) => g.is_primary).map((g: any) => g.id)).toEqual(['g3']);
    await expect(svc.updateGuardian('s1', 'g3', { is_primary: false })).rejects.toMatchObject({ status: 422, response: { fields: [{ field: 'is_primary' }] } });
    await svc.updateGuardian('s1', 'g1', { is_primary: true });
    expect(prisma.guardians.filter((g: any) => g.is_primary).map((g: any) => g.id)).toEqual(['g1']);
  });
  it('rejects an invalid number on create and patch; 404 for another student\'s guardian', async () => {
    const prisma = mockPrisma();
    const { svc } = build(prisma);
    await expect(svc.createGuardian('s1', { name: 'A', whatsapp_e164: 'nope' })).rejects.toMatchObject({ status: 422 });
    const g = await svc.createGuardian('s1', { name: 'A', whatsapp_e164: '03001234567' });
    await expect(svc.updateGuardian('s1', g.id, { whatsapp_e164: '999' })).rejects.toMatchObject({ status: 422 });
    await expect(svc.updateGuardian('other', g.id, { name: 'Z' })).rejects.toMatchObject({ status: 404 });
    await expect(svc.updateGuardian('s1', g.id, { whatsapp_e164: '0300 7654321' })).resolves.toMatchObject({ whatsapp_e164: '+923007654321' });
  });
});

describe('photo upload', () => {
  const file = (buffer: Buffer, mimetype = 'image/jpeg') => ({ buffer, size: buffer.length, mimetype, originalname: '../../evil.php' });
  it('rejects wrong type (text, pdf, spoofed mimetype)', async () => {
    const { svc, st } = build(mockPrisma());
    await expect(svc.uploadPhoto('s1', file(Buffer.from('hello world, not an image'), 'text/plain'))).rejects.toMatchObject({ status: 422 });
    await expect(svc.uploadPhoto('s1', file(Buffer.from('<?php echo 1; ?> padding padding'), 'image/jpeg'))).rejects.toMatchObject({ status: 422 });
    await expect(svc.uploadPhoto('s1', file(Buffer.from('%PDF-1.4 ....'), 'application/pdf'))).rejects.toMatchObject({ status: 422 });
    expect(st.save).not.toHaveBeenCalled();
  });
  it('rejects oversize (> 2 MB) and missing file', async () => {
    const { svc, st } = build(mockPrisma());
    await expect(svc.uploadPhoto('s1', file(jpeg(2 * 1024 * 1024 + 1)))).rejects.toMatchObject({ status: 422, response: { fields: [{ field: 'file' }] } });
    await expect(svc.uploadPhoto('s1', undefined)).rejects.toMatchObject({ status: 422 });
    expect(st.save).not.toHaveBeenCalled();
  });
  it('accepts a jpeg at exactly 2 MB, never passes the client file name to storage', async () => {
    const prisma = mockPrisma();
    const { svc, st } = build(prisma);
    await svc.uploadPhoto('s1', file(jpeg(2 * 1024 * 1024)));
    expect(st.save).toHaveBeenCalledWith(expect.objectContaining({ extension: 'jpg', folder: 'students' }));
    expect(JSON.stringify(st.save.mock.calls[0][0].extension)).not.toContain('evil');
    expect(prisma.student.update).toHaveBeenCalledWith({ where: { id: 's1' }, data: { photo_url: 'http://x/uploads/students/abc.jpg' } });
  });
  it('local storage generates random names and ignores everything but a safe extension', async () => {
    const { LocalDiskStorageService } = await import('./storage.service');
    const os = await import('os'); const fs = await import('fs'); const path = await import('path');
    process.env.UPLOAD_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'up-'));
    const s = new LocalDiskStorageService();
    const a = await s.save({ buffer: jpeg(), extension: 'jpg', folder: 'students' });
    const b = await s.save({ buffer: jpeg(), extension: 'jpg', folder: 'students' });
    expect(a.url).toMatch(/\/uploads\/students\/[a-f0-9]{32}\.jpg$/);
    expect(a.url).not.toBe(b.url);
    await expect(s.save({ buffer: jpeg(), extension: '../x', folder: 'students' })).rejects.toThrow();
    await s.remove(a.url);
    expect(fs.readdirSync(path.join(process.env.UPLOAD_DIR!, 'students'))).toHaveLength(1);
    delete process.env.UPLOAD_DIR;
  });
});

describe('CSV import', () => {
  const csv = (s: string) => ({ buffer: Buffer.from(s), size: s.length });
  it('parses quotes and CRLF', () => {
    expect(parseCsv('a,b\r\n"x, y","he said ""hi"""\r\n')).toEqual([['a', 'b'], ['x, y', 'he said "hi"']]);
  });
  it('reports row errors, still imports good rows, one transaction per row', async () => {
    const prisma = mockPrisma();
    prisma.student.findMany.mockResolvedValue([{ admission_no: 'EXIST' }]);
    const { svc } = build(prisma);
    const res = await svc.importCsv(csv([
      'admission_no,full_name,dob,gender,class,section,guardian_name,guardian_whatsapp',
      'A1,Ali,2015-03-04,male,Five,A,Papa,03001234567',   // ok (row 2)
      'A2,Sara,2015-02-30,female,,,,',                      // bad date (row 3)
      'A3,Omar,,,,,Mama,12345',                             // bad phone (row 4)
      'EXIST,Dup,,,,,,',                                    // already exists (row 5)
      'A1,Again,,,,,,',                                     // dup in file (row 6)
      'A4,Zed,,other,Nine,A,,',                             // unknown class (row 7)
      'A5,Noor,,,,,,',                                      // ok (row 8)
    ].join('\n')), false);
    expect(res.created).toBe(2);
    expect(res.rejected).toBe(5);
    expect(res.errors.map((e) => e.row)).toEqual([3, 4, 5, 6, 7]);
    expect(res.errors[1].message).toMatch(/guardian_whatsapp/);
    expect(prisma.$transaction).toHaveBeenCalledTimes(2);
    expect(prisma.student.create).toHaveBeenCalledTimes(2);
    const first = prisma.student.create.mock.calls[0][0].data;
    expect(first.guardians.create[0]).toMatchObject({ whatsapp_e164: '+923001234567', is_primary: true });
    expect(first.enrollments.create).toMatchObject({ session_id: SESSION, class_id: CLASS_A, section_id: SEC_A });
  });
  it('a row that fails at the DB does not stop later rows', async () => {
    const prisma = mockPrisma();
    prisma.student.findMany.mockResolvedValue([]);
    prisma.student.create.mockRejectedValueOnce(p2002());
    const res = await build(prisma).svc.importCsv(csv('admission_no,full_name\nA1,One\nA2,Two'), false);
    expect(res).toMatchObject({ created: 1, rejected: 1, errors: [{ row: 2 }] });
  });
  it('dry run writes nothing; missing columns and empty file are 422', async () => {
    const prisma = mockPrisma();
    prisma.student.findMany.mockResolvedValue([]);
    const { svc } = build(prisma);
    await expect(svc.importCsv(csv('admission_no,full_name\nA1,One'), true)).resolves.toMatchObject({ created: 1, rejected: 0 });
    expect(prisma.student.create).not.toHaveBeenCalled();
    await expect(svc.importCsv(csv('name\nx'), false)).rejects.toMatchObject({ status: 422 });
    await expect(svc.importCsv(undefined, false)).rejects.toMatchObject({ status: 422 });
  });
});

describe('audit never holds a full guardian number', () => {
  it('audit payload is masked while the HTTP body keeps the full number', async () => {
    const record = jest.fn(async () => undefined);
    const interceptor = new AuditInterceptor(new Reflector(), { record } as any);
    const full = { id: 's1', full_name: 'X', guardians: [{ id: 'g1', whatsapp_e164: '+923001234567', is_primary: true }] };
    const handler = StudentsController.prototype.create;
    const ctx: any = { getHandler: () => handler, getClass: () => StudentsController, getType: () => 'http', switchToHttp: () => ({ getRequest: () => ({ user: admin, params: {}, headers: {}, ip: '1.1.1.1' }) }) };
    const out = await lastValueFrom(interceptor.intercept(ctx, { handle: () => of(auditSafe(full)) }));
    // AuditService.record() persists stripSecrets(after); that is what must be free of the number.
    const persisted = JSON.stringify(stripSecrets((record.mock.calls[0] as any)[0]));
    expect(persisted).not.toContain('3001234567');
    expect((record.mock.calls[0] as any)[0].after.guardians[0].whatsapp_e164).toBe('+********4567');
    expect(JSON.parse(JSON.stringify(out))).toEqual(full);
  });
  it('every mutating handler is @Audited', () => {
    for (const m of ['create', 'update', 'photo', 'enroll', 'createGuardian', 'updateGuardian', 'importCsv']) {
      expect(Reflect.getMetadata('audited', (StudentsController.prototype as any)[m])).toBeTruthy();
    }
  });
});
