import { createTestDb } from '../../test/db/harness';
import { seedSchool, SeededSchool } from '../common/testing/fixtures';
import { createApiTestApp, TestApp } from '../common/testing/test-app';
import { RequestContext } from '../tenancy/request-context';
import { SystemTx } from '../tenancy/system-tx';
import { PublicationService } from './publication.service';
import { mkApi } from './testing/api-helpers';
import { ExamFixture, seedExam } from './testing/fixtures';

let t: TestApp; let A: SeededSchool; let B: SeededSchool; let FA: ExamFixture; let FB: ExamFixture;
const out: string[] = []; const spies: jest.SpyInstance[] = [];
let call: ReturnType<typeof mkApi>;

const cell = (i: number, cs: string, obtained: string | null, is_absent = false) => ({ enrollment_id: FA.students[i].enrollmentId, class_subject_id: cs, obtained, is_absent });
const bulk = (term: number, entries: object[]) => ({ section_id: A.sectionA, term_no: term, entries });
const sheet = (who: 'admin' | 'teacher' | 'english', term: number, extra = '') => call.get(who, `/exams/marks?sectionId=${A.sectionA}&term=${term}${extra}`);
const auditRows = async (action?: string) => (await t.db.db.query<any>(`SELECT * FROM audit_logs WHERE school_id=$1 ${action ? `AND action='${action}'` : ''} ORDER BY created_at`, [A.schoolId])).rows;
const liveMarks = async (term: number) => (await t.db.db.query<any>(`SELECT * FROM marks WHERE school_id=$1 AND term_no=$2 AND deleted_at IS NULL`, [A.schoolId, term])).rows;

async function fillTerm(term: number, values: string[][]) {
  const entries = values.flatMap((v, i) => [cell(i, FA.csMaths, v[0]), cell(i, FA.csEnglish, v[1])]);
  const r = await call.put('admin', '/exams/marks', bulk(term, entries));
  expect(r.body).toMatchObject({ rejected: [], remaining: 0 });
}

beforeAll(async () => {
  for (const [obj, fn] of [[process.stdout, 'write'], [process.stderr, 'write'], [console, 'log'], [console, 'error'], [console, 'warn']] as const) {
    spies.push(jest.spyOn(obj as any, fn as any).mockImplementation(((...a: unknown[]) => { out.push(a.map(String).join(' ')); return true; }) as any));
  }
  const db = await createTestDb();
  t = await createApiTestApp(54701, { db, env: { THROTTLE_DEFAULT_LIMIT: '100000' } });
  A = await seedSchool(t.db, 'Alpha'); B = await seedSchool(t.db, 'Beta');
  FA = await seedExam(t.db, A, 4); FB = await seedExam(t.db, B, 2);
  call = mkApi(t, () => ({ school: A, englishTeacherUserId: FA.englishTeacherUserId }));
});
afterAll(async () => { spies.forEach((s) => s.mockRestore()); await t.close(); });

describe('grading', () => {
  it('seeds the school preset (33) on first read; admin only', async () => {
    const r = await call.get('admin', '/grading');
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ pass_mark: 33, is_active: true, frozen: false });
    expect(r.body.bands.map((b: any) => [b.grade, b.min_pct, b.max_pct, b.is_fail])).toEqual([
      ['A+', '80.00', '100.00', false], ['A', '70.00', '79.99', false], ['B', '60.00', '69.99', false], ['C', '50.00', '59.99', false],
      ['D', '40.00', '49.99', false], ['E', '33.00', '39.99', false], ['F', '0.00', '32.99', true]]);
    expect((await call.get('teacher', '/grading')).status).toBe(403);
    expect((await call.put('teacher', '/grading', {})).status).toBe(403);
    expect((await call.get('teacher', '/grading/presets')).status).toBe(403);
    const p = await call.get('admin', '/grading/presets');
    expect(p.body.data.map((x: any) => x.pass_mark)).toEqual([33, 40, 50]);
  });

  it('seeds from the preset chosen in school settings', async () => {
    await t.db.db.query(`INSERT INTO school_settings(school_id, pass_mark_preset) VALUES ($1, 50) ON CONFLICT (school_id) DO UPDATE SET pass_mark_preset = 50`, [B.schoolId]);
    const r = await call.as(B, 'admin', 'get', '/grading');
    expect(r.body).toMatchObject({ pass_mark: 50 });
    expect(r.body.bands.map((b: any) => b.grade)).toEqual(['A+', 'A', 'B', 'C', 'D', 'F']);
    expect((await call.get('admin', '/grading')).body.pass_mark).toBe(33); // school A untouched
  });

  it('apply-preset changes pass mark and bands and keeps school settings in step', async () => {
    const r = await call.post('admin', '/grading/apply-preset', { pass_mark: 40 });
    expect(r.status).toBe(200); expect(r.body.pass_mark).toBe(40);
    expect(r.body.bands.find((b: any) => b.is_fail)).toMatchObject({ grade: 'F', max_pct: '39.99' });
    await t.db.db.query(`INSERT INTO school_settings(school_id) VALUES ($1) ON CONFLICT DO NOTHING`, [A.schoolId]);
    expect((await call.post('admin', '/grading/apply-preset', { pass_mark: 35 })).status).toBe(422);
    expect((await auditRows('grading.apply_preset'))).toHaveLength(1);
    await call.post('admin', '/grading/apply-preset', { pass_mark: 33 });
  });

  it('PUT validates: 0..100 covered, no gaps or overlaps, fail band ends just below the pass mark', async () => {
    const good = (await call.get('admin', '/grading')).body.bands;
    const withBand = (grade: string, patch: object) => good.map((b: any) => (b.grade === grade ? { ...b, ...patch } : b));
    const gap = await call.put('admin', '/grading', { pass_mark: 33, bands: withBand('F', { max_pct: '30.00' }) });
    expect(gap.status).toBe(422); expect(gap.body.error.details.map((d: any) => d.code)).toContain('gap');
    const overlap = await call.put('admin', '/grading', { pass_mark: 33, bands: withBand('A', { max_pct: '80.00' }) });
    expect(overlap.body.error.details.map((d: any) => d.code)).toContain('overlap');
    const notFail = await call.put('admin', '/grading', { pass_mark: 40, bands: good }); // preset 33 bands under pass mark 40
    expect(notFail.status).toBe(422); expect(notFail.body.error.details.map((d: any) => d.code)).toContain('fail_band');
    expect((await call.put('admin', '/grading', { pass_mark: 33, bands: withBand('F', { is_fail: false }) })).status).toBe(422);
    expect((await call.put('admin', '/grading', { pass_mark: 33, bands: [{ grade: 'A', min_pct: 'x', max_pct: '100', is_fail: false }, { grade: 'F', min_pct: '0', max_pct: '1', is_fail: true }] })).status).toBe(422);
    const ok = await call.put('admin', '/grading', { name: 'Our scale', pass_mark: 33, bands: withBand('A+', { grade: 'Dist' }) });
    expect(ok.status).toBe(200); expect(ok.body.name).toBe('Our scale'); expect(ok.body.bands[0].grade).toBe('Dist');
    await call.post('admin', '/grading/apply-preset', { pass_mark: 33 });
  });

  it('refuses to write over grades that somebody else changed after they were shown', async () => {
    const shown = (await call.get('admin', '/grading')).body;
    const base = { pass_mark: shown.pass_mark, bands: shown.bands };
    expect((await call.post('admin', '/grading/apply-preset', { pass_mark: 40, base })).status).toBe(200);
    const late = await call.put('admin', '/grading', { pass_mark: 33, bands: shown.bands.map((b: any) => (b.grade === 'A+' ? { ...b, grade: 'Top' } : b)), base });
    expect(late.status).toBe(409); expect(late.body.error.details.map((d: any) => d.code)).toContain('changed');
    expect((await call.get('admin', '/grading')).body.pass_mark).toBe(40);
    await call.post('admin', '/grading/apply-preset', { pass_mark: 33 });
  });
});

describe('max marks', () => {
  it('admin sets max marks per subject and term; teachers read only (their own class)', async () => {
    const items = [1, 2, 3].flatMap((term_no) => [{ class_subject_id: FA.csMaths, term_no, max_marks: '100' }, { class_subject_id: FA.csEnglish, term_no, max_marks: '50.5' }]);
    expect((await call.put('teacher', '/exams/max-marks', { items })).status).toBe(403);
    const r = await call.put('admin', '/exams/max-marks', { items });
    expect(r.status).toBe(200); expect(r.body.data).toHaveLength(6);
    expect(r.body.data[0]).toEqual({ class_subject_id: FA.csMaths, subject_name: 'Maths', term_no: 1, max_marks: '100.00' });
    const g = await call.get('teacher', `/exams/max-marks?classId=${A.classId}&term=2`);
    expect(g.body.data).toEqual([{ class_subject_id: FA.csMaths, subject_name: 'Maths', term_no: 2, max_marks: '100.00' }, { class_subject_id: FA.csEnglish, subject_name: 'English', term_no: 2, max_marks: '50.50' }]);
    expect((await call.as(B, 'teacher', 'get', `/exams/max-marks?classId=${A.classId}`)).status).toBe(404); // other school's class
    const again = await call.put('admin', '/exams/max-marks', { items });
    expect(again.status).toBe(200);
    expect((await auditRows('exams.max_marks_update'))).toHaveLength(1); // the repeat changed nothing
  });

  it('refuses to write over a maximum that somebody else changed after it was shown', async () => {
    const put = (base: string | null, max_marks: string) => call.put('admin', '/exams/max-marks', { items: [{ class_subject_id: FA.csMaths, term_no: 3, max_marks, base }] });
    expect((await put('100', '90')).status).toBe(200);
    const late = await put('100.00', '80');
    expect(late.status).toBe(409); expect(late.body.error.details.map((d: any) => d.code)).toEqual(['changed']);
    expect((await put(null, '80')).status).toBe(409); // it was shown as not set
    expect((await put('100', '90.00')).status).toBe(200); // both want the same
    expect((await put('90', '100')).status).toBe(200);
  });

  it('rejects bad values, duplicates and unknown subjects', async () => {
    expect((await call.put('admin', '/exams/max-marks', { items: [{ class_subject_id: FA.csMaths, term_no: 4, max_marks: '10' }] })).status).toBe(422);
    expect((await call.put('admin', '/exams/max-marks', { items: [{ class_subject_id: FA.csMaths, term_no: 1, max_marks: '0' }] })).status).toBe(422);
    expect((await call.put('admin', '/exams/max-marks', { items: [{ class_subject_id: FA.csMaths, term_no: 1, max_marks: '10.123' }] })).status).toBe(422);
    expect((await call.put('admin', '/exams/max-marks', { items: [{ class_subject_id: FB.csMaths, term_no: 1, max_marks: '10' }] })).status).toBe(422); // another school's subject
    expect((await call.put('admin', '/exams/max-marks', { items: [{ class_subject_id: FA.csMaths, term_no: 1, max_marks: '10' }, { class_subject_id: FA.csMaths, term_no: 1, max_marks: '20' }] })).status).toBe(422);
  });
});

describe('marks entry', () => {
  it('bulk PUT saves, and the grid shows entries, remaining and last writer', async () => {
    const r = await call.put('admin', '/exams/marks', bulk(1, [cell(0, FA.csMaths, '80'), cell(0, FA.csEnglish, '40.25'), cell(1, FA.csMaths, '55.5')]));
    expect(r.status).toBe(200); expect(r.body).toEqual({ saved: 3, rejected: [], remaining: 5 });
    const s = await sheet('admin', 1);
    expect(s.body).toMatchObject({ section_id: A.sectionA, term_no: 1, locked: false, remaining: 5, pass_mark: 33 });
    expect(s.body.students.map((x: any) => [x.name, x.roll_no])).toEqual([['Student 1', 1], ['Student 2', 2], ['Student 3', 3], ['Student 4', 4]]);
    expect(s.body.subjects).toEqual([{ class_subject_id: FA.csMaths, name: 'Maths', max_marks: '100.00' }, { class_subject_id: FA.csEnglish, name: 'English', max_marks: '50.50' }]);
    expect(s.body.entries).toHaveLength(3);
    expect(s.body.entries[0]).toMatchObject({ obtained: '80.00', is_absent: false, updated_by_name: 'admin@x.test' });
  });

  it('PATCH autosaves one cell and is idempotent: same value again writes nothing and adds no audit row', async () => {
    const body = { section_id: A.sectionA, term_no: 1, entry: cell(2, FA.csMaths, '71.25') };
    const before = (await auditRows()).length;
    expect((await call.patch('admin', '/exams/marks', body)).body).toMatchObject({ saved: 1, rejected: [] });
    const row1 = (await liveMarks(1)).find((m) => m.enrollment_id === FA.students[2].enrollmentId);
    await new Promise((r) => setTimeout(r, 15));
    expect((await call.patch('admin', '/exams/marks', body)).body).toMatchObject({ saved: 1, rejected: [] });
    const row2 = (await liveMarks(1)).find((m) => m.enrollment_id === FA.students[2].enrollmentId);
    expect(row2.updated_at).toEqual(row1.updated_at);
    expect((await auditRows()).length).toBe(before + 1);
    // a real change updates the same row and audits before and after
    await call.patch('admin', '/exams/marks', { ...body, entry: cell(2, FA.csMaths, '72') });
    const upd = (await auditRows('marks.update')).pop();
    expect(upd.before.obtained).toBe('71.25'); expect(upd.after.obtained).toBe('72.00'); expect(upd.entity_id).toBe(row1.id);
    expect(upd.after).toMatchObject({ section_label: expect.stringMatching(/ A$/), subject_name: expect.any(String), term_no: 1 }); // names for the activity log
    expect((await liveMarks(1)).filter((m) => m.enrollment_id === FA.students[2].enrollmentId)).toHaveLength(1);
  });

  it('validates 0..max, decimals and ABS; bad cells are rejected per cell, the rest are saved', async () => {
    const r = await call.put('admin', '/exams/marks', bulk(1, [
      cell(3, FA.csMaths, '100.01'), cell(3, FA.csEnglish, '50.5'), cell(1, FA.csEnglish, '0'), cell(2, FA.csEnglish, '5', true), cell(2, FA.csEnglish, null, true),
      { enrollment_id: FB.students[0].enrollmentId, class_subject_id: FA.csMaths, obtained: '1', is_absent: false },
      { enrollment_id: FA.students[0].enrollmentId, class_subject_id: FB.csMaths, obtained: '1', is_absent: false },
    ]));
    expect(r.status).toBe(200);
    expect(r.body.rejected.map((x: any) => x.code)).toEqual(['above_max', 'invalid_value', 'not_in_section', 'unknown_subject']);
    expect(r.body.saved).toBe(3);
    const marks = await liveMarks(1);
    const abs = marks.find((m) => m.enrollment_id === FA.students[2].enrollmentId && m.class_subject_id === FA.csEnglish);
    expect(abs).toMatchObject({ is_absent: true }); expect(String(abs.obtained)).toBe('0.00');
    expect(String(marks.find((m) => m.enrollment_id === FA.students[1].enrollmentId && m.class_subject_id === FA.csEnglish).obtained)).toBe('0.00');
    for (const bad of ['-1', 'abc', '1e3', '', '1,5']) expect((await call.patch('admin', '/exams/marks', { section_id: A.sectionA, term_no: 1, entry: cell(0, FA.csMaths, bad) })).status).toBe(422);
    const places = await call.patch('admin', '/exams/marks', { section_id: A.sectionA, term_no: 1, entry: cell(0, FA.csMaths, '12.345') }); // too many decimals: refused cell by cell
    expect(places.body).toMatchObject({ saved: 0, rejected: [{ code: 'invalid_value' }] });
    expect((await call.patch('admin', '/exams/marks', { section_id: A.sectionA, term_no: 1, entry: { ...cell(0, FA.csMaths, '10'), extra: 1 } })).status).toBe(422);
    expect((await call.patch('admin', '/exams/marks', { section_id: A.sectionA, term_no: 4, entry: cell(0, FA.csMaths, '1') })).status).toBe(422);
  });

  it('clearing a cell soft-deletes it, audits it, and the cell can be entered again', async () => {
    const id = (await liveMarks(1)).find((m) => m.enrollment_id === FA.students[1].enrollmentId && m.class_subject_id === FA.csMaths).id;
    const r = await call.patch('admin', '/exams/marks', { section_id: A.sectionA, term_no: 1, entry: cell(1, FA.csMaths, null) });
    expect(r.body.saved).toBe(1);
    const row = (await t.db.db.query<any>(`SELECT deleted_at FROM marks WHERE id=$1`, [id])).rows[0];
    expect(row.deleted_at).not.toBeNull();
    expect((await auditRows('marks.clear')).pop()).toMatchObject({ entity_id: id, before: { obtained: '55.50' } });
    await call.patch('admin', '/exams/marks', { section_id: A.sectionA, term_no: 1, entry: cell(1, FA.csMaths, '56') });
    expect((await liveMarks(1)).filter((m) => m.enrollment_id === FA.students[1].enrollmentId && m.class_subject_id === FA.csMaths)).toHaveLength(1);
  });

  it('every change has an audit row with the actor; none holds a phone number', async () => {
    const rows = (await auditRows()).filter((r) => r.entity === 'mark');
    expect(rows.length).toBeGreaterThanOrEqual(8);
    expect(rows.every((r) => r.actor_id === A.adminUserId && r.actor_role === 'admin' && r.request_id)).toBe(true);
    expect(JSON.stringify(rows)).not.toMatch(/\+92300/);
  });

  it('teacher scope: only the assigned section; a subject-level assignment only that subject', async () => {
    // section-wide teacher (assigned to A): allowed on both subjects in A, refused on B and on unknown sections
    expect((await call.put('teacher', '/exams/marks', bulk(1, [cell(3, FA.csMaths, '10')]))).status).toBe(200);
    expect((await call.get('teacher', `/exams/marks?sectionId=${A.sectionB}&term=1`)).status).toBe(403);
    expect((await call.put('teacher', '/exams/marks', { ...bulk(1, [cell(3, FA.csMaths, '10')]), section_id: A.sectionB })).status).toBe(403);
    expect((await call.patch('teacher', '/exams/marks', { section_id: A.sectionB, term_no: 1, entry: cell(3, FA.csMaths, '10') })).status).toBe(403);
    // English-only teacher
    const e = await sheet('english', 1);
    expect(e.status).toBe(200); expect(e.body.subjects.map((s: any) => s.name)).toEqual(['English']);
    expect(e.body.entries.every((x: any) => x.class_subject_id === FA.csEnglish)).toBe(true);
    expect(e.body.remaining).toBe(0 + (4 - e.body.entries.length));
    expect((await sheet('english', 1, `&subjectId=${FA.subjMaths}`)).status).toBe(403);
    expect((await call.put('english', '/exams/marks', bulk(1, [cell(0, FA.csEnglish, '45')]))).body.saved).toBe(1);
    const denied = await call.put('english', '/exams/marks', bulk(1, [cell(0, FA.csEnglish, '45'), cell(0, FA.csMaths, '99')]));
    expect(denied.status).toBe(403);
    expect((await liveMarks(1)).find((m) => m.enrollment_id === FA.students[0].enrollmentId && m.class_subject_id === FA.csMaths).obtained).toBe('80.00'); // nothing from the refused request
    expect((await call.patch('english', '/exams/marks', { section_id: A.sectionA, term_no: 1, entry: cell(0, FA.csMaths, '99') })).status).toBe(403);
    // another school's admin cannot even see the section
    expect((await call.as(B, 'admin', 'get', `/exams/marks?sectionId=${A.sectionA}&term=1`)).status).toBe(404);
    expect((await call.as(B, 'admin', 'put', '/exams/marks', bulk(1, [cell(0, FA.csMaths, '1')]))).status).toBe(404);
  });

  it('records the last writer on a cell and refuses a stale autosave from someone else', async () => {
    const e = cell(0, FA.csEnglish, '41');
    await call.patch('english', '/exams/marks', { section_id: A.sectionA, term_no: 1, entry: e });
    const s = await sheet('admin', 1);
    const entry = s.body.entries.find((x: any) => x.enrollment_id === e.enrollment_id && x.class_subject_id === e.class_subject_id);
    expect(entry).toMatchObject({ obtained: '41.00', updated_by_name: 'english@x.test' });
    const stale = await call.patch('admin', '/exams/marks', { section_id: A.sectionA, term_no: 1, entry: cell(0, FA.csEnglish, '30'), client_updated_at: new Date(Date.parse(entry.updated_at) - 60000).toISOString() });
    expect(stale.body.rejected).toEqual([expect.objectContaining({ code: 'stale' })]);
    expect((await liveMarks(1)).find((m) => m.enrollment_id === e.enrollment_id && m.class_subject_id === e.class_subject_id).obtained).toBe('41.00');
    const fresh = await call.patch('admin', '/exams/marks', { section_id: A.sectionA, term_no: 1, entry: cell(0, FA.csEnglish, '30'), client_updated_at: entry.updated_at });
    expect(fresh.body.rejected).toEqual([]);
  });

  it('marks kept offline: compares with what the phone last saw, whatever the order or the clock', async () => {
    const put = async (who: 'admin' | 'english', obtained: string | null, base: string | null, i = 1) =>
      (await call.put(who, '/exams/marks', bulk(1, [{ ...cell(i, FA.csEnglish, obtained), base: { obtained: base, is_absent: false } }]))).body.rejected;
    const now = async () => (await sheet('admin', 1)).body.entries.find((x: any) => x.enrollment_id === FA.students[1].enrollmentId && x.class_subject_id === FA.csEnglish)?.obtained ?? null;
    const start = await now();
    expect(await put('english', '21', start)).toEqual([]);
    expect(await put('english', '21', start)).toEqual([]); // the answer was lost, so the phone sends it again
    // The other phone saw the old mark too: refused with the mark that stands, even for the person who wrote it.
    expect(await put('admin', '31', start)).toEqual([expect.objectContaining({ code: 'stale', current: { obtained: '21.00', is_absent: false, updated_by_name: 'english@x.test' } })]);
    expect(await put('english', '32', start)).toEqual([expect.objectContaining({ code: 'stale' })]);
    expect(await now()).toBe('21.00');
    expect(await put('admin', '31', '21')).toEqual([]); // the person looked at both and chose
    expect(await put('admin', null, '31.00')).toEqual([]);
    expect(await put('english', '10', '31')).toEqual([expect.objectContaining({ code: 'stale', current: { obtained: null, is_absent: false, updated_by_name: null } })]);
    expect(await put('english', '11', null)).toEqual([]);
    if (start !== null) expect(await put('english', start, '11')).toEqual([]);
  });

  it('lowering max marks below an entered mark is refused (409)', async () => {
    const r = await call.put('admin', '/exams/max-marks', { items: [{ class_subject_id: FA.csMaths, term_no: 1, max_marks: '75' }] });
    expect(r.body.error.details[0]).toMatchObject({ field: 'items[0].max_marks', code: 'above_max' });
    expect(r.status).toBe(409); expect(r.body.error.code).toBe('conflict');
    expect((await call.put('admin', '/exams/max-marks', { items: [{ class_subject_id: FA.csMaths, term_no: 1, max_marks: '120' }] })).status).toBe(200);
    await call.put('admin', '/exams/max-marks', { items: [{ class_subject_id: FA.csMaths, term_no: 1, max_marks: '100' }] });
  });
});

describe('publish, lock and versions', () => {
  it('term status shows progress; publishing needs every cell marked or ABS (422 incomplete_results lists what is missing)', async () => {
    const st = await call.get('teacher', `/exams/terms?sectionId=${A.sectionA}`);
    expect(st.status).toBe(200);
    expect(st.body.terms[0]).toMatchObject({ term_no: 1, total_cells: 8, entered_cells: 8 });
    expect(st.body.terms[1]).toMatchObject({ term_no: 2, entered_cells: 0, total_cells: 8, complete: false, publication: { status: 'draft', version: 1, scheme_id: null } });
    expect((await call.get('teacher', `/exams/terms?sectionId=${A.sectionB}`)).status).toBe(403);
    const r = await call.post('admin', '/exams/publish', { section_id: A.sectionA, term_no: 2 });
    expect(r.status).toBe(422); expect(r.body.error.code).toBe('incomplete_results');
    expect(r.body.error.details).toHaveLength(8);
    expect(r.body.error.details[0]).toEqual(expect.objectContaining({ enrollment_id: expect.any(String), subject_name: expect.any(String) }));
    expect((await call.post('teacher', '/exams/publish', { section_id: A.sectionA, term_no: 2 })).status).toBe(403);
    expect((await t.db.db.query(`SELECT 1 FROM result_publications WHERE school_id=$1 AND status='published'`, [A.schoolId])).rows).toHaveLength(0);
  });

  it('a section without max marks or students cannot be published either', async () => {
    const r = await call.post('admin', '/exams/publish', { section_id: A.sectionB, term_no: 1 });
    expect(r.status).toBe(422); expect(r.body.error.code).toBe('incomplete_results');
  });

  it('publish locks marks, max marks and the grading scheme; it is idempotent and freezes a scheme snapshot', async () => {
    await fillTerm(1, [['80', '40'], ['56', '0'], ['70', '30'], ['10', '45']]);
    const st = await call.get('admin', `/exams/terms?sectionId=${A.sectionA}`);
    expect(st.body.terms[0]).toMatchObject({ complete: true, publication: { status: 'complete' } });
    const pub = await call.post('admin', '/exams/publish', { section_id: A.sectionA, term_no: 1 });
    expect(pub.status).toBe(200);
    expect(pub.body).toMatchObject({ status: 'published', version: 1, published_by: A.adminUserId, scheme_id: expect.any(String) });
    expect(pub.body.published_at).toEqual(expect.any(String));
    const again = await call.post('admin', '/exams/publish', { section_id: A.sectionA, term_no: 1 });
    expect(again.body).toEqual(pub.body);
    const snap = (await t.db.db.query<any>(`SELECT * FROM grading_schemes WHERE id=$1`, [pub.body.scheme_id])).rows[0];
    expect(snap).toMatchObject({ is_snapshot: true, sealed: true, is_active: false, pass_mark: 33 });
    expect((await t.db.db.query(`SELECT 1 FROM grade_bands WHERE scheme_id=$1`, [snap.id])).rows).toHaveLength(7);

    const locked = await call.put('admin', '/exams/marks', bulk(1, [cell(0, FA.csMaths, '81')]));
    expect(locked.status).toBe(409); expect(locked.body.error.code).toBe('locked');
    expect((await call.patch('teacher', '/exams/marks', { section_id: A.sectionA, term_no: 1, entry: cell(0, FA.csMaths, '81') })).body.error.code).toBe('locked');
    expect((await call.patch('admin', '/exams/marks', { section_id: A.sectionA, term_no: 1, entry: cell(0, FA.csMaths, null) })).status).toBe(409);
    expect((await call.put('admin', '/exams/marks', bulk(2, [cell(0, FA.csMaths, '81')]))).status).toBe(200); // other terms stay open
    expect((await sheet('admin', 1)).body.locked).toBe(true);
    expect((await call.put('admin', '/exams/max-marks', { items: [{ class_subject_id: FA.csMaths, term_no: 1, max_marks: '110' }] })).body.error.code).toBe('locked');
    const g = await call.post('admin', '/grading/apply-preset', { pass_mark: 40 });
    expect(g.status).toBe(409); expect(g.body.error.code).toBe('locked');
    expect((await call.get('admin', '/grading')).body.frozen).toBe(true);
    expect((await call.put('admin', '/grading', { pass_mark: 33, bands: (await call.get('admin', '/grading')).body.bands })).body.error.code).toBe('locked');
    expect((await auditRows('results.publish'))).toEqual([expect.objectContaining({ after: expect.objectContaining({ section_label: expect.stringMatching(/ A$/) }) })]);
  });

  it('unpublish needs a reason, is audited, keeps the old version and opens a new one; the corrected result is version 2', async () => {
    expect((await call.post('admin', '/exams/unpublish', { section_id: A.sectionA, term_no: 1 })).status).toBe(422);
    expect((await call.post('admin', '/exams/unpublish', { section_id: A.sectionA, term_no: 1, reason: 'ab' })).status).toBe(422);
    expect((await call.post('teacher', '/exams/unpublish', { section_id: A.sectionA, term_no: 1, reason: 'typo in maths' })).status).toBe(403);
    expect((await call.post('admin', '/exams/unpublish', { section_id: A.sectionA, term_no: 2, reason: 'not published' })).status).toBe(409);
    const un = await call.post('admin', '/exams/unpublish', { section_id: A.sectionA, term_no: 1, reason: 'Maths mark typed wrongly' });
    expect(un.status).toBe(200);
    expect(un.body).toMatchObject({ status: 'complete', version: 2, published_at: null, scheme_id: null });
    const audit = (await auditRows('results.unpublish')).pop();
    expect(audit).toMatchObject({ reason: 'Maths mark typed wrongly', actor_id: A.adminUserId });
    const hist = (await t.db.db.query<any>(`SELECT version, status, unpublish_reason, unpublished_by FROM result_publications WHERE section_id=$1 AND term_no=1 ORDER BY version`, [A.sectionA])).rows;
    expect(hist).toEqual([{ version: 1, status: 'superseded', unpublish_reason: 'Maths mark typed wrongly', unpublished_by: A.adminUserId }, { version: 2, status: 'draft', unpublish_reason: null, unpublished_by: null }]);

    expect((await call.put('admin', '/exams/marks', bulk(1, [cell(0, FA.csMaths, '81')]))).body.saved).toBe(1); // unlocked
    await call.post('admin', '/grading/apply-preset', { pass_mark: 40 }); // scheme editable again while nothing is published
    const re = await call.post('admin', '/exams/publish', { section_id: A.sectionA, term_no: 1 });
    expect(re.body).toMatchObject({ status: 'published', version: 2 });
    const rows = (await t.db.db.query<any>(`SELECT version, status, scheme_id FROM result_publications WHERE section_id=$1 AND term_no=1 ORDER BY version`, [A.sectionA])).rows;
    expect(rows.map((r) => [r.version, r.status])).toEqual([[1, 'superseded'], [2, 'published']]);
    // version 1 keeps the scheme it was published with (pass 33); version 2 froze the new one (pass 40)
    const passOf = async (id: string) => (await t.db.db.query<any>(`SELECT pass_mark FROM grading_schemes WHERE id=$1`, [id])).rows[0].pass_mark;
    expect([await passOf(rows[0].scheme_id), await passOf(rows[1].scheme_id)]).toEqual([33, 40]);
    expect(rows[0].scheme_id).not.toBe(rows[1].scheme_id);
    expect((await auditRows('results.publish'))).toHaveLength(2);
    // back to the original scheme for the next tests
    await call.post('admin', '/exams/unpublish', { section_id: A.sectionA, term_no: 1, reason: 'restore pass mark' });
    await call.post('admin', '/grading/apply-preset', { pass_mark: 33 });
  });

  it('identical schemes share one snapshot across terms and versions', async () => {
    await call.post('admin', '/exams/publish', { section_id: A.sectionA, term_no: 1 });
    const before = Number((await t.db.db.query<any>(`SELECT count(*)::int n FROM grading_schemes WHERE school_id=$1 AND is_snapshot`, [A.schoolId])).rows[0].n);
    await call.post('admin', '/exams/unpublish', { section_id: A.sectionA, term_no: 1, reason: 'again' });
    await call.post('admin', '/exams/publish', { section_id: A.sectionA, term_no: 1 });
    expect(Number((await t.db.db.query<any>(`SELECT count(*)::int n FROM grading_schemes WHERE school_id=$1 AND is_snapshot`, [A.schoolId])).rows[0].n)).toBe(before);
    await call.post('admin', '/exams/unpublish', { section_id: A.sectionA, term_no: 1, reason: 'cleanup' });
  });

  it('lockOnSend publishes through the same checks, is idempotent, and works under SystemTx', async () => {
    const pubs = t.app.get(PublicationService, { strict: false }); const rc = t.app.get(RequestContext, { strict: false });
    const systx = t.app.get(SystemTx, { strict: false });
    // jobs run outside a request, so they open a context first (the audit trail joins the job's transaction through it)
    const sys = { run: <T>(fn: (db: any) => Promise<T>) => rc.run('job-lock-on-send', () => systx.run(fn)) };
    const args = { sectionId: A.sectionA, schoolId: A.schoolId, actor: { id: A.adminUserId, role: 'admin', name: 'Sender' } };
    await expect(sys.run((db) => pubs.lockOnSend(db, { ...args, termNo: 3 }))).rejects.toMatchObject({ code: 'incomplete_results' });
    const first = await sys.run((db) => pubs.lockOnSend(db, { ...args, termNo: 1 }));
    expect(first).toMatchObject({ status: 'published', version: expect.any(Number) });
    const second = await sys.run((db) => pubs.lockOnSend(db, { ...args, termNo: 1 }));
    expect(second).toEqual(first);
    const row = (await t.db.db.query<any>(`SELECT publish_source, published_by_name FROM result_publications WHERE section_id=$1 AND term_no=1 AND status='published'`, [A.sectionA])).rows[0];
    expect(row).toEqual({ publish_source: 'send', published_by_name: 'Sender' });
    expect((await call.put('admin', '/exams/marks', bulk(1, [cell(0, FA.csMaths, '5')]))).body.error.code).toBe('locked');
    const cls = await sys.run((db) => pubs.lockClassOnSend(db, { classId: A.classId, termNo: 1, ...{ schoolId: A.schoolId, actor: args.actor } }).catch((e) => e));
    expect((cls as any).code).toBe('incomplete_results'); // section B has no students
  });
});
