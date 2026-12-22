import 'reflect-metadata';
import { ExamsService } from './exams.service';
import { ExamsController } from './exams.controller';
import { ROLES_KEY } from '../auth/decorators';
import type { AuthUser } from '../auth/auth.types';

const S = '11111111-1111-4111-8111-111111111111';
const C = '22222222-2222-4222-8222-222222222222';
const SEC = '33333333-3333-4333-8333-333333333333';
const SUB = '44444444-4444-4444-8444-444444444444';
const SUB2 = '44444444-4444-4444-8444-444444444445';
const T = '55555555-5555-4555-8555-555555555555';
const st = (n: number) => `66666666-6666-4666-8666-66666666666${n}`;
const CFG = '77777777-7777-4777-8777-777777777777';

const admin: AuthUser = { id: 'a0000000-0000-4000-8000-000000000000', role: 'admin', name: 'Admin' };
const teacher: AuthUser = { id: 'b0000000-0000-4000-8000-000000000000', role: 'teacher', name: 'T' };

function setup(opts: { assignments?: { subject_id: string | null }[]; marks?: any[]; max?: string; enrolled?: string[] } = {}) {
  const marks: any[] = (opts.marks ?? []).map((m) => ({ ...m }));
  const enrolled = opts.enrolled ?? [st(1), st(2), st(3)];
  const configs: any[] = [{ id: CFG, session_id: S, class_id: C, subject_id: SUB, term_id: T, max_marks: opts.max ?? '50.00', pass_marks: '16.50' }];
  let clock = 1000;
  const mark = {
    findMany: jest.fn(async ({ where }: any) => marks.filter((m) => m.exam_subject_config_id === where.exam_subject_config_id && (!where.student_id?.in || where.student_id.in.includes(m.student_id))).map((m) => ({ ...m, student: { admission_no: 'AD' + m.student_id.slice(-1), full_name: 'Stu' + m.student_id.slice(-1) } }))),
    findUnique: jest.fn(async ({ where }: any) => marks.find((m) => m.id === where.id) ?? null),
    create: jest.fn(async ({ data }: any) => { const m = { id: 'm' + marks.length, ...data, updated_at: new Date(++clock * 1000) }; marks.push(m); return m; }),
    updateMany: jest.fn(async ({ where, data }: any) => {
      const m = marks.find((x) => x.id === where.id && x.updated_at.getTime() === where.updated_at.getTime());
      if (!m) return { count: 0 };
      Object.assign(m, data, { updated_at: new Date(++clock * 1000) });
      return { count: 1 };
    }),
  };
  const examSubjectConfig = {
    findUnique: jest.fn(async () => configs[0]),
    findMany: jest.fn(async ({ where }: any) => configs.filter((c) => !where.subject_id?.in || where.subject_id.in.includes(c.subject_id))),
    upsert: jest.fn(async () => ({})),
  };
  const tx = { mark, examSubjectConfig };
  const prisma: any = {
    mark, examSubjectConfig,
    term: { findUnique: jest.fn(async () => ({ id: T, session_id: S, number: 1, name: 'Term 1' })) },
    teacherAssignment: { findMany: jest.fn(async () => opts.assignments ?? []) },
    enrollment: { findMany: jest.fn(async ({ where }: any) => enrolled.filter((id) => where.student_id.in.includes(id)).map((student_id) => ({ student_id }))) },
    classSubject: { findMany: jest.fn(async ({ where }: any) => where.subject_id.in.map((subject_id: string) => ({ subject_id }))) },
    $transaction: jest.fn(async (fn: any) => fn(tx)),
  };
  const audit: any = { record: jest.fn(async () => undefined) };
  return { svc: new ExamsService(prisma, audit), prisma, audit, marks, configs };
}

const bulk = (marks: any[]) => ({ class_id: C, section_id: SEC, subject_id: SUB, term_id: T, marks });
const msgs = (e: any) => e.getResponse().fields.map((f: any) => f.message).join('|');

describe('marks bulk validation', () => {
  it('rejects over-max', async () => {
    const { svc, prisma } = setup();
    await expect(svc.bulkUpsert(bulk([{ student_id: st(1), obtained_marks: '50.01' }]), admin)).rejects.toMatchObject({ status: 422 });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
  it('accepts exactly max', async () => {
    const { svc } = setup();
    await expect(svc.bulkUpsert(bulk([{ student_id: st(1), obtained_marks: '50' }]), admin)).resolves.toMatchObject({ saved: 1 });
  });
  it('rejects negative', async () => {
    const { svc } = setup();
    const e: any = await svc.bulkUpsert(bulk([{ student_id: st(1), obtained_marks: '-1' }]), admin).catch((x) => x);
    expect(e.status).toBe(422); expect(msgs(e)).toMatch(/negative/);
  });
  it('rejects absent with a mark (including 0)', async () => {
    const { svc } = setup();
    for (const v of ['10', 0, '0']) {
      await expect(svc.bulkUpsert(bulk([{ student_id: st(1), obtained_marks: v, is_absent: true }]), admin)).rejects.toMatchObject({ status: 422 });
    }
  });
  it('accepts absent with null mark', async () => {
    const { svc, marks } = setup();
    await svc.bulkUpsert(bulk([{ student_id: st(1), obtained_marks: null, is_absent: true }]), admin);
    expect(marks[0]).toMatchObject({ obtained_marks: null, is_absent: true, entered_by: admin.id });
  });
  it('rejects 3 decimal places, and float noise like 0.1+0.2', async () => {
    const { svc } = setup();
    await expect(svc.bulkUpsert(bulk([{ student_id: st(1), obtained_marks: '10.125' }]), admin)).rejects.toMatchObject({ status: 422 });
    await expect(svc.bulkUpsert(bulk([{ student_id: st(1), obtained_marks: 0.1 + 0.2 }]), admin)).rejects.toMatchObject({ status: 422 });
  });
  it('keeps 0.1 / 0.2 / 0.3 style values exact', async () => {
    const { svc, marks } = setup();
    await svc.bulkUpsert(bulk([{ student_id: st(1), obtained_marks: '0.10' }, { student_id: st(2), obtained_marks: 0.3 }, { student_id: st(3), obtained_marks: '49.99' }]), admin);
    expect(marks.map((m) => m.obtained_marks)).toEqual(['0.10', '0.30', '49.99']);
    expect(marks.every((m) => typeof m.obtained_marks === 'string')).toBe(true);
  });
  it('rejects a student not enrolled in the section', async () => {
    const { svc } = setup({ enrolled: [st(1)] });
    const e: any = await svc.bulkUpsert(bulk([{ student_id: st(2), obtained_marks: '5' }]), admin).catch((x) => x);
    expect(e.status).toBe(422); expect(msgs(e)).toMatch(/not an active student enrolled/);
  });
  it('partial failure writes nothing and reports all row errors together', async () => {
    const { svc, prisma, marks } = setup({ enrolled: [st(1), st(2)] });
    const e: any = await svc.bulkUpsert(bulk([
      { student_id: st(1), obtained_marks: '10' },
      { student_id: st(2), obtained_marks: '99' },
      { student_id: st(3), obtained_marks: '5' },
      { student_id: st(1), obtained_marks: '4.555' },
    ]), admin).catch((x) => x);
    expect(e.status).toBe(422);
    expect(e.getResponse().fields.length).toBeGreaterThanOrEqual(3);
    expect(marks).toHaveLength(0);
    expect(prisma.mark.create).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});

describe('teacher scope', () => {
  it('rejects a teacher with no assignment for the section', async () => {
    const { svc } = setup({ assignments: [] });
    await expect(svc.bulkUpsert(bulk([{ student_id: st(1), obtained_marks: '5' }]), teacher)).rejects.toMatchObject({ status: 403 });
  });
  it('rejects an unassigned subject when the teacher has subject-level assignments', async () => {
    const { svc } = setup({ assignments: [{ subject_id: SUB2 }] });
    await expect(svc.bulkUpsert(bulk([{ student_id: st(1), obtained_marks: '5' }]), teacher)).rejects.toMatchObject({ status: 403 });
  });
  it('subject-level assignment for the subject passes', async () => {
    const { svc } = setup({ assignments: [{ subject_id: SUB }, { subject_id: SUB2 }] });
    await expect(svc.bulkUpsert(bulk([{ student_id: st(1), obtained_marks: '5' }]), teacher)).resolves.toMatchObject({ saved: 1 });
  });
  it('section-level assignment covers any subject when no subject-level exists', async () => {
    const { svc } = setup({ assignments: [{ subject_id: null }] });
    await expect(svc.bulkUpsert(bulk([{ student_id: st(1), obtained_marks: '5' }]), teacher)).resolves.toMatchObject({ saved: 1 });
  });
  it('section-level assignment is overridden by subject-level ones for other subjects', async () => {
    const { svc } = setup({ assignments: [{ subject_id: null }, { subject_id: SUB2 }] });
    await expect(svc.bulkUpsert(bulk([{ student_id: st(1), obtained_marks: '5' }]), teacher)).rejects.toMatchObject({ status: 403 });
  });
  it('GET grid is scoped too', async () => {
    const { svc } = setup({ assignments: [] });
    await expect(svc.getMarks({ class: C, section: SEC, subject: SUB, term: T }, teacher)).rejects.toMatchObject({ status: 403 });
  });
});

describe('optimistic concurrency and audit', () => {
  const existing = () => [{ id: 'm0', student_id: st(1), exam_subject_config_id: CFG, obtained_marks: '10.00', is_absent: false, entered_by: null, updated_at: new Date('2026-01-01T10:00:00.000Z') }];
  it('stale updated_at returns 409 listing stale rows and writes nothing', async () => {
    const { svc, marks, prisma } = setup({ marks: existing() });
    const e: any = await svc.bulkUpsert(bulk([
      { student_id: st(2), obtained_marks: '7' },
      { student_id: st(1), obtained_marks: '11', update_at: '2026-01-01T09:00:00.000Z' },
    ]), admin).catch((x) => x);
    expect(e.status).toBe(409);
    expect(e.getResponse().fields).toEqual([expect.objectContaining({ field: 'marks[1].updated_at', code: 'STALE' })]);
    expect(marks).toHaveLength(1); expect(marks[0].obtained_marks).toBe('10.00');
    expect(prisma.mark.create).not.toHaveBeenCalled();
  });
  it('fresh updated_at updates, sets entered_by, and audits old/new with counts', async () => {
    const { svc, marks, audit } = setup({ marks: existing() });
    const res = await svc.bulkUpsert(bulk([
      { student_id: st(1), obtained_marks: '12.5', updated_at: '2026-01-01T10:00:00.000Z' },
      { student_id: st(2), obtained_marks: '3' },
    ]), teacher.role === 'teacher' ? admin : admin, { ip: '1.2.3.4' });
    expect(res.saved).toBe(2);
    expect(marks[0]).toMatchObject({ obtained_marks: '12.50', entered_by: admin.id });
    const rec = audit.record.mock.calls[0][0];
    expect(rec.action).toBe('marks.bulk_upsert');
    expect(rec.after.counts).toEqual({ submitted: 2, saved: 2, unchanged: 0 });
    expect(rec.after.student_ids).toEqual([st(1), st(2)]);
    expect(rec.after.changes[0]).toMatchObject({ old: { obtained_marks: '10.00' }, new: { obtained_marks: '12.50' } });
  });
  it('unchanged rows are not rewritten', async () => {
    const { svc, prisma } = setup({ marks: existing() });
    const res = await svc.bulkUpsert(bulk([{ student_id: st(1), obtained_marks: '10' }]), admin);
    expect(res).toMatchObject({ saved: 0, unchanged: 1 });
    expect(prisma.mark.updateMany).not.toHaveBeenCalled();
  });
});

describe('exam config', () => {
  const q = { session: S, class: C, term: T };
  const body = (max: any, extra: any = {}) => ({ subjects: [{ subject_id: SUB, max_marks: max }], ...extra });
  const marks1 = (v: string, id = st(1)) => ({ id: 'x' + id, student_id: id, exam_subject_config_id: CFG, obtained_marks: v, is_absent: false, updated_at: new Date() });

  it('defaults pass marks to 33% of max', async () => {
    const { svc, prisma } = setup();
    await svc.putConfig(q, body('100', {}) as any);
    expect(prisma.examSubjectConfig.upsert.mock.calls[0][0].update).toMatchObject({ max_marks: '100.00', pass_marks: '33.00' });
    await svc.putConfig(q, body('75.5') as any);
    expect(prisma.examSubjectConfig.upsert.mock.calls[1][0].update.pass_marks).toBe('24.92'); // 24.915 half-up
  });
  it('validates max positive and pass within 0..max', async () => {
    const { svc } = setup();
    await expect(svc.putConfig(q, body('0') as any)).rejects.toMatchObject({ status: 422 });
    await expect(svc.putConfig(q, body('-5') as any)).rejects.toMatchObject({ status: 422 });
    await expect(svc.putConfig(q, { subjects: [{ subject_id: SUB, max_marks: '50', pass_marks: '50.01' }] } as any)).rejects.toMatchObject({ status: 422 });
    await expect(svc.putConfig(q, { subjects: [{ subject_id: SUB, max_marks: '50', pass_marks: '-1' }] } as any)).rejects.toMatchObject({ status: 422 });
  });
  it('lowering max below an existing mark is 409 listing students, even with confirm', async () => {
    const { svc, prisma } = setup({ marks: [marks1('45.00'), marks1('20.00', st(2)), marks1('48.50', st(3))] });
    const e: any = await svc.putConfig(q, body('40', { confirm: true }) as any).catch((x) => x);
    expect(e.status).toBe(409);
    const f = e.getResponse().fields;
    expect(f.map((x: any) => x.field)).toEqual([`affected_students[${st(1)}]`, `affected_students[${st(3)}]`]);
    expect(prisma.examSubjectConfig.upsert).not.toHaveBeenCalled();
  });
  it('changing max with existing marks needs confirm; with confirm it applies', async () => {
    const { svc, prisma } = setup({ marks: [marks1('20.00')] });
    await expect(svc.putConfig(q, body('60') as any)).rejects.toMatchObject({ status: 409 });
    await expect(svc.putConfig(q, body('30') as any)).rejects.toMatchObject({ status: 409 });
    expect(prisma.examSubjectConfig.upsert).not.toHaveBeenCalled();
    await svc.putConfig(q, body('60', { confirm: true }) as any);
    await svc.putConfig(q, body('30', { confirm_marks_exist: true }) as any);
    expect(prisma.examSubjectConfig.upsert).toHaveBeenCalledTimes(2);
  });
  it('no confirm needed when no marks exist or max is unchanged', async () => {
    const a = setup();
    await a.svc.putConfig(q, body('60') as any);
    const b = setup({ marks: [marks1('20.00')] });
    await b.svc.putConfig(q, body('50') as any);
    expect(a.prisma.examSubjectConfig.upsert).toHaveBeenCalled();
    expect(b.prisma.examSubjectConfig.upsert).toHaveBeenCalled();
  });
});

describe('controller metadata', () => {
  it('PUT /exams/config is admin only; others are admin+teacher', () => {
    const proto = ExamsController.prototype as any;
    expect(Reflect.getMetadata(ROLES_KEY, proto.putConfig)).toEqual(['admin']);
    expect(Reflect.getMetadata(ROLES_KEY, ExamsController)).toEqual(['admin', 'teacher']);
  });
});
