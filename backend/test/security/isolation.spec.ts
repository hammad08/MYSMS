import { randomUUID } from 'crypto';
import request from 'supertest';
import { AttendanceService } from '../../src/attendance/attendance.service';
import { signTestToken } from '../../src/auth/testing/tokens';
import { seedSchool, SeededSchool } from '../../src/common/testing/fixtures';
import { createApiTestApp, TestApp } from '../../src/common/testing/test-app';
import { ExamFixture, seedExam } from '../../src/exams/testing/fixtures';
import { excel } from '../../src/imports/testing/excel';
import { FakeMeta } from '../fake-meta';
import { contractProblems, requestProblems } from './contract';

/**
 * Every route of the API, called by the wrong person with ids of school Alpha: the admin of another school, a teacher of
 * another section, the gate phone, the platform owner and nobody at all. Nothing of Alpha may change or be shown.
 * A new route fails the first test until it is added to CASES. The last test sends the same requests as the right person,
 * so a refusal above cannot be a badly written request.
 */
jest.setTimeout(180_000);
const DAY = '2026-12-22';
type Role = 'admin' | 'teacher' | 'gate' | 'platform';
type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
interface Case {
  roles: Role[]; path?: () => string; body?: () => object; file?: () => Buffer;
  /** Names nothing of the target school (creates or changes only the caller's own data), so there is nothing to refuse. */
  own?: true;
}
let t: TestApp, fake: FakeMeta, A: SeededSchool, B: SeededSchool, fx: ExamFixture;
const x: Record<string, string> = {};
const A_ = (...r: Role[]): Role[] => ['admin', ...r];
const AT = A_('teacher');
const sql = async (q: string, p: unknown[] = []) => (await t.db.admin.query<any>(q, p)).rows;
const uid = randomUUID;

const tok = {
  admin: () => signTestToken({ sub: A.adminUserId, role: 'admin', schoolId: A.schoolId }),
  /** Teaches the whole of section A, where the data is. */
  teacher: () => signTestToken({ sub: A.teacherUserId, role: 'teacher', schoolId: A.schoolId }),
  /** Same school, may send, but teaches only section B. */
  otherTeacher: () => signTestToken({ sub: x.teacherB, role: 'teacher', schoolId: A.schoolId }),
  gate: () => signTestToken({ sub: x.gate, role: 'gate', schoolId: A.schoolId }),
  otherAdmin: () => signTestToken({ sub: B.adminUserId, role: 'admin', schoolId: B.schoolId }),
  platform: () => signTestToken({ sub: x.platform, role: 'super_admin', schoolId: null }),
};
const as = async (who: keyof typeof tok | null, method: Method, url: string, body?: object, file?: Buffer) => {
  const r = request(t.http)[method](`/api/v1${url}`).buffer(true); if (who) r.set('Authorization', `Bearer ${await tok[who]()}`); return file ? r.attach('file', file, 'students.xlsx') : r.send(body);
};
const must = async (who: keyof typeof tok, method: Method, url: string, body?: object) => {
  const r = await as(who, method, url, body); if (r.status >= 300) throw new Error(`${method} ${url}: ${r.status} ${r.text}`); return r.body;
};

const kid = (i = 0) => fx.students[i].studentId;
const student = () => ({ name: 'New Child', gender: 'M', date_of_birth: '2015-05-01', section_id: A.sectionA, father_name: 'F', father_cnic: '35202-7654321-1', whatsapp_number: '+923007654321', address: 'S' });
const mark = () => ({ enrollment_id: fx.students[0].enrollmentId, class_subject_id: fx.csMaths, obtained: '11', is_absent: false });
const term = (term_no = 2) => ({ section_id: A.sectionA, term_no });
const res = () => ({ session_id: fx.yearId, section_id: A.sectionA, term_no: 1 });
const day = () => `sectionId=${A.sectionA}&date=${DAY}`;
const byId = (base: string, key: () => string, tail = '') => () => `${base}/${key()}${tail}`;
const crud = (base: string, key: () => string, write: () => object, patch: () => object, read = AT): Record<string, Case> => ({
  [`GET ${base}`]: { roles: read }, [`POST ${base}`]: { roles: ['admin'], body: write },
  [`GET ${base}/:id`]: { roles: read, path: byId(base, key) }, [`PATCH ${base}/:id`]: { roles: ['admin'], path: byId(base, key), body: patch },
});
const del = (base: string, key: () => string): Record<string, Case> => ({ [`DELETE ${base}/:id`]: { roles: ['admin'], path: byId(base, key) } });

/** 'METHOD /path' as registered, in an order in which the right person can run them all. */
const CASES: Record<string, Case> = {
  'GET /me': { roles: ['admin', 'teacher', 'platform'], own: true }, 'GET /auth/me': { roles: ['admin', 'teacher', 'platform'], own: true },
  ...crud('/sessions', () => fx.yearId, () => ({ name: '2027', start_date: '2027-04-01', end_date: '2028-03-31' }), () => ({ name: '2026-27' })),
  ...crud('/classes', () => A.classId, () => ({ session_id: fx.yearId, name: 'Six' }), () => ({ name: 'Five' })),
  ...crud('/sections', () => A.sectionA, () => ({ class_id: A.classId, name: 'C' }), () => ({ name: 'A1' })),
  ...crud('/subjects', () => A.subjectId, () => ({ name: 'Science' }), () => ({ name: 'Mathematics' })),
  ...crud('/class-subjects', () => fx.csMaths, () => ({ class_id: A.classId, subject_id: x.spare }), () => ({ display_order: 3 })),
  ...crud('/teachers', () => A.teacherUserId, () => ({ name: 'New', email: 'new@alpha.test' }), () => ({ name: 'Renamed' }), ['admin']),
  'GET /teacher-assignments': { roles: ['admin'] }, 'POST /teacher-assignments': { roles: ['admin'], body: () => ({ user_id: x.teacherB, section_id: A.sectionA, subject_id: A.subjectId }) },
  'PATCH /teacher-assignments/:id': { roles: ['admin'], path: byId('/teacher-assignments', () => x.assignment), body: () => ({ section_id: A.sectionB }) },
  'GET /audit-logs': { roles: ['admin', 'platform'] },
  'GET /settings/school': { roles: AT }, 'PATCH /settings/school': { roles: ['admin'], own: true, body: () => ({ default_language: 'en' }) },
  'GET /settings/admission-numbering': { roles: AT }, 'PUT /settings/admission-numbering': { roles: ['admin'], own: true, body: () => ({ prefix: 'Z', include_year: true, digits: 4 }) },
  'GET /settings/admission-numbering/preview': { roles: ['admin'] },
  'GET /settings/attendance': { roles: AT }, 'PUT /settings/attendance': { roles: ['admin'], own: true, body: () => ({ late_cutoff: '08:30', weekly_off: [0] }) },
  'GET /grading': { roles: ['admin'] }, 'GET /grading/presets': { roles: ['admin'] }, 'POST /grading/apply-preset': { roles: ['admin'], own: true, body: () => ({ pass_mark: 40 }) },
  'PUT /grading': { roles: ['admin'], own: true, body: () => ({ pass_mark: 40, bands: [{ grade: 'F', min_pct: '0', max_pct: '39.99', is_fail: true }, { grade: 'A', min_pct: '40', max_pct: '100', is_fail: false }] }) },

  'GET /students': { roles: AT, path: () => `/students?sectionId=${A.sectionA}` }, 'POST /students': { roles: ['admin'], body: student },
  'GET /students/:id': { roles: AT, path: byId('/students', kid) }, 'PATCH /students/:id': { roles: ['admin'], path: byId('/students', kid), body: () => ({ name: 'Changed' }) },
  'GET /students/:id/guardians': { roles: AT, path: byId('/students', kid, '/guardians') },
  'PUT /students/:id/guardians': { roles: ['admin'], path: byId('/students', kid, '/guardians'), body: () => ({ guardians: [{ relation: 'father', name: 'Dad', whatsapp_number: '+923001112223', is_primary: true, whatsapp_opt_in: true }] }) },
  'POST /students/import/commit': { roles: ['admin'], body: () => ({ import_job_id: x.import, on_existing: 'skip', only_valid_rows: true }) },
  'GET /students/import-template': { roles: ['admin'] },
  'POST /students/import/preview': { roles: ['admin'], own: true, file: () => excel([['X', 'M']]) },
  'GET /students/import/jobs/:id': { roles: ['admin'], path: byId('/students/import/jobs', () => x.import) }, 'GET /students/import/jobs/:id/errors.csv': { roles: ['admin'], path: byId('/students/import/jobs', () => x.import, '/errors.csv') },
  'GET /students/:id/family': { roles: ['admin'], path: byId('/students', kid, '/family') },
  'GET /students/:id/qr': { roles: ['admin'], path: byId('/students', kid, '/qr') },
  'GET /sections/:id/students': { roles: AT, path: byId('/sections', () => A.sectionA, '/students') },
  'POST /students/reserve': { roles: ['admin'], own: true, body: () => ({ numbers: 2, cards: 2 }) },
  'GET /sections/:id/qr-cards.pdf': { roles: ['admin'], path: byId('/sections', () => A.sectionA, '/qr-cards.pdf') },
  'GET /qr/public-key': { roles: AT }, 'POST /qr/verify': { roles: AT, body: () => ({ token: x.card }) },

  'POST /attendance/scan': { roles: ['admin', 'teacher', 'gate'], body: () => ({ token: x.card, section_id: A.sectionA, date: DAY, client_uuid: uid(), scanned_at: `${DAY}T03:00:00Z` }) },
  'POST /attendance/sync': { roles: ['admin', 'teacher', 'gate'], body: () => ({ device_id: 'd', entries: [{ client_uuid: uid(), student_id: kid(1), section_id: A.sectionA, date: DAY, status: 'present', source: 'manual', recorded_at: `${DAY}T03:00:00Z` }] }) },
  'POST /attendance/manual': { roles: AT, body: () => ({ section_id: A.sectionA, date: DAY, entries: [{ student_id: kid(1), status: 'absent' }] }) },
  'GET /attendance/review': { roles: AT, path: () => `/attendance/review?${day()}` },
  'POST /attendance/review/confirm': { roles: AT, body: () => ({ section_id: A.sectionA, date: DAY, decisions: fx.students.slice(1).map((s) => ({ student_id: s.studentId, status: 'absent' })) }) },
  'GET /attendance/conflicts': { roles: AT, path: () => `/attendance/conflicts?sectionId=${A.sectionA}` },
  'PATCH /attendance/:id': { roles: AT, path: byId('/attendance', () => x.attendance), body: () => ({ status: 'leave', reason: 'Was sick' }) },
  'GET /attendance/status': { roles: AT }, 'GET /home': { roles: AT },
  'GET /attendance/daily': { roles: AT, path: () => `/attendance/daily?${day()}` }, 'GET /attendance/daily.csv': { roles: AT, path: () => `/attendance/daily.csv?${day()}` },
  'GET /attendance/monthly': { roles: AT, path: () => `/attendance/monthly?sectionId=${A.sectionA}&month=2026-12` }, 'GET /attendance/monthly.csv': { roles: AT, path: () => `/attendance/monthly.csv?sectionId=${A.sectionA}&month=2026-12` },
  'GET /attendance/student/:id': { roles: AT, path: byId('/attendance/student', kid) }, 'GET /attendance/student/:id.csv': { roles: AT, path: byId('/attendance/student', kid, '.csv') },

  'GET /exams/terms': { roles: AT, path: () => `/exams/terms?sectionId=${A.sectionA}` },
  'GET /exams/max-marks': { roles: AT, path: () => `/exams/max-marks?classId=${A.classId}` },
  'PUT /exams/max-marks': { roles: ['admin'], body: () => ({ items: [{ class_subject_id: fx.csMaths, term_no: 2, max_marks: '100' }] }) },
  'GET /exams/marks': { roles: AT, path: () => `/exams/marks?sectionId=${A.sectionA}&term=1` },
  'PUT /exams/marks': { roles: AT, body: () => ({ ...term(), entries: [mark()] }) }, 'PATCH /exams/marks': { roles: AT, body: () => ({ ...term(), entry: mark() }) },
  'GET /results/student/:id': { roles: AT, path: byId('/results/student', kid, '?term=1') }, 'GET /results/section/:id': { roles: AT, path: byId('/results/section', () => A.sectionA, '?term=1') },
  'GET /results/student/:id/pdf': { roles: ['admin'], path: byId('/results/student', kid, '/pdf?term=1') }, 'GET /results/section/:id/pdf': { roles: ['admin'], path: byId('/results/section', () => A.sectionA, '/pdf?term=1') },
  'POST /messages/results/preview': { roles: AT, body: res }, 'POST /messages/results/send': { roles: AT, body: () => ({ ...res(), confirm_lock: true }) },
  'GET /messages': { roles: AT, path: () => `/messages?batchId=${x.batch}` }, 'GET /messages/batches': { roles: AT }, 'GET /messages/batches/:id': { roles: AT, path: byId('/messages/batches', () => x.batch) },
  'POST /messages/:id/cancel': { roles: ['admin'], path: byId('/messages', () => x.pending, '/cancel') },
  'POST /messages/:id/retry': { roles: AT, path: byId('/messages', () => x.failed, '/retry') },
  'POST /messages/batches/:id/retry-failed': { roles: AT, path: byId('/messages/batches', () => x.batch, '/retry-failed') },
  
  'POST /messages/batches/:id/cancel': { roles: ['admin'], path: byId('/messages/batches', () => x.batch, '/cancel') },
  'POST /exams/unpublish': { roles: ['admin'], body: () => ({ ...term(1), reason: 'Wrong marks' }) }, 'POST /exams/publish': { roles: ['admin'], body: () => term(1) },

  'GET /diary': { roles: AT, path: () => `/diary?sectionId=${A.sectionA}` }, 'POST /diary': { roles: AT, body: () => ({ section_id: A.sectionA, date: '2026-12-23', lines: [{ subject_id: A.subjectId, homework: 'h' }] }) },
  'GET /diary/:id': { roles: AT, path: byId('/diary', () => x.diary) }, 'PATCH /diary/:id': { roles: AT, path: byId('/diary', () => x.diary), body: () => ({ lines: [{ subject_id: A.subjectId, homework: 'new' }] }) },
  'GET /diary/:id/versions': { roles: AT, path: byId('/diary', () => x.diary, '/versions') }, 'POST /diary/:id/send': { roles: AT, path: byId('/diary', () => x.diary, '/send'), body: () => ({}) },
  'GET /notices': { roles: AT }, 'POST /notices': { roles: AT, body: () => ({ title: 'T', body: 'B', audience_type: 'section', audience_ref: A.sectionA }) },
  'GET /notices/history': { roles: ['admin'] }, 'GET /notices/:id': { roles: AT, path: byId('/notices', () => x.notice) }, 'PATCH /notices/:id': { roles: AT, path: byId('/notices', () => x.notice), body: () => ({ title: 'New' }) },
  'POST /notices/:id/preview': { roles: AT, path: byId('/notices', () => x.notice, '/preview'), body: () => ({}) }, 'POST /notices/:id/send': { roles: AT, path: byId('/notices', () => x.notice, '/send'), body: () => ({ confirm_recipient_count: 3 }) },

  'POST /schools': { roles: ['platform'], own: true, body: () => ({ name: 'Gamma', first_admin: { name: 'G', email: 'g@gamma.test' } }) }, 'GET /schools': { roles: ['platform'] }, 'GET /schools/:id': { roles: ['platform'], path: byId('/schools', () => A.schoolId) },
  'PATCH /schools/:id': { roles: ['platform'], path: byId('/schools', () => A.schoolId), body: () => ({ name: 'Alpha 2' }) }, 'GET /schools/:id/admins': { roles: ['platform'], path: byId('/schools', () => A.schoolId, '/admins') },
  'PATCH /schools/:id/admins/:adminId': { roles: ['platform'], path: byId('/schools', () => `${A.schoolId}/admins/${A.adminUserId}`), body: () => ({ temporary_password: 'Fresh-pass-12345' }) },
  'POST /schools/:id/admins': { roles: ['platform'], path: byId('/schools', () => A.schoolId, '/admins'), body: () => ({ name: 'Second', email: 'second@alpha.test' }) },
  'GET /platform/whatsapp/config': { roles: ['platform'] }, 'PUT /platform/whatsapp/config': { roles: ['platform'], body: () => ({ send_rate_per_sec: 70 }) },
  'GET /platform/whatsapp/templates': { roles: ['platform'] }, 'POST /platform/whatsapp/templates/sync': { roles: ['platform'] },
  'POST /platform/whatsapp/templates': { roles: ['platform'], body: () => ({}) }, 'PATCH /platform/whatsapp/templates/:id': { roles: ['platform'], path: byId('/platform/whatsapp/templates', () => x.template), body: () => ({}) },
  'POST /platform/whatsapp/templates/:id/submit': { roles: ['platform'], path: byId('/platform/whatsapp/templates', () => x.template, '/submit') },

  'POST /students/:id/qr/regenerate': { roles: ['admin'], path: byId('/students', kid, '/qr/regenerate') },
  ...del('/students', kid), 'POST /students/:id/restore': { roles: ['admin'], path: byId('/students', kid, '/restore') },
  'DELETE /diary/:id': { roles: AT, path: byId('/diary', () => x.unsentDiary) }, ...del('/teacher-assignments', () => x.assignment), ...del('/teachers', () => A.teacherUserId),
  ...del('/class-subjects', () => fx.csMaths), ...del('/subjects', () => A.subjectId), ...del('/sections', () => A.sectionA), ...del('/classes', () => A.classId), ...del('/sessions', () => fx.yearId),
  'POST /auth/logout': { roles: ['admin', 'teacher', 'platform'], own: true },
};
/** Open to everybody by design; the webhook checks Meta's signature instead. */
const PUBLIC = ['POST /auth/login', 'POST /auth/refresh', 'GET /webhooks/whatsapp', 'POST /webhooks/whatsapp', 'GET /health'];

const run = (who: keyof typeof tok | null, key: string) => { const c = CASES[key], [m, path] = key.split(' '); return as(who, m.toLowerCase() as Method, c.path?.() ?? path, c.body?.(), c.file?.()); };
/** Everything stored about Alpha, so any change shows. */
let tables: string[];
const snapshot = async () => {
  const out: Record<string, string> = {};
  for (const n of tables) out[n] = (await sql(`SELECT md5(coalesce(string_agg(r::text, '|' ORDER BY r::text), '')) AS h FROM ${n} r WHERE ${n === 'schools' ? 'id' : 'school_id'} = $1`, [A.schoolId]))[0].h;
  return out;
};
const changed = async (before: Record<string, string>) => { const now = await snapshot(); return tables.filter((n) => now[n] !== before[n]); };
let secrets: string[], childSecrets: string[];
const leaks = (text: string, list: string[], c: Case) => { const sent = JSON.stringify([c.path?.(), c.body?.()]); return list.filter((s) => text.includes(s) && !sent.includes(s)); };

beforeAll(async () => {
  fake = await FakeMeta.start();
  process.env.WHATSAPP_GRAPH_BASE_URL = fake.url;
  t = await createApiTestApp(54709, { env: { THROTTLE_DEFAULT_LIMIT: '1000000' } });
  t.app.get(AttendanceService).now = () => new Date(`${DAY}T06:00:00Z`);
  A = await seedSchool(t.db, 'Alpha'); B = await seedSchool(t.db, 'Beta');
  for (const s of [A, B]) {
    await sql(`INSERT INTO school_settings(school_id) VALUES ($1) ON CONFLICT DO NOTHING`, [s.schoolId]);
    for (const [id, role] of [[s.adminUserId, 'admin'], [s.teacherUserId, 'teacher']]) t.supabase.addUser({ id, email: `${role}@${s.name}.test`, password: 'Seed-pass-12345', role, schoolId: s.schoolId });
  }
  fx = await seedExam(t.db, A, 3, { maxAll: '100' });
  Object.assign(x, { teacherB: uid(), staffB: uid(), gate: uid(), platform: uid(), spare: uid() });
  await sql(`INSERT INTO staff_profiles(id, school_id, auth_user_id, role, name, email, can_send_results, can_send_diary, can_send_notices) VALUES ($1,$2,$3,'teacher','Section B Teacher','b@alpha.test',true,true,true)`, [x.staffB, A.schoolId, x.teacherB]);
  await sql(`INSERT INTO staff_profiles(school_id, auth_user_id, role, name) VALUES ($1,$2,'gate','Gate')`, [A.schoolId, x.gate]);
  await sql(`UPDATE staff_profiles SET can_send_results = true, can_send_diary = true, can_send_notices = true WHERE school_id = $1 AND role = 'teacher'`, [A.schoolId]);
  await sql(`INSERT INTO teacher_assignments(school_id, staff_id, section_id) VALUES ($1,$2,$3)`, [A.schoolId, x.staffB, A.sectionB]);
  await sql(`INSERT INTO subjects(id, school_id, name) VALUES ($1,$2,'Urdu')`, [x.spare, A.schoolId]);
  [{ id: x.assignment }] = await sql(`SELECT id FROM teacher_assignments WHERE staff_id = $1`, [A.teacherStaffId]);
  for (const [i, s] of fx.students.entries()) {
    await sql(`INSERT INTO guardians(school_id, student_id, relation, name, whatsapp_number, is_primary, whatsapp_opt_in) VALUES ($1,$2,'father',$3,$4,true,true)`, [A.schoolId, s.studentId, `AlphaDad${i}`, `+92301555000${i}`]);
    for (const cs of [fx.csMaths, fx.csEnglish]) await sql(`INSERT INTO marks(school_id, enrollment_id, class_subject_id, term_no, obtained, is_absent) VALUES ($1,$2,$3,1,61,false)`, [A.schoolId, s.enrollmentId, cs]);
  }
  await must('platform', 'put', '/platform/whatsapp/config', { phone_number_id: '1234567890', waba_id: '9876543210', access_token: 'EAAtest-token-value-000001', app_secret: 'app-secret-value-00001', verify_token: 'verify-token-value-0001', send_rate_per_sec: 80 });
  await sql(`UPDATE whatsapp_templates SET status = 'approved'`); [{ id: x.template }] = await sql(`SELECT id FROM whatsapp_templates LIMIT 1`);
  x.card = (await must('admin', 'get', `/students/${kid()}/qr`)).token;
  await must('admin', 'post', '/attendance/manual', { section_id: A.sectionA, date: '2026-12-21', entries: fx.students.map((s) => ({ student_id: s.studentId, status: 'present' })) });
  [{ id: x.attendance }] = await sql(`SELECT id FROM attendance LIMIT 1`);
  x.batch = (await must('admin', 'post', '/messages/results/send', { ...res(), confirm_lock: true })).batch_id;
  // The child whose mark a later request changes comes last: the corrected report replaces that message.
  const ms = await sql(`SELECT id FROM messages ORDER BY student_id = $1, id`, [fx.students[0].studentId]); x.failed = ms[0].id; x.pending = ms[1].id;
  await sql(`UPDATE messages SET status = 'failed', error_code = 'INVALID_NUMBER' WHERE id = $1`, [x.failed]);
  const diary = (date: string) => must('teacher', 'post', '/diary', { section_id: A.sectionA, date, lines: [{ subject_id: A.subjectId, homework: 'AlphaHomework' }] });
  x.diary = (await diary('2026-12-21')).id; x.unsentDiary = (await diary('2026-12-20')).id;
  x.notice = (await must('teacher', 'post', '/notices', { title: 'AlphaTitle', body: 'AlphaBody', audience_type: 'section', audience_ref: A.sectionA })).id;

  x.import = (await as('admin', 'post', '/students/import/preview', undefined, excel([['AlphaImport', 'M', '01/05/2015', 'Class of Alpha', 'B', 'F', '35202-7654329-1', '03007654329']]))).body.import_job_id;

  tables = (await sql(`SELECT c.table_name AS n FROM information_schema.columns c JOIN information_schema.tables t USING (table_schema, table_name) WHERE c.table_schema = 'public' AND c.column_name = 'school_id' AND t.table_type = 'BASE TABLE'`)).map((r) => r.n).concat('schools');
  const ids = new Set<string>();
  for (const n of tables.filter((n) => n !== 'schools')) for (const r of await sql(`SELECT to_jsonb(r)->>'id' AS id FROM ${n} r WHERE school_id = $1`, [A.schoolId])) if (r.id) ids.add(r.id);
  secrets = [...ids, A.schoolId, A.adminUserId, A.teacherUserId, 'Alpha', '61.00', '555000'];
  childSecrets = [...fx.students.flatMap((s) => [s.studentId, s.enrollmentId]), ...ms.map((m) => m.id), x.batch, x.attendance, x.diary, x.unsentDiary, x.notice, 'Student 1', 'AlphaDad', 'AlphaHomework', 'AlphaTitle', '555000'];
});
afterAll(async () => { await t?.close(); await fake?.stop(); delete process.env.WHATSAPP_GRAPH_BASE_URL; });

it('covers every route the API has', () => {
  const stack: any[] = t.app.getHttpAdapter().getInstance()._router.stack;
  const routes = stack.filter((l) => l.route).flatMap((l) => Object.keys(l.route.methods).map((m) => `${m.toUpperCase()} ${String(l.route.path).replace('/api/v1', '').replace(/\([^)]*\)/g, '')}`));
  expect(routes.length).toBeGreaterThan(100);
  expect([...new Set(routes)].sort()).toEqual([...Object.keys(CASES), ...PUBLIC].sort());
});

it('refuses everybody without a sign-in', async () => {
  const open: string[] = [];
  for (const key of Object.keys(CASES)) if ((await run(null, key)).status !== 401) open.push(key);
  expect(open).toEqual([]);
});

it('shows and changes nothing of a school for the admin of another one', async () => {
  const before = await snapshot(), bad: string[] = [];
  for (const [key, c] of Object.entries(CASES)) {
    const r = await run('otherAdmin', key), seen = leaks(r.text ?? '', secrets, c), [method, path] = key.split(' ');
    if (r.status >= 400 && path !== '/auth/me') bad.push(...contractProblems(method, path, r).map((e) => `${key} error ${r.status} ${e}`));
    if (seen.length) bad.push(`${key} (${r.status}) shows ${seen[0]}`);
    if (!c.roles.includes('admin') && r.status !== 403) bad.push(`${key} is open to admins: ${r.status}`);
    // A request that names something of Alpha must be refused, not quietly accepted. Checking a card answers "wrong school".
    if (c.roles.includes('admin') && !c.own && !key.startsWith('GET') && r.status < 400 && !['POST /qr/verify', 'POST /attendance/scan', 'POST /attendance/sync', 'POST /sessions', 'POST /subjects', 'POST /teachers'].includes(key)) bad.push(`${key} was accepted: ${r.status}`);
    if (c.path && /:id/.test(key) && r.status !== 404 && c.roles.includes('admin')) bad.push(`${key} answered ${r.status}, not 404`);
  }
  expect(bad).toEqual([]);
  expect(await changed(before)).toEqual([]);
});

it('keeps a teacher out of the sections they do not teach, even when they may send', async () => {
  const before = await snapshot(), bad: string[] = [];
  for (const [key, c] of Object.entries(CASES)) {
    if (key === 'POST /auth/logout') continue;
    const r = await run('otherTeacher', key), seen = leaks(r.text ?? '', childSecrets, c);
    if (seen.length) bad.push(`${key} (${r.status}) shows ${seen[0]}`);
    if (!c.roles.includes('teacher') && r.status !== 403) bad.push(`${key} is open to teachers: ${r.status}`);
    if (c.roles.includes('teacher') && !key.startsWith('GET') && r.status < 400 && key !== 'POST /attendance/sync') bad.push(`${key} was accepted: ${r.status}`);
  }
  expect(bad).toEqual([]);
  // The refused sync is itself on record, with counts only.
  expect(await changed(before)).toEqual(['audit_logs']);
  expect(await sql(`SELECT after FROM audit_logs WHERE school_id = $1 AND actor_id = $2`, [A.schoolId, x.teacherB])).toEqual([{ after: { accepted: 0, conflict: 1, duplicate: 0, device_id: 'd' } }]);
});

it('refuses people who were switched off, and everybody of a closed school, while their sign-in is still open', async () => {
  const before = await snapshot(), open: string[] = [];
  const tryAll = async (why: string, who: 'admin' | 'teacher' | 'gate') => {
    for (const [key, c] of Object.entries(CASES)) if (c.roles.includes(who)) { const r = await run(who, key); if (r.status !== 401) open.push(`${key} as ${who}, ${why}: ${r.status}`); }
  };
  for (const [who, id] of [['admin', A.adminUserId], ['teacher', A.teacherUserId], ['gate', x.gate]] as const) {
    await sql(`UPDATE staff_profiles SET is_active = false WHERE auth_user_id = $1`, [id]);
    await tryAll('switched off', who);
    await sql(`UPDATE staff_profiles SET is_active = true WHERE auth_user_id = $1`, [id]);
  }
  await sql(`UPDATE schools SET is_active = false WHERE id = $1`, [A.schoolId]);
  for (const who of ['admin', 'teacher', 'gate'] as const) await tryAll('school closed', who);
  await sql(`UPDATE schools SET is_active = true WHERE id = $1`, [A.schoolId]);
  expect(open).toEqual([]);
  expect((await changed(before)).filter((n) => n !== 'staff_profiles' && n !== 'schools')).toEqual([]); // those two only by the lines above
});

it('lets the gate phone only scan and sync, and the platform owner into no school\'s data', async () => {
  const before = await snapshot(), bad: string[] = [];
  for (const who of ['gate', 'platform'] as const) for (const [key, c] of Object.entries(CASES)) {
    if (c.roles.includes(who)) continue;
    const r = await run(who, key); if (r.status !== 403) bad.push(`${key} as ${who}: ${r.status}`);
  }
  expect(bad).toEqual([]);
  expect(await changed(before)).toEqual([]);
});

it('answers a teacher as openapi.yaml says too: they are shown less, and the app must be able to read it', async () => {
  const wrong: string[] = [];
  for (const [key, c] of Object.entries(CASES)) {
    if (!key.startsWith('GET') || !c.roles.includes('teacher') || key === 'GET /auth/me') continue;
    const r = await run('teacher', key), [method, path] = key.split(' ');
    const seen = r.status < 300 ? contractProblems(method, path, r) : [`answers ${r.status}`]; if (seen.length) wrong.push(`${key}: ${seen.join('; ')}`);
  }
  expect(wrong).toEqual([]);
});

it('accepts the same requests from the right person, and answers as openapi.yaml says', async () => {
  const bad: string[] = [], contract: string[] = [], busy: string[] = [], late = ['POST /class-subjects', 'POST /students', 'POST /students/import/commit']; // a new subject or child makes the results incomplete
  const keys = Object.keys(CASES).filter((k) => !late.includes(k)); keys.splice(keys.indexOf('POST /students/:id/qr/regenerate'), 0, ...late);
  for (const key of keys) {
    const c = CASES[key];
    if (key === 'PUT /exams/marks') for (const path of [`/results/section/${A.sectionA}?term=2`, `/results/section/${A.sectionA}?term=3`]) { // nothing entered yet, and the three-term columns
      const wrong = contractProblems('GET', '/results/section/:id', await as('admin', 'get', path)); if (wrong.length) contract.push(`${path}: ${wrong.join('; ')}`);
    }
    if (key.startsWith('POST /platform') || key.startsWith('PATCH /platform')) continue; // only the platform's own templates
    const r = await run(c.roles.includes('admin') ? 'admin' : 'platform', key);
    const [method, path] = key.split(' '), wrong = [...requestProblems(method, path, c.path?.() ?? path, c.body?.()), ...contractProblems(method, path, r)]; if (wrong.length && key !== 'GET /auth/me') contract.push(`${key} (${r.status}): ${wrong.join('; ')}`);
    if (r.status === 409) busy.push(key); // allowed in, but for example the section still has children
    else if (r.status >= 300) bad.push(`${key}: ${r.status} ${r.text}`);
  }
  expect(bad).toEqual([]);
  expect(contract).toEqual([]);
  // The other school's admin has taken the teacher's email already when the whole file runs. The rest is refused because of what the other requests left behind, so their answers are not compared here: nothing may join them unnoticed.
  expect(busy.filter((k) => k !== 'POST /teachers').sort()).toEqual(['DELETE /classes/:id', 'DELETE /sections/:id', 'DELETE /sessions/:id', 'POST /grading/apply-preset', 'POST /students/import/commit', 'PUT /grading']);
});
