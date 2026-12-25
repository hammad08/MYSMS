import { randomUUID } from 'crypto';
import { createTestDb } from '../../test/db/harness';
import { seedSchool, SeededSchool } from '../common/testing/fixtures';
import { createApiTestApp, TestApp } from '../common/testing/test-app';
import { mkApi } from '../exams/testing/api-helpers';
import { ExamFixture, seedExam } from '../exams/testing/fixtures';
import { RequestContext } from '../tenancy/request-context';
import { SystemTx } from '../tenancy/system-tx';
import { ResultsService } from './results.service';

let t: TestApp; let A: SeededSchool; let B: SeededSchool; let FA: ExamFixture; let FB: ExamFixture;
const out: string[] = []; const spies: jest.SpyInstance[] = [];
let call: ReturnType<typeof mkApi>;

const cell = (i: number, cs: string, obtained: string | null, is_absent = false) => ({ enrollment_id: FA.students[i].enrollmentId, class_subject_id: cs, obtained, is_absent });
const save = async (term: number, entries: object[]) => { const r = await call.put('admin', '/exams/marks', { section_id: A.sectionA, term_no: term, entries }); expect(r.body.rejected).toEqual([]); };
const both = (term: number, i: number, m: string | null, e: string | null, absM = false) => save(term, [cell(i, FA.csMaths, m, absM), ...(e === null ? [] : [cell(i, FA.csEnglish, e)])]);
const section = (term: number, who: 'admin' | 'teacher' = 'admin') => call.get(who, `/results/section/${A.sectionA}?term=${term}`);
const byName = (r: any, n: number) => r.body.students.find((s: any) => s.student.name === `Student ${n}`);

beforeAll(async () => {
  for (const [obj, fn] of [[process.stdout, 'write'], [process.stderr, 'write'], [console, 'log'], [console, 'error'], [console, 'warn']] as const) {
    spies.push(jest.spyOn(obj as any, fn as any).mockImplementation(((...a: unknown[]) => { out.push(a.map(String).join(' ')); return true; }) as any));
  }
  const db = await createTestDb();
  t = await createApiTestApp(54702, { db, env: { THROTTLE_DEFAULT_LIMIT: '100000' } });
  A = await seedSchool(t.db, 'Alpha'); B = await seedSchool(t.db, 'Beta');
  FA = await seedExam(t.db, A, 6, { maxAll: '100' }); FB = await seedExam(t.db, B, 2, { maxAll: '100' });
  call = mkApi(t, () => ({ school: A, englishTeacherUserId: FA.englishTeacherUserId }));
  // Term 1: s1 90/80, s2 85/85 (tie with s1), s3 70/60, s4 100/20 (fails English), s5 ABS/90, s6 Maths only
  await both(1, 0, '90', '80'); await both(1, 1, '85', '85'); await both(1, 2, '70', '60'); await both(1, 3, '100', '20'); await both(1, 4, null, '90', true); await both(1, 5, '75', null);
});
afterAll(async () => { spies.forEach((s) => s.mockRestore()); await t.close(); });

describe('Term 1 results', () => {
  it('gives the grading scheme with the section, so that a teacher\'s phone can work results out offline', async () => {
    const r = await section(1, 'teacher');
    expect(r.body.grading).toMatchObject({ pass_mark: 33 });
    expect(r.body.grading.bands[0]).toEqual({ grade: 'A+', min_pct: '80.00', max_pct: '100.00', is_fail: false });
  });

  it('computes totals, percentage, outcome, grade only for a pass, ABS and per-subject pass', async () => {
    const r = await section(1);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ section_id: A.sectionA, term_no: 1, complete: false, publication: { status: 'draft', version: 1 } });
    expect(r.body.students.map((s: any) => s.student.name)).toEqual(['Student 1', 'Student 2', 'Student 3', 'Student 4', 'Student 5', 'Student 6']);
    expect(byName(r, 1)).toMatchObject({ total_obtained: '170.00', total_max: '200.00', percentage: '85.00', outcome: 'PASS', overall_grade: 'A+', cumulative: null, cumulative_percentage: null, complete: true, session_name: '2026' });
    expect(byName(r, 1).subjects).toEqual([
      { subject: 'Maths', max: '100.00', obtained: '90.00', is_absent: false, percentage: '90.00', grade: 'A+', passed: true, display: '90.00' },
      { subject: 'English', max: '100.00', obtained: '80.00', is_absent: false, percentage: '80.00', grade: 'A+', passed: true, display: '80.00' }]);
    expect(byName(r, 4)).toMatchObject({ percentage: '60.00', outcome: 'FAIL', overall_grade: null });
    expect(byName(r, 4).subjects[1]).toMatchObject({ percentage: '20.00', grade: 'F', passed: false });
    const s5 = byName(r, 5);
    expect(s5).toMatchObject({ total_obtained: '90.00', percentage: '45.00', outcome: 'FAIL', overall_grade: null });
    expect(s5.subjects[0]).toMatchObject({ is_absent: true, obtained: '0.00', display: 'ABS', passed: false, grade: 'F' });
  });

  it('an incomplete student has no outcome, percentage or rank and is flagged', async () => {
    const s6 = byName(await section(1), 6);
    expect(s6).toMatchObject({ complete: false, percentage: null, outcome: null, overall_grade: null, rank: null, missing_subjects: ['English'] });
    expect(s6.subjects[1]).toMatchObject({ obtained: null, passed: null, display: null });
  });

  it('ranks complete students by percentage; equal scores share a rank and the next rank is skipped', async () => {
    const r = await section(1);
    expect(r.body.students.map((s: any) => s.rank)).toEqual([1, 1, 3, 4, 5, null]);
  });

  it('individual result matches the class sheet; teachers only for their sections; other schools get 404', async () => {
    const id = FA.students[0].studentId;
    const one = await call.get('teacher', `/results/student/${id}?term=1`);
    expect(one.status).toBe(200);
    expect(one.body).toEqual(byName(await section(1), 1));
    expect(one.body.student).toMatchObject({ admission_no: 'Alpha-1', class_name: expect.any(String), section_name: 'A', whatsapp_opt_in: true, whatsapp_number_masked: expect.stringMatching(/^\*+\d{4}$/) });
    expect(JSON.stringify(one.body)).not.toContain('+92300');
    // a student of section B is not visible to the section A teacher
    const sid = randomUUID(); const enr = randomUUID(); const yr = FA.yearId;
    await t.db.db.query(`INSERT INTO students(id, school_id, admission_no, name, gender, date_of_birth, father_name) VALUES ($1,$2,'Alpha-B1','Student B','M','2015-01-01','Dad')`, [sid, A.schoolId]);
    await t.db.db.query(`INSERT INTO enrollments(id, school_id, student_id, academic_year_id, section_id) VALUES ($1,$2,$3,$4,$5)`, [enr, A.schoolId, sid, yr, A.sectionB]);
    expect((await call.get('teacher', `/results/student/${sid}?term=1`)).status).toBe(403);
    expect((await call.get('admin', `/results/student/${sid}?term=1`)).status).toBe(200);
    expect((await call.get('teacher', `/results/section/${A.sectionB}?term=1`)).status).toBe(403);
    expect((await call.get('admin', `/results/student/${FB.students[0].studentId}?term=1`)).status).toBe(404);
    expect((await call.as(B, 'admin', 'get', `/results/section/${A.sectionA}?term=1`)).status).toBe(404);
    expect((await call.get('admin', `/results/student/${id}?term=4`)).status).toBe(422);
    expect((await call.get('admin', `/results/student/${id}`)).status).toBe(422);
    expect((await call.get('admin', `/results/student/not-a-uuid?term=1`)).status).toBe(422);
  });

  it('the grading scheme in force decides pass and grades (pass 40 turns a 35% subject into a fail)', async () => {
    await both(1, 2, '35', '60');
    expect(byName(await section(1), 3)).toMatchObject({ outcome: 'PASS' });
    await call.post('admin', '/grading/apply-preset', { pass_mark: 40 });
    const r = byName(await section(1), 3);
    expect(r).toMatchObject({ outcome: 'FAIL', overall_grade: null });
    expect(r.subjects[0]).toMatchObject({ percentage: '35.00', grade: 'F', passed: false });
    await call.post('admin', '/grading/apply-preset', { pass_mark: 33 });
    await both(1, 2, '70', '60');
  });
});

describe('Term 3 cumulative columns', () => {
  beforeAll(async () => {
    // Term 2: s1 60/70, s2..s4 50/50, s5 50/50, s6 50/50. Term 3: s1 80/90, s2..s4 50/50, s5 40/40, s6 60/60
    for (const [i, m, e] of [[0, '60', '70'], [1, '50', '50'], [2, '50', '50'], [3, '50', '50'], [4, '50', '50'], [5, '50', '50']] as const) await both(2, i, m, e);
    for (const [i, m, e] of [[0, '80', '90'], [1, '50', '50'], [2, '50', '50'], [3, '50', '50'], [4, '40', '40'], [5, '60', '60']] as const) await both(3, i, m, e);
  });

  it('adds per-subject (O1+O2+O3)/(T1+T2+T3) with percentage, grade and its own pass', async () => {
    const r = await section(3);
    const s1 = byName(r, 1);
    expect(s1).toMatchObject({ total_obtained: '170.00', percentage: '85.00', outcome: 'PASS', overall_grade: 'A+', cumulative_percentage: '78.33', cumulative_grade: 'A', cumulative_outcome: 'PASS', complete: true });
    expect(s1.cumulative).toEqual([
      { subject: 'Maths', max_total: '300.00', obtained_total: '230.00', percentage: '76.67', grade: 'A', passed: true, term_max: ['100.00', '100.00', '100.00'], term_obtained: ['90.00', '60.00', '80.00'], term_absent: [false, false, false] },
      { subject: 'English', max_total: '300.00', obtained_total: '240.00', percentage: '80.00', grade: 'A+', passed: true, term_max: ['100.00', '100.00', '100.00'], term_obtained: ['80.00', '70.00', '90.00'], term_absent: [false, false, false] }]);
    // Terms 1 and 2 have no cumulative columns
    expect(byName(await section(2), 1)).toMatchObject({ cumulative: null, cumulative_outcome: null });
  });

  it('a subject passes on its own cumulative percentage: the term can pass while the cumulative fails (ABS counts 0)', async () => {
    const s5 = byName(await section(3), 5);
    expect(s5).toMatchObject({ percentage: '40.00', outcome: 'PASS', overall_grade: 'D', cumulative_outcome: 'FAIL', cumulative_percentage: '45.00', cumulative_grade: null });
    expect(s5.cumulative[0]).toMatchObject({ subject: 'Maths', obtained_total: '90.00', percentage: '30.00', grade: 'F', passed: false, term_obtained: ['0.00', '50.00', '40.00'], term_absent: [true, false, false] });
    expect(s5.cumulative[1]).toMatchObject({ percentage: '60.00', grade: 'B', passed: true });
    const s4 = byName(await section(3), 4);
    expect(s4).toMatchObject({ cumulative_outcome: 'PASS' });
    expect(s4.cumulative.map((c: any) => [c.percentage, c.grade])).toEqual([['66.67', 'B'], ['40.00', 'D']]);
  });

  it('a missing earlier-term mark makes the Term 3 result incomplete even though Term 3 itself is complete', async () => {
    const r = await section(3);
    const s6 = byName(r, 6);
    expect(s6).toMatchObject({ percentage: '60.00', outcome: 'PASS', complete: false, cumulative_percentage: null, cumulative_outcome: null, missing_subjects: ['English'] });
    expect(s6.cumulative[1]).toMatchObject({ subject: 'English', percentage: null, passed: null, term_obtained: [null, '50.00', '60.00'] });
    expect(r.body.complete).toBe(true); // Term 3 marks themselves are all in
  });

  it('ranks Term 3 by its own percentage, ties share a rank', async () => {
    const r = await section(3);
    expect(r.body.students.map((s: any) => [s.student.name, s.rank])).toEqual([['Student 1', 1], ['Student 2', 3], ['Student 3', 3], ['Student 4', 3], ['Student 5', 6], ['Student 6', 2]]);
  });
});

describe('getFinalResult: nothing incomplete can be sent or printed', () => {
  let results: ResultsService; let sys: { run: <T>(fn: (db: any) => Promise<T>) => Promise<T> };
  beforeAll(() => {
    results = t.app.get(ResultsService, { strict: false });
    const rc = t.app.get(RequestContext, { strict: false }); const stx = t.app.get(SystemTx, { strict: false });
    sys = { run: (fn) => rc.run('job', () => stx.run(fn)) };
  });
  const final = (i: number, term: 1 | 2 | 3) => sys.run((db) => results.getFinalResult(db, FA.students[i].studentId, term, { schoolId: A.schoolId }));

  it('throws incomplete_results (422) for a student with a missing subject, in Term 1 and in Term 3 (missing cumulative input)', async () => {
    await expect(final(5, 1)).rejects.toMatchObject({ code: 'incomplete_results', status: 422 });
    await expect(final(5, 3)).rejects.toMatchObject({ code: 'incomplete_results' });
    await expect(final(5, 1)).rejects.toThrow(/Student 6.*English/);
  });

  it('a student with no marks at all is incomplete too, never a blank pass', async () => {
    const sid = randomUUID(); const enr = randomUUID();
    await t.db.db.query(`INSERT INTO students(id, school_id, admission_no, name, gender, date_of_birth, father_name) VALUES ($1,$2,'Alpha-new','New Kid','F','2015-01-01','Dad')`, [sid, A.schoolId]);
    await t.db.db.query(`INSERT INTO enrollments(id, school_id, student_id, academic_year_id, section_id, roll_no) VALUES ($1,$2,$3,$4,$5,9)`, [enr, A.schoolId, sid, FA.yearId, A.sectionA]);
    await expect(sys.run((db) => results.getFinalResult(db, sid, 2, { schoolId: A.schoolId }))).rejects.toMatchObject({ code: 'incomplete_results' });
    expect((await section(2)).body.complete).toBe(false);
    await t.db.db.query(`UPDATE enrollments SET deleted_at = now() WHERE id=$1`, [enr]);
  });

  it('returns a complete result with the scheme used, once everything is in; Term 3 includes the cumulative columns', async () => {
    const r1 = await final(0, 1);
    expect(r1).toMatchObject({ complete: true, percentage: '85.00', outcome: 'PASS', overall_grade: 'A+', scheme: { pass_mark: 33 }, class_id: A.classId });
    expect(r1.scheme.bands).toHaveLength(7);
    const r3 = await final(4, 3);
    expect(r3).toMatchObject({ complete: true, cumulative_outcome: 'FAIL', cumulative_percentage: '45.00', cumulative_grade: null });
    expect(r3.cumulative).toHaveLength(2);
  });

  it('after the missing mark is entered the same call succeeds', async () => {
    await both(1, 5, '75', '65');
    expect(await final(5, 1)).toMatchObject({ complete: true, percentage: '70.00', outcome: 'PASS', overall_grade: 'A' });
    await both(2, 5, '50', '50');
    // Term 3 still needs Term 1 English which is now there, so it is final too
    expect(await final(5, 3)).toMatchObject({ complete: true, cumulative_outcome: 'PASS' });
  });

  it('a published term is calculated with the scheme frozen at publish, not the live one', async () => {
    const pub = await call.post('admin', '/exams/publish', { section_id: A.sectionA, term_no: 1 });
    expect(pub.status).toBe(200);
    const r = byName(await section(1), 4);
    expect(r.publication).toMatchObject({ status: 'published', version: 1, scheme_id: pub.body.scheme_id });
    expect((await final(3, 1)).scheme).toMatchObject({ id: pub.body.scheme_id, pass_mark: 33 });
    await call.post('admin', '/exams/unpublish', { section_id: A.sectionA, term_no: 1, reason: 'switch to 40 pass mark' });
    await call.post('admin', '/grading/apply-preset', { pass_mark: 40 });
    expect((await section(1)).body.students[2]).toMatchObject({ publication: { status: 'complete', version: 2 } });
    const re = await call.post('admin', '/exams/publish', { section_id: A.sectionA, term_no: 1 });
    expect(re.body.scheme_id).not.toBe(pub.body.scheme_id);
    const f = await final(0, 1);
    expect(f.scheme.pass_mark).toBe(40); expect(f.publication).toMatchObject({ version: 2, status: 'published' });
    const old = (await t.db.db.query<any>(`SELECT g.pass_mark FROM result_publications p JOIN grading_schemes g ON g.id = p.scheme_id WHERE p.section_id=$1 AND p.term_no=1 AND p.version=1`, [A.sectionA])).rows[0];
    expect(old.pass_mark).toBe(33); // version 1 keeps the scheme it was sent with
  });
});
