/**
 * The real API on http://localhost:3000 with a made-up school, for working on the Android app without Supabase or WhatsApp:
 * an in-memory database, stand-ins for sign-in and for Meta. Everything is gone when it stops. Never deploy this.
 *   npm run demo            (PORT=... to change the port, HOST=127.0.0.1 to answer this computer only)
 */
import { writeFileSync } from 'fs';
import { randomUUID } from 'crypto';
import { signTestToken } from '../../src/auth/testing/tokens';
import { createApiTestApp } from '../../src/common/testing/test-app';
import { schoolDate } from '../../src/attendance/dates';
import { SchoolsService } from '../../src/schools/schools.service';
import { OutboxWorker } from '../../src/whatsapp/outbox.worker';
import { FakeMeta } from '../fake-meta';

const PORT = Number(process.env.PORT ?? 3000), PASSWORD = 'demo-password';
/** A parent with this number is "not on WhatsApp", to see what the app does then. */
const NOT_ON_WHATSAPP = '+923009999999';
const CHILDREN = ['Ali Raza', 'Ayesha Noor', 'Bilal Ahmed', 'Fatima Tariq', 'Hamza Khan', 'Hira Aslam', 'Maryam Iqbal', 'Omar Farooq', 'Sana Javed', 'Usman Ghani'];

async function main() {
  const meta = await FakeMeta.start();
  process.env.WHATSAPP_GRAPH_BASE_URL = meta.url;
  meta.failFor(NOT_ON_WHATSAPP, 'invalid_number');
  const t = await createApiTestApp(Number(process.env.DEMO_DB_PORT ?? 54790), { env: { THROTTLE_DEFAULT_LIMIT: '100000', THROTTLE_LOGIN_IP_LIMIT: '1000', THROTTLE_LOGIN_ACCOUNT_LIMIT: '1000' } });
  await t.app.listen(PORT, process.env.HOST ?? '0.0.0.0');
  const call = async (token: string | null, method: string, path: string, body?: object) => {
    const r = await fetch(`http://127.0.0.1:${PORT}/api/v1${path}`, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body && JSON.stringify(body) });
    const json: any = r.status === 204 ? null : await r.json();
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${JSON.stringify(json)}`);
    return json;
  };
  const platform = await signTestToken({ sub: randomUUID(), role: 'super_admin', schoolId: null });
  await call(platform, 'PUT', '/platform/whatsapp/config', { phone_number_id: '1234567890', waba_id: '9876543210', access_token: 'demo-access-token', app_secret: 'demo-app-secret', verify_token: 'demo-verify-token' });
  await t.db.admin.query(`UPDATE whatsapp_templates SET status = 'approved'`);
  const school = await call(platform, 'POST', '/schools', { name: 'Demo Public School', first_admin: { name: 'Demo Admin', email: 'admin@demo.test', temporary_password: PASSWORD } });
  await t.app.get(SchoolsService).addGate(school.id, { name: 'Main gate', email: 'gate@demo.test', password: PASSWORD }, { id: null, role: 'system', name: 'demo' });
  t.supabase.addUser({ email: 'owner@demo.test', password: PASSWORD, role: 'super_admin', name: 'Demo Owner' });
  const admin = (await call(null, 'POST', '/auth/login', { email: 'admin@demo.test', password: PASSWORD })).access_token;
  const post = (path: string, body: object) => call(admin, 'POST', path, body);

  const year = new Date().getMonth() >= 3 ? new Date().getFullYear() : new Date().getFullYear() - 1;
  const session = await post('/sessions', { name: `${year}-${(year + 1) % 100}`, start_date: `${year}-04-01`, end_date: `${year + 1}-03-31`, is_current: true });
  const subjects = await Promise.all(['English', 'Urdu', 'Maths', 'Science'].map((name, i) => post('/subjects', { name, display_order: i + 1 })));
  await post('/grading/apply-preset', { pass_mark: 40 });
  const sections: string[] = [], taught: string[][] = [];
  for (const [n, name] of ['Class 4', 'Class 5'].entries()) {
    const cls = await post('/classes', { session_id: session.id, name, display_order: n + 1 });
    for (const s of ['A', 'B']) sections.push((await post('/sections', { class_id: cls.id, name: s })).id);
    const items = [], ids: string[] = [];
    for (const [i, s] of subjects.entries()) { const cs = await post('/class-subjects', { class_id: cls.id, subject_id: s.id, display_order: i + 1 }); ids.push(cs.id); for (const term_no of [1, 2, 3]) items.push({ class_subject_id: cs.id, term_no, max_marks: term_no === 3 ? '100' : '50' }); }
    taught.push(ids);
    await call(admin, 'PUT', '/exams/max-marks', { items });
  }
  const students: string[] = [];
  for (const [i, name] of CHILDREN.entries()) {
    const student = await post('/students', {
      name, gender: ['Ayesha Noor', 'Fatima Tariq', 'Hira Aslam', 'Maryam Iqbal', 'Sana Javed'].includes(name) ? 'F' : 'M', date_of_birth: '2015-05-01', section_id: sections[i < 7 ? 2 : 0], roll_no: i + 1,
      father_name: `Father of ${name.split(' ')[0]}`, father_cnic: `35202-${1000000 + i}-1`, whatsapp_number: `+92300${5550000 + i}`, whatsapp_opt_in: i !== 3, preferred_language: i % 4 === 1 ? 'ur' : 'en', address: 'Demo Street, Lahore',
    });
    students.push(student.id);
  }
  // Attendance of the last weeks, so that the reports have something to show. Today is left to whoever tries the app.
  const today = schoolDate(new Date());
  for (let back = 40; back > 0; back--) {
    const day = new Date(Date.parse(today) - back * 86_400_000), date = day.toISOString().slice(0, 10);
    if (day.getUTCDay() === 0 || date < session.start_date) continue;
    for (const [section, from, to] of [[sections[2], 0, 7], [sections[0], 7, CHILDREN.length]] as const) {
      const status = (i: number) => (({ 0: 'absent', 5: 'late', 11: 'leave' }) as Record<number, string>)[(i * 7 + back * 3) % 23] ?? 'present';
      await post('/attendance/manual', { section_id: section, date, entries: students.slice(from, to).map((id, k) => ({ student_id: id, status: status(from + k) })) });
    }
  }
  // Marks: Class 4 A has all three terms, with a child who fails and one who was absent. Class 5 A is still busy with Maths in Term 1.
  const marks = async (section: string, subjectIds: string[], term_no: number, from: number, to: number, skip: (child: number, subject: number) => boolean) => {
    const sheet = await call(admin, 'GET', `/exams/marks?sectionId=${section}&term=${term_no}`), top = term_no === 3 ? 100 : 50;
    const entries = students.slice(from, to).flatMap((id, k) => subjectIds.map((class_subject_id, s) => ({ k, s, class_subject_id, enrollment_id: sheet.students.find((x: any) => x.student_id === id).enrollment_id })))
      .filter((e) => !skip(e.k, e.s)).map(({ k, s, ...e }) => {
        const absent = k === 2 && s === 1 && term_no === 2, percent = section === sections[0] && k === 1 ? 30 + s * 4 : 58 + ((k * 13 + s * 7 + term_no * 5) % 40);
        return { ...e, is_absent: absent, obtained: absent ? null : String(Math.round((percent * top) / 100)) };
      });
    await call(admin, 'PUT', '/exams/marks', { section_id: section, term_no, entries });
  };
  for (const term of [1, 2, 3]) await marks(sections[0], taught[0], term, 7, CHILDREN.length, () => false);
  await marks(sections[2], taught[1], 1, 0, 7, (child, subject) => subject === 2 && child > 1);
  const teacher = await post('/teachers', { name: 'Demo Teacher', email: 'teacher@demo.test', temporary_password: PASSWORD, can_send_results: true, can_send_diary: true, can_send_notices: true });
  await post('/teacher-assignments', { user_id: teacher.id, section_id: sections[2] });

  const worker = t.app.get(OutboxWorker);
  setInterval(() => void worker.tick({ limit: 50 }).catch((e) => console.error(e)), 2000);
  console.log(`Demo API on http://localhost:${PORT}/api/v1 (from the Android emulator: http://10.0.2.2:${PORT}/api/v1/)\nSign in as owner@demo.test (adds schools), admin@demo.test, teacher@demo.test or gate@demo.test, password ${PASSWORD}. No message leaves this computer. A message to ${NOT_ON_WHATSAPP} fails, as for a number that is not on WhatsApp.`);
  if (process.env.DEMO_READY_FILE) writeFileSync(process.env.DEMO_READY_FILE, 'ready');
}
void main().catch((e) => { console.error(e); process.exit(1); });
