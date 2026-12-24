import request from 'supertest';
import { randomUUID } from 'crypto';
import type { SeededSchool } from '../common/testing/fixtures';
import { ExamFixture, seedExam } from '../exams/testing/fixtures';
import { signTestToken } from '../auth/testing/tokens';
import { bearer, Env, startEnv, Who } from '../staff/testing/helpers';
import { HomeService } from './home.service';

jest.setTimeout(120_000);
let env: Env, A: SeededSchool, fx: ExamFixture;
const sql = async (q: string, p: unknown[] = []) => (await env.t.db.admin.query<any>(q, p)).rows;
const as = async (who: Who, method: 'get' | 'post' | 'put', url: string, body?: object, s = A) => request(env.t.http)[method](`/api/v1${url}`).set('Authorization', await bearer(who, s)).send(body);
const home = async (who: Who, s = A) => (await as(who, 'get', '/home', undefined, s)).body;
const english = async () => (await request(env.t.http).get('/api/v1/home').set('Authorization', `Bearer ${await signTestToken({ sub: fx.englishTeacherUserId, role: 'teacher', schoolId: A.schoolId })}`)).body;

beforeAll(async () => {
  env = await startEnv(54747); A = env.A;
  fx = await seedExam(env.t.db, A, 3);
  await sql(`UPDATE academic_years SET is_current = true, start_date = '2026-04-01', end_date = '2027-03-31'`);
  env.t.app.get(HomeService).now = () => new Date('2026-12-22T06:00:00Z');
});
afterAll(() => env?.close());

it('counts how far the school is set up, for an admin only', async () => {
  expect((await home('admin')).school).toEqual({
    has_session: true, sections: 2, sections_with_subjects: 2, teachers: 2, students: 3, unreachable_students: 0, notices_to_check: 0, notice_from: null,
  });
  expect((await home('teacher')).school).toBeNull();
  expect((await as('gate', 'get', '/home')).status).toBe(403);
});

it('finds the parents who get no messages, and the student list shows the same children', async () => {
  await sql(`UPDATE students SET whatsapp_opt_in = false WHERE id = $1`, [fx.students[1].studentId]);
  expect((await home('admin')).school.unreachable_students).toBe(1);
  const list = async (q = '') => (await as('admin', 'get', `/students?unreachable=true${q}`)).body.data;
  expect(await list()).toEqual([expect.objectContaining({ id: fx.students[1].studentId, father_name: 'Dad', whatsapp_opt_in: false })]);
  expect(await list('&q=Student 1')).toEqual([]);
  expect((await as('admin', 'get', '/students?unreachable=false')).body.data).toHaveLength(3);
});

it('says how many subjects have homework today: all of them for an admin, their own for a teacher', async () => {
  expect((await home('admin')).diary).toEqual([{ section_id: A.sectionA, class_name: expect.any(String), section_name: 'A', subjects: 2, written: 0 }]); // B has no children
  await as('admin', 'post', '/diary', { section_id: A.sectionA, date: '2026-12-22', lines: [{ subject_id: fx.subjMaths, homework: 'Sums' }] });
  expect((await home('admin')).diary[0]).toMatchObject({ subjects: 2, written: 1 });
  expect((await english()).diary[0]).toMatchObject({ subjects: 1, written: 0 });
});

it('lists the marks a teacher still has to enter, one term at a time', async () => {
  expect((await home('teacher')).marks).toEqual([]); // no maximum marks yet
  for (const term of [1, 2]) await sql(`INSERT INTO subject_term_max(school_id, class_subject_id, term_no, max_marks) VALUES ($1,$2,$3,50)`, [A.schoolId, fx.csEnglish, term]);
  const enter = (n: number) => as('admin', 'put', '/exams/marks', { section_id: A.sectionA, term_no: 1, entries: fx.students.slice(0, n).map((s) => ({ enrollment_id: s.enrollmentId, class_subject_id: fx.csEnglish, obtained: '40', is_absent: false })) });
  await enter(2);
  expect((await english()).marks).toEqual([expect.objectContaining({ class_subject_id: fx.csEnglish, subject_name: 'English', term_no: 1, left: 1, total: 3 })]);
  await enter(3);
  expect((await english()).marks).toEqual([expect.objectContaining({ term_no: 2, left: 3 })]);
  expect((await home('admin')).marks).toEqual([]);
});

it('counts the notices of others that wait for an admin', async () => {
  await sql(`INSERT INTO notices(school_id, title, body, language, created_by, created_by_name) VALUES ($1,'T','B','en',$2,'Sara'), ($1,'Own','B','en',$3,'Admin')`, [A.schoolId, randomUUID(), A.adminUserId]);
  expect((await home('admin')).school).toMatchObject({ notices_to_check: 1, notice_from: 'Sara' });
});

it('shows a school without a year as not set up, and nothing of another school', async () => {
  await sql(`UPDATE academic_years SET is_current = false WHERE school_id = $1`, [env.B.schoolId]);
  expect(await home('admin', env.B)).toEqual({ date: '2026-12-22', diary: [], marks: [], school: expect.objectContaining({ has_session: false, sections: 0, students: 0, notices_to_check: 0 }) });
});
