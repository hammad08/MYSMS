import { randomUUID } from 'crypto';
import request from 'supertest';
import { AttendanceService } from '../../src/attendance/attendance.service';
import { signTestToken } from '../../src/auth/testing/tokens';
import { createApiTestApp, TestApp } from '../../src/common/testing/test-app';
import { PDF_STORAGE } from '../../src/pdf/storage/pdf-storage';
import { MemoryPdfStorage } from '../../src/pdf/storage/memory-storage';
import { OutboxWorker } from '../../src/whatsapp/outbox.worker';
import { FakeMeta } from '../fake-meta';

/**
 * One school from its first day to the results reaching parents, only through the HTTP API: real sign-in, no rows written
 * behind the API's back (except Meta's template approval). Each step uses what the step before it made, so they run in order.
 */
jest.setTimeout(180_000);
const N = 30, PASSWORD = 'first-password-1', APP_SECRET = 'app-secret-value-00001', DAY = '2026-12-22';
const SIBLINGS = [0, 1], STOPPED = 4, WRONG_NUMBER = 5, NO_CONSENT = 6, URDU = 7;
type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
let t: TestApp, fake: FakeMeta, worker: OutboxWorker;
const token: Record<string, string> = {}, id: Record<string, string> = {};
const kids: { id: string; enrollment: string; name: string; phone: string }[] = [];

const call = (who: string, method: Method, url: string, body?: object) => {
  const r = request(t.http)[method](`/api/v1${url}`); return (token[who] ? r.set('Authorization', `Bearer ${token[who]}`) : r).send(body);
};
/** Calls the API and fails with the server's answer unless it is a success. */
const ok = async (who: string, method: Method, url: string, body?: object) => {
  const r = await call(who, method, url, body);
  if (r.status >= 300) throw new Error(`${method} ${url} as ${who}: ${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
};
const login = async (who: string, email: string) => { token[who] = (await ok('', 'post', '/auth/login', { email, password: PASSWORD })).access_token; };
const phoneOf = (i: number) => `+92300${2000000 + (i === SIBLINGS[1] ? SIBLINGS[0] : i)}`;
const wa = (e164: string) => e164.replace('+', '');
const deliver = async () => { let sent = 0; for (;;) { const r = await worker.tick({ limit: 500 }); sent += r.sent; if (!r.claimed) return sent; } };
const hook = (h: { body: string; signature: string }) => request(t.http).post('/api/v1/webhooks/whatsapp').set('Content-Type', 'application/json').set('X-Hub-Signature-256', h.signature).send(h.body);
const mathsOf = (i: number) => 40 + i, englishOf = (i: number) => 50 + i;
const results = (over: object = {}) => ({ session_id: id.session, section_id: id.section, term_no: 1, ...over });

beforeAll(async () => {
  fake = await FakeMeta.start();
  process.env.WHATSAPP_GRAPH_BASE_URL = fake.url;
  t = await createApiTestApp(54708, { env: { THROTTLE_DEFAULT_LIMIT: '100000' } });
  worker = t.app.get(OutboxWorker); worker.pace = async () => undefined;
  t.app.get(AttendanceService).now = () => new Date(`${DAY}T06:00:00Z`);
  token.platform = await signTestToken({ sub: randomUUID(), role: 'super_admin', schoolId: null });
});
afterAll(async () => { await t?.close(); await fake?.stop(); delete process.env.WHATSAPP_GRAPH_BASE_URL; });

describe('a school from setup to results', () => {
  it('is created with WhatsApp set up, and its admin signs in', async () => {
    await ok('platform', 'put', '/platform/whatsapp/config', { phone_number_id: '1234567890', waba_id: '9876543210', access_token: 'EAAtest-token-value-000001', app_secret: APP_SECRET, verify_token: 'verify-token-value-0001', send_rate_per_sec: 80 });
    await t.db.admin.query(`UPDATE whatsapp_templates SET status = 'approved'`);
    for (const [who, name] of [['admin', 'Iqra School'], ['other', 'Other School']]) {
      await ok('platform', 'post', '/schools', { name, first_admin: { name: 'Head', email: `${who}@iqra.test`, temporary_password: PASSWORD } });
      await login(who, `${who}@iqra.test`);
    }
    expect(await ok('admin', 'get', '/me')).toMatchObject({ role: 'admin' });
  });

  it('gets a session, classes, subjects, exam marks and a teacher', async () => {
    id.session = (await ok('admin', 'post', '/sessions', { name: '2026-27', start_date: '2026-04-01', end_date: '2027-03-31', is_current: true })).id;
    id.class = (await ok('admin', 'post', '/classes', { session_id: id.session, name: 'Class 5' })).id;
    id.section = (await ok('admin', 'post', '/sections', { class_id: id.class, name: 'A' })).id;
    id.empty = (await ok('admin', 'post', '/sections', { class_id: id.class, name: 'B' })).id;
    for (const [i, name] of ['Maths', 'English'].entries()) {
      id[name] = (await ok('admin', 'post', '/subjects', { name })).id;
      id[`cs${name}`] = (await ok('admin', 'post', '/class-subjects', { class_id: id.class, subject_id: id[name], display_order: i + 1 })).id;
    }
    await ok('admin', 'post', '/grading/apply-preset', { pass_mark: 40 });
    await ok('admin', 'put', '/exams/max-marks', { items: ['csMaths', 'csEnglish'].flatMap((cs) => [1, 2, 3].map((term_no) => ({ class_subject_id: id[cs], term_no, max_marks: '100' }))) });
    id.teacher = (await ok('admin', 'post', '/teachers', { name: 'Class Teacher', email: 'teacher@iqra.test', temporary_password: PASSWORD, can_send_diary: true, can_send_notices: true })).id;
    await ok('admin', 'post', '/teacher-assignments', { user_id: id.teacher, section_id: id.section });
    await login('teacher', 'teacher@iqra.test');
    expect((await ok('teacher', 'get', '/sections')).data.map((s: any) => s.id)).toEqual([id.section]);
  });

  it('admits 30 children, each with an admission number of their own', async () => {
    const numbers = new Set<string>();
    for (let i = 0; i < N; i++) {
      const s = await ok('admin', 'post', '/students', {
        name: `Child ${String(i + 1).padStart(2, '0')}`, gender: i % 2 ? 'F' : 'M', date_of_birth: '2015-05-01', section_id: id.section, roll_no: i + 1, father_name: `Father ${i + 1}`,
        father_cnic: `35202-${String(1000000 + (i === 1 ? 0 : i))}-1`, whatsapp_number: phoneOf(i), whatsapp_opt_in: i !== NO_CONSENT, preferred_language: i === URDU ? 'ur' : 'en', address: 'Street 1',
      });
      numbers.add(s.admission_no);
      kids.push({ id: s.id, enrollment: '', name: s.name, phone: phoneOf(i) });
    }
    expect(numbers.size).toBe(N);
    const seen = (await ok('teacher', 'get', '/students?page_size=100')).data;
    expect(seen).toHaveLength(N); expect(JSON.stringify(seen)).not.toMatch(/35202/);
  });

  it('takes attendance by card and by hand', async () => {
    const card = async (i: number) => (await ok('admin', 'get', `/students/${kids[i].id}/qr`)).token;
    const scan = async (tok: string, at: string) => (await ok('teacher', 'post', '/attendance/scan', { token: tok, section_id: id.section, date: DAY, client_uuid: randomUUID(), scanned_at: `${DAY}T${at}Z` })).result;
    const first = await card(0);
    expect([await scan(first, '03:00:00'), await scan(first, '03:05:00'), await scan(await card(1), '04:30:00')]).toEqual(['marked', 'already_marked', 'marked']);
    const rest = kids.slice(2).map((k, i) => ({ student_id: k.id, status: i === 0 ? 'absent' : i === 1 ? 'leave' : 'present' }));
    await ok('teacher', 'post', '/attendance/manual', { section_id: id.section, date: DAY, entries: rest });
    const day = await ok('admin', 'get', `/attendance/daily?sectionId=${id.section}&date=${DAY}`);
    expect(day).toMatchObject({ counts: { present: N - 3, late: 1, absent: 1, leave: 1 } });
  });

  it('takes marks from the teacher and publishes only when they are complete', async () => {
    const sheet = await ok('teacher', 'get', `/exams/marks?sectionId=${id.section}&term=1`);
    for (const k of kids) k.enrollment = sheet.students.find((r: any) => r.student_id === k.id).enrollment_id;
    const entry = (i: number, cs: string, obtained: number) => ({ enrollment_id: kids[i].enrollment, class_subject_id: id[cs], obtained: String(obtained), is_absent: false });
    const all = kids.flatMap((_, i) => [entry(i, 'csMaths', mathsOf(i)), entry(i, 'csEnglish', englishOf(i))]);
    await ok('teacher', 'put', '/exams/marks', { section_id: id.section, term_no: 1, entries: all.slice(1) });
    expect((await call('admin', 'post', '/exams/publish', { section_id: id.section, term_no: 1 })).status).toBe(422);
    await ok('teacher', 'patch', '/exams/marks', { section_id: id.section, term_no: 1, entry: all[0] });
    await ok('admin', 'post', '/exams/publish', { section_id: id.section, term_no: 1 });
    expect((await call('teacher', 'patch', '/exams/marks', { section_id: id.section, term_no: 1, entry: entry(0, 'csMaths', 99) })).status).toBe(409);
  });

  it('sends each parent only their own child\'s result, once', async () => {
    expect((await call('teacher', 'post', '/messages/results/send', results({ confirm_lock: true }))).status).toBe(403);
    fake.failFor(kids[WRONG_NUMBER].phone, 'invalid_number');
    const taps = await Promise.all([1, 2].map(() => ok('admin', 'post', '/messages/results/send', results({ confirm_lock: true }))));
    expect(taps.map((x) => x.queued).sort((a, b) => a - b)).toEqual([0, N - 1]);
    id.batch = taps.find((x) => x.queued).batch_id;
    expect(await deliver()).toBe(N - 2); // one has not agreed, one number is wrong
    const sent = fake.sentMessages();
    expect(sent).toHaveLength(N - 2); expect(new Set(sent.map((m) => m.documentId)).size).toBe(N - 2);
    kids.forEach((k, i) => {
      const mine = sent.filter((m) => m.params[2] === k.name);
      expect(mine).toHaveLength(i === NO_CONSENT || i === WRONG_NUMBER ? 0 : 1);
      if (mine.length) { expect(mine[0].to).toBe(wa(k.phone)); expect(mine[0].params[6]).toBe(`${((mathsOf(i) + englishOf(i)) / 2).toFixed(2)}%`); expect(mine[0].language).toBe(i === URDU ? 'ur' : 'en'); }
    });
    expect(sent.filter((m) => m.to === wa(phoneOf(0)))).toHaveLength(2); // siblings: a message each
  });

  it('shows the failed one, and a retry after the number is corrected reaches only that parent', async () => {
    const failed = (await ok('admin', 'get', `/messages?batchId=${id.batch}&status=failed`)).data;
    expect(failed).toMatchObject([{ student_id: kids[WRONG_NUMBER].id }]);
    fake.reset();
    const fixed = '+923009999999';
    await ok('admin', 'patch', `/students/${kids[WRONG_NUMBER].id}`, { whatsapp_number: fixed, whatsapp_opt_in: true });
    kids[WRONG_NUMBER].phone = fixed;
    await ok('admin', 'post', `/messages/batches/${id.batch}/retry-failed`);
    expect(await deliver()).toBe(1);
    expect(fake.sentMessages()).toMatchObject([{ to: wa(fixed) }]);
  });

  it('shows what WhatsApp reports, even when a report comes twice or out of order', async () => {
    const wamid = fake.sentMessages()[0].id;
    for (const s of ['read', 'delivered', 'read'] as const) expect((await hook(fake.statusWebhook(APP_SECRET, wamid, s))).status).toBe(200);
    const row = (await ok('admin', 'get', `/messages?batchId=${id.batch}&page_size=100`)).data.find((m: any) => m.student_id === kids[WRONG_NUMBER].id);
    expect(row.status).toBe('read');
    expect((await hook({ ...fake.statusWebhook(APP_SECRET, wamid, 'failed'), signature: 'sha256=00' })).status).toBe(401);
  });

  it('stops for a parent who replies STOP, and only for them', async () => {
    fake.reset();
    expect((await hook(fake.inboundTextWebhook(APP_SECRET, kids[STOPPED].phone, 'STOP'))).status).toBe(200);
    const diary = await ok('teacher', 'post', '/diary', { section_id: id.section, date: DAY, lines: [{ subject_id: id.Maths, homework: 'Exercise 4.2', deadline: '2026-12-23' }] });
    const sent = await ok('teacher', 'post', `/diary/${diary.id}/send`, {});
    expect(sent).toMatchObject({ queued: N - 2, skipped: 2 });
    expect(await deliver()).toBe(N - 2);
    const to = fake.sentMessages().map((m) => m.to);
    expect(to).toHaveLength(N - 2); expect(to).not.toContain(wa(kids[STOPPED].phone)); expect(to).not.toContain(wa(kids[NO_CONSENT].phone));
    expect(await ok('teacher', 'post', `/diary/${diary.id}/send`, {})).toMatchObject({ queued: 0, duplicates: N - 2 });
  });

  it('sends a notice once per family phone', async () => {
    fake.reset();
    const n = await ok('admin', 'post', '/notices', { title: 'Holiday', body: 'School is closed on Friday.', audience_type: 'all' });
    const p = await ok('admin', 'post', `/notices/${n.id}/preview`, {});
    await ok('admin', 'post', `/notices/${n.id}/send`, { confirm_recipient_count: p.counts.will_send });
    expect(await deliver()).toBe(N - 3); // stopped, not agreed, and the second sibling
    expect(new Set(fake.sentMessages().map((m) => m.to)).size).toBe(N - 3);
  });

  it('after a correction sends the new result to that parent alone', async () => {
    fake.reset();
    await ok('admin', 'post', '/exams/unpublish', { section_id: id.section, term_no: 1, reason: 'Wrong marks for one child' });
    await ok('teacher', 'patch', '/exams/marks', { section_id: id.section, term_no: 1, entry: { enrollment_id: kids[9].enrollment, class_subject_id: id.csMaths, obtained: '100', is_absent: false } });
    expect(await ok('admin', 'post', '/messages/results/send', results({ confirm_lock: true }))).toMatchObject({ queued: 1 });
    expect(await deliver()).toBe(1);
    expect(fake.sentMessages()).toMatchObject([{ to: wa(kids[9].phone), params: expect.arrayContaining([kids[9].name, '79.50%']) }]);
  });

  it('leaves a complete record without numbers or CNICs, and nothing for another school', async () => {
    const log = await ok('admin', 'get', '/audit-logs?page_size=100'), text = JSON.stringify(log);
    for (const a of ['results.send', 'diary.send', 'notice.send']) expect(text).toContain(a);
    expect(text).not.toMatch(/\+?923002\d{6}|35202-?1/);
    for (const url of ['/students', '/messages', '/messages/batches', '/notices', '/diary', '/sections', '/teachers']) expect((await ok('other', 'get', url)).data).toEqual([]);
    const files = t.app.get<MemoryPdfStorage>(PDF_STORAGE); expect(files.files.size).toBeGreaterThan(0);
  });
});
