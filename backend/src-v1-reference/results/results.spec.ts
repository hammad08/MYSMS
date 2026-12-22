import 'reflect-metadata';
import { ResultsService } from './results.service';
import { ResultsController } from './results.controller';
import { TeacherScopeService } from '../auth/teacher-scope.service';
import { ROLES_KEY } from '../auth/decorators';
import type { AuthUser } from '../auth/auth.types';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const SESSION = id(1), CLASS = id(2), SEC_A = id(3), SEC_B = id(4), TERM = id(5), SUB = id(6), CFG = id(7);
const admin: AuthUser = { id: id(90), role: 'admin', name: 'Admin' };
const teacher: AuthUser = { id: id(91), role: 'teacher', name: 'T' };
const gate: AuthUser = { id: id(92), role: 'gate', name: 'G' };

const scale = { id: id(8), session_id: SESSION, name: 'Default', is_active: true, bands: [
  { grade: 'A', min_percent: '50', max_percent: '100', remark: null, is_fail: false },
  { grade: 'F', min_percent: '0', max_percent: '49.99', remark: null, is_fail: true },
] };

function setup(opts: { assignedSections?: string[]; students?: { n: number; sec: string; active?: boolean; obtained: string | null; absent?: boolean }[] } = {}) {
  const assigned = opts.assignedSections ?? [];
  const students = opts.students ?? [];
  const enrollments = students.map((s) => ({
    student_id: id(100 + s.n), session_id: SESSION, class_id: CLASS, section_id: s.sec, roll_no: String(s.n),
    student: { id: id(100 + s.n), admission_no: 'AD' + s.n, full_name: 'Student ' + s.n, is_active: s.active !== false },
    class: { name: 'Class 5' }, section: { name: s.sec === SEC_A ? 'A' : 'B' },
  }));
  const prisma: any = {
    term: { findUnique: jest.fn(async () => ({ id: TERM, session_id: SESSION, number: 1, name: 'Term 1' })), findMany: jest.fn() },
    gradingScale: { findFirst: jest.fn(async () => scale) },
    enrollment: {
      findFirst: jest.fn(async ({ where }: any) => enrollments.find((e) => e.student_id === where.student_id) ?? null),
      findMany: jest.fn(async ({ where }: any) => enrollments.filter((e) => e.student.is_active && (!where.section_id || (where.section_id.in ? where.section_id.in.includes(e.section_id) : where.section_id === e.section_id)))),
    },
    examSubjectConfig: { findMany: jest.fn(async () => [{ id: CFG, subject_id: SUB, subject: { name: 'Math' }, max_marks: '100.00', pass_marks: '33.00' }]) },
    mark: { findMany: jest.fn(async () => students.filter((s) => s.obtained !== null || s.absent).map((s) => ({ student_id: id(100 + s.n), exam_subject_config_id: CFG, obtained_marks: s.obtained, is_absent: !!s.absent }))) },
    termWeight: { findMany: jest.fn(async () => []) },
    teacherAssignment: {
      findFirst: jest.fn(async ({ where }: any) => (assigned.includes(where.section_id) ? { id: 'x' } : null)),
      findMany: jest.fn(async () => assigned.map((s) => ({ class_id: CLASS, section_id: s, subject_id: null }))),
    },
  };
  const scope = new TeacherScopeService(prisma);
  const grading: any = { activeScale: jest.fn(async () => ({ ...scale, bands: scale.bands.map((b) => ({ ...b, remark: null })) })) };
  return { svc: new ResultsService(prisma, scope, grading), prisma };
}

describe('student result: teacher scope', () => {
  const st = [{ n: 1, sec: SEC_A, obtained: '70' }];
  it('teacher assigned to the student section is allowed', async () => {
    const { svc } = setup({ assignedSections: [SEC_A], students: st });
    const r = await svc.studentResult(id(101), TERM, teacher);
    expect(r).toMatchObject({ total_obtained: '70.00', percentage: '70.00', grade: 'A', is_pass: true, is_complete: true });
  });
  it('teacher assigned to another section gets 403', async () => {
    const { svc } = setup({ assignedSections: [SEC_B], students: st });
    await expect(svc.studentResult(id(101), TERM, teacher)).rejects.toMatchObject({ status: 403 });
  });
  it('teacher with no assignments gets 403', async () => {
    const { svc } = setup({ students: st });
    await expect(svc.studentResult(id(101), TERM, teacher)).rejects.toMatchObject({ status: 403 });
  });
  it('admin is unrestricted', async () => {
    const { svc } = setup({ students: st });
    await expect(svc.studentResult(id(101), TERM, admin)).resolves.toMatchObject({ is_complete: true });
  });
  it('gate role is refused', async () => {
    const { svc } = setup({ students: st });
    await expect(svc.studentResult(id(101), TERM, gate)).rejects.toMatchObject({ status: 403 });
  });
  it('unknown enrolment is 404, bad id is 422', async () => {
    const { svc } = setup({ students: st });
    await expect(svc.studentResult(id(555), TERM, admin)).rejects.toMatchObject({ status: 404 });
    await expect(svc.studentResult('nope', TERM, admin)).rejects.toMatchObject({ status: 422 });
  });
  it('missing mark: incomplete, lists the subject, never 0', async () => {
    const { svc } = setup({ students: [{ n: 1, sec: SEC_A, obtained: null }] });
    const r = await svc.studentResult(id(101), TERM, admin);
    expect(r).toMatchObject({ is_complete: false, percentage: null, grade: null, is_pass: null, missing_subjects: [{ subject_id: SUB, subject_name: 'Math' }] });
  });
  it('routes are restricted to admin and teacher', () => {
    expect(Reflect.getMetadata(ROLES_KEY, ResultsController)).toEqual(['admin', 'teacher']);
  });
});

describe('class result', () => {
  const students = [
    { n: 1, sec: SEC_A, obtained: '80' },
    { n: 2, sec: SEC_A, obtained: '90' },
    { n: 3, sec: SEC_A, obtained: '80' },
    { n: 4, sec: SEC_A, obtained: null },
    { n: 5, sec: SEC_A, obtained: '99', active: false },
    { n: 6, sec: SEC_B, obtained: '60' },
  ];
  it('lists active students only, ranks with shared ties, incomplete unranked and last', async () => {
    const { svc } = setup({ students });
    const r = await svc.classResult({ class: CLASS, section: SEC_A, term: TERM }, admin);
    expect(r.rows.map((x) => [x.student.admission_no, x.rank])).toEqual([['AD2', 1], ['AD1', 2], ['AD3', 2], ['AD4', null]]);
    expect(r.subjects).toEqual([{ id: SUB, name: 'Math' }]);
  });
  it('without a section, admin gets the whole class and rank spans sections', async () => {
    const { svc } = setup({ students });
    const r = await svc.classResult({ class: CLASS, term: TERM }, admin);
    expect(r.rows.map((x) => [x.student.admission_no, x.rank])).toEqual([['AD2', 1], ['AD1', 2], ['AD3', 2], ['AD6', 4], ['AD4', null]]);
  });
  it('teacher must be assigned to the requested section', async () => {
    const { svc } = setup({ students, assignedSections: [SEC_B] });
    await expect(svc.classResult({ class: CLASS, section: SEC_A, term: TERM }, teacher)).rejects.toMatchObject({ status: 403 });
    const ok = await svc.classResult({ class: CLASS, section: SEC_B, term: TERM }, teacher);
    expect(ok.rows.map((x) => x.student.admission_no)).toEqual(['AD6']);
  });
  it('teacher without a section sees only assigned sections of that class', async () => {
    const { svc } = setup({ students, assignedSections: [SEC_B] });
    const r = await svc.classResult({ class: CLASS, term: TERM }, teacher);
    expect(r.rows.map((x) => x.student.admission_no)).toEqual(['AD6']);
  });
  it('teacher with no assignment in the class gets 403', async () => {
    const { svc } = setup({ students });
    await expect(svc.classResult({ class: CLASS, term: TERM }, teacher)).rejects.toMatchObject({ status: 403 });
  });
});

describe('buildSnapshotForStudent', () => {
  it('builds for a complete result and refuses an incomplete one', async () => {
    const ok = setup({ students: [{ n: 1, sec: SEC_A, obtained: '70' }] });
    const s = await ok.svc.buildSnapshotForStudent(id(101), TERM, new Date('2026-12-22T00:00:00Z'));
    expect(s).toMatchObject({ student_id: id(101), term_id: TERM, grading_scale_id: scale.id });
    expect(s.payload).toMatchObject({ percentage: '70.00', generated_at: '2026-12-22T00:00:00.000Z' });
    const bad = setup({ students: [{ n: 1, sec: SEC_A, obtained: null }] });
    await expect(bad.svc.buildSnapshotForStudent(id(101), TERM)).rejects.toThrow(/incomplete/);
  });
});
