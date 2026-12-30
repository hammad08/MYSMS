import { randomUUID } from 'crypto';
import request from 'supertest';
import { FakeMeta } from '../../test/fake-meta';
import { signTestToken } from '../auth/testing/tokens';
import { seedSchool, SeededSchool } from '../common/testing/fixtures';
import { createApiTestApp, TestApp } from '../common/testing/test-app';
import { mkApi, Who } from '../exams/testing/api-helpers';
import { ExamFixture, seedExam } from '../exams/testing/fixtures';
import { MemoryPdfStorage } from '../pdf/storage/memory-storage';
import { PDF_STORAGE } from '../pdf/storage/pdf-storage';
import { OutboxWorker } from '../whatsapp/outbox.worker';

jest.setTimeout(180_000);
let t: TestApp, fake: FakeMeta, S: SeededSchool, B: SeededSchool, fx: ExamFixture, files: MemoryPdfStorage, worker: OutboxWorker;
const api = mkApi({ get http() { return t.http; } } as TestApp, () => ({ school: S, englishTeacherUserId: fx.englishTeacherUserId }));
const sql = async (q: string, p: unknown[] = []) => (await t.db.admin.query<any>(q, p)).rows;
const kid = (i: number) => fx.students[i].studentId;
const WINTER = { title: 'Winter vacation', body: 'School is closed from 25 December.\nClasses start on 6 January.', language: 'en' };
const create = async (over: object = {}, who: Who = 'admin') => (await api.post(who, '/notices', { ...WINTER, audience_type: 'all', ...over })).body;
const preview = async (id: string, body: object = {}, who: Who = 'admin') => (await api.post(who, `/notices/${id}/preview`, body)).body;
const send = (id: string, n: number, over: object = {}, who: Who = 'admin') => api.post(who, `/notices/${id}/send`, { confirm_recipient_count: n, ...over });
const canSend = (on: boolean) => sql(`UPDATE staff_profiles SET can_send_notices = $1 WHERE role = 'teacher'`, [on]);

beforeAll(async () => {
  fake = await FakeMeta.start();
  process.env.WHATSAPP_GRAPH_BASE_URL = fake.url;
  t = await createApiTestApp(54707, { env: { THROTTLE_DEFAULT_LIMIT: '100000' } });
  files = t.app.get(PDF_STORAGE); worker = t.app.get(OutboxWorker); worker.pace = async () => undefined;
  S = await seedSchool(t.db, 'Alpha'); B = await seedSchool(t.db, 'Beta');
  fx = await seedExam(t.db, S, 5);
  await sql(`UPDATE enrollments SET section_id = $1 WHERE student_id = ANY($2::uuid[])`, [S.sectionB, [kid(1), kid(4)]]); // Students 2 and 5
  const cfg = await request(t.http).put('/api/v1/platform/whatsapp/config').set('Authorization', `Bearer ${await signTestToken({ sub: randomUUID(), role: 'super_admin', schoolId: null })}`)
    .send({ phone_number_id: '1234567890', waba_id: '9876543210', access_token: 'EAAtest-token-value-000001', app_secret: 'app-secret-value-00001', verify_token: 'verify-token-value-0001', send_rate_per_sec: 80 });
  if (cfg.status !== 200) throw new Error(JSON.stringify(cfg.body));
  await sql(`UPDATE whatsapp_templates SET status = 'approved'`);
});
afterAll(async () => { await t?.close(); await fake?.stop(); delete process.env.WHATSAPP_GRAPH_BASE_URL; });
beforeEach(async () => {
  for (const x of ['messages', 'message_batches', 'notices', 'guardians']) await sql(`DELETE FROM ${x}`);
  // Students 1 (section A) and 2 (section B) are siblings with one number.
  for (let i = 0; i < 5; i++) await sql(`INSERT INTO guardians(school_id, student_id, relation, name, whatsapp_number, is_primary, whatsapp_opt_in) VALUES ($1,$2,'father','Dad',$3,true,true)`, [S.schoolId, kid(i), `+92300100000${i === 1 ? 0 : i}`]);
  await sql(`UPDATE students SET preferred_language = NULL`); await canSend(false); files.files.clear(); fake.reset();
});

describe('notices', () => {
  it('sends a notice once per phone number, on one line', async () => {
    const n = await create();
    expect(n).toMatchObject({ ...WINTER, status: 'draft', translation: null, audience_type: 'all', audience_ref: null, as_pdf: false, created_by: S.adminUserId, sent_at: null });
    const p = await preview(n.id);
    expect(p).toMatchObject({ template_name: 'school_notice', counts: { students: 5, will_send: 4, already_sent: 0, same_family: 1, skipped: 0, en: 4, ur: 0 } });
    expect(p.recipients[1]).toMatchObject({ student: { name: 'Student 2', section_name: 'B' }, disposition: 'same_family', sent_via_student_id: kid(0) });
    expect(JSON.stringify(p)).not.toContain('300100000');
    expect((await send(n.id, 5)).status).toBe(409);
    const r = await send(n.id, 4);
    expect(r.status).toBe(202); expect(r.body).toEqual({ batch_id: expect.any(String), queued: 4, skipped: 0, duplicates: 0 });
    expect((await worker.tick({ limit: 50 })).sent).toBe(4);
    const sent = fake.sentMessages();
    expect(new Set(sent.map((m) => m.to)).size).toBe(4);
    expect(sent[0].params).toEqual(['Alpha', 'Winter vacation', 'School is closed from 25 December. Classes start on 6 January.']);
    expect(JSON.stringify(sent)).not.toContain('Student'); // names no child
    expect((await api.get('admin', `/notices/${n.id}`)).body).toMatchObject({ status: 'sent', approved_by: S.adminUserId, sent_at: expect.any(String) });
  });

  it('never repeats a notice: not on a second tap, from two admins at once, or through a sibling in another section', async () => {
    const n = await create({ audience_type: 'section', audience_ref: S.sectionA });
    const both = await Promise.all([send(n.id, 3), send(n.id, 3)]);
    expect(both.map((r) => r.status).sort()).toEqual([202, 409]);
    expect((await send(n.id, 3)).status).toBe(409);
    const audience = { audience_type: 'section', audience_ref: S.sectionB };
    const p = await preview(n.id, audience);
    expect(p.counts).toMatchObject({ students: 2, will_send: 1, already_sent: 1 });
    expect((await send(n.id, 1, { audience })).body).toMatchObject({ queued: 1, duplicates: 1 });
    expect((await worker.tick({ limit: 50 })).sent).toBe(4);
  });

  it('a retry after the number was corrected never repeats the notice', async () => {
    const number = (i: number, n: string) => sql(`UPDATE guardians SET whatsapp_number = $1 WHERE student_id = $2`, [n, kid(i)]);
    const retry = async (i: number) => (await api.post('admin', `/messages/${(await sql(`SELECT id FROM messages WHERE student_id = $1`, [kid(i)]))[0].id}/retry`)).status;
    await number(1, '+923009999991'); await number(2, '+923009999992');
    for (const i of [1, 2]) fake.failFor(`+92300999999${i}`, 'invalid_number');
    const n = await create(); await send(n.id, 5); await worker.tick({ limit: 50 });
    const p = await preview(n.id);
    expect(p.counts).toMatchObject({ will_send: 0, already_sent: 3, send_failed: 2 }); expect(p.recipients[2]).toMatchObject({ disposition: 'send_failed', last_message_id: expect.any(String) });
    expect((await send(n.id, 1)).body.error.message).toContain('already');
    await number(1, '+923001000000'); await number(2, '+923001000002'); // child 2 now has the family's number, which has the notice
    expect([await retry(1), await retry(2)]).toEqual([409, 200]);
    expect((await worker.tick({ limit: 50 })).sent).toBe(1);
    expect((await preview(n.id)).counts).toMatchObject({ will_send: 0, already_sent: 4, same_family: 1 }); // and a second send has nobody left
    // Corrected, then sent again: the old failed message must not follow.
    const m = await create({ audience_type: 'student', audience_ref: kid(3) }); fake.failFor('+923001000003', 'invalid_number');
    await sql(`DELETE FROM messages`); await send(m.id, 1); await worker.tick({ limit: 50 }); await number(3, '+923009999993');
    const [old] = await sql(`SELECT id, batch_id FROM messages`); await send(m.id, 1);
    expect((await api.post('admin', `/messages/batches/${old.batch_id}/retry-failed`)).body).toMatchObject({ retried: 0, not_eligible: [{ id: old.id }] });
    await sql(`UPDATE messages SET error_code = 'DELIVERY_UNKNOWN' WHERE id = $1`, [old.id]);
    expect((await api.post('admin', `/messages/${old.id}/retry`)).status).toBe(409); // the old number may have it
  });

  it('a retry goes to the present contact when the old one was replaced, and only with consent', async () => {
    await sql(`UPDATE guardians SET whatsapp_number = '+923009999991' WHERE student_id = $1`, [kid(3)]); fake.failFor('+923009999991', 'invalid_number');
    const n = await create({ audience_type: 'student', audience_ref: kid(3) }); await send(n.id, 1); await worker.tick({ limit: 50 });
    const [old] = await sql(`SELECT id FROM messages`);
    await sql(`UPDATE guardians SET deleted_at = now() WHERE student_id = $1`, [kid(3)]);
    expect((await api.post('admin', `/messages/${old.id}/retry`)).status).toBe(409);
    await sql(`INSERT INTO guardians(school_id, student_id, relation, name, whatsapp_number, is_primary, whatsapp_opt_in) VALUES ($1,$2,'mother','Mum','+923001000077',true,false)`, [S.schoolId, kid(3)]);
    expect((await api.post('admin', `/messages/${old.id}/retry`)).status).toBe(409);
    await sql(`UPDATE guardians SET whatsapp_opt_in = true WHERE whatsapp_number = '+923001000077'`);
    expect((await api.post('admin', `/messages/${old.id}/retry`)).status).toBe(200);
    expect((await worker.tick({ limit: 50 })).sent).toBe(1);
    expect(fake.sentMessages().map((m) => m.to)).toEqual([expect.stringContaining('923001000077')]);
  });

  it('gives each parent the text in their language, and a long notice as a PDF', async () => {
    await sql(`UPDATE students SET preferred_language = 'ur' WHERE id = $1`, [kid(2)]);
    const urdu = 'اسکول 25 دسمبر سے بند رہے گا۔', a = await create({ translation: { body: urdu } });
    expect((await preview(a.id)).counts).toMatchObject({ en: 3, ur: 1 });
    await send(a.id, 4); await worker.tick({ limit: 50 });
    expect(fake.sentMessages().filter((m) => m.language === 'ur').map((m) => m.params)).toEqual([['Alpha', 'Winter vacation', urdu]]);
    fake.reset();
    const b = await create({ body: 'Please read this. '.repeat(60), translation: { title: 'اطلاع', body: urdu } });
    expect(b.as_pdf).toBe(true); expect((await preview(b.id)).template_name).toBe('school_notice_pdf');
    await send(b.id, 4); expect(files.files.size).toBe(2);
    expect((await worker.tick({ limit: 50 })).sent).toBe(4);
    expect(fake.sentMessages().map((m) => m.params).sort()).toEqual([['Alpha', 'Winter vacation'], ['Alpha', 'Winter vacation'], ['Alpha', 'Winter vacation'], ['Alpha', 'اطلاع']]);
    expect((await api.post('admin', '/notices', { ...WINTER, language: 'ur' })).body.audience_type).toBeNull();
  });

  it('skips parents who cannot be messaged, but uses a sibling whose parent agreed', async () => {
    await sql(`UPDATE guardians SET whatsapp_opt_in = false WHERE student_id = ANY($1::uuid[])`, [[kid(0), kid(2)]]);
    await sql(`UPDATE guardians SET whatsapp_opt_in = false, opt_out_source = 'stop_reply', opted_out_at = now() WHERE student_id = $1`, [kid(3)]);
    const n = await create(), p = await preview(n.id);
    expect(p.recipients.map((r: any) => r.disposition)).toEqual(['same_family', 'will_send', 'skipped_no_consent', 'skipped_opted_out', 'will_send']);
    expect((await send(n.id, 2)).body).toMatchObject({ queued: 2, skipped: 2 });
    await sql(`UPDATE guardians SET whatsapp_opt_in = true WHERE student_id = $1`, [kid(2)]);
    expect((await preview(n.id)).counts).toMatchObject({ will_send: 1, already_sent: 2, skipped: 1 });
    expect((await send(n.id, 1)).body).toMatchObject({ queued: 1 });
  });

  it('can be edited until it is sent, and the audience is checked', async () => {
    const n = await create({ audience_type: undefined });
    expect((await send(n.id, 4)).status).toBe(422); // nobody chosen
    const e = await api.patch('admin', `/notices/${n.id}`, { title: ' New title ', audience_type: 'class', audience_ref: S.classId, translation: { body: 'اردو' } });
    expect(e.body).toMatchObject({ title: 'New title', body: WINTER.body, audience_type: 'class', audience_ref: S.classId, translation: { title: null, body: 'اردو' } });
    expect((await api.patch('admin', `/notices/${n.id}`, { audience_type: 'section' })).status).toBe(422); // the class is not kept as a section
    expect((await api.patch('admin', `/notices/${n.id}`, { translation: null })).body.translation).toBeNull();
    for (const bad of [{ title: ' ' }, { title: null }, { audience_type: 'student' }, { audience_type: 'all', audience_ref: kid(0) }, { translation: { title: 'x' } }]) expect((await api.patch('admin', `/notices/${n.id}`, bad)).status).toBe(422);
    expect((await api.patch('admin', `/notices/${n.id}`, { audience_type: 'student', audience_ref: randomUUID() })).status).toBe(404);
    expect((await preview(n.id)).counts.will_send).toBe(4);
    expect((await send(n.id, 1, { audience: { audience_type: 'student', audience_ref: kid(3) } })).status).toBe(202);
    expect((await api.patch('admin', `/notices/${n.id}`, { title: 'x' })).status).toBe(409);
  });

  it('a phone may give the id, so that a lost answer does not make a second notice', async () => {
    const id = randomUUID(), n = await create({ id });
    expect(n.id).toBe(id);
    expect(await create({ id, title: 'Later text' })).toEqual(n); // the first one, as it is
    expect(await sql(`SELECT id FROM notices`)).toEqual([{ id }]);
    expect((await api.post('teacher', '/notices', { ...WINTER, id })).status).toBe(409); // somebody else's
    expect((await api.post('admin', '/notices', { ...WINTER, id: 'x' })).status).toBe(422);
    await sql(`UPDATE notices SET deleted_at = now() WHERE id = $1`, [id]);
    expect((await api.post('admin', '/notices', { ...WINTER, id })).status).toBe(409); // and it does not come back
  });

  it('teachers draft, and send only with can_send_notices, only their own notice, only to their sections', async () => {
    expect((await api.post('teacher', '/notices', { ...WINTER, audience_type: 'all' })).status).toBe(403);
    expect((await api.post('teacher', '/notices', { ...WINTER, audience_type: 'section', audience_ref: S.sectionB })).status).toBe(403);
    expect((await api.post('teacher', '/notices', { ...WINTER, audience_type: 'class', audience_ref: S.classId })).status).toBe(403);
    expect((await api.post('teacher', '/notices', { ...WINTER, audience_type: 'student', audience_ref: kid(1) })).status).toBe(403);
    const mine = await create({ audience_type: 'section', audience_ref: S.sectionA }, 'teacher'), theirs = await create();
    expect((await send(mine.id, 3, {}, 'teacher')).status).toBe(403);
    expect((await api.get('teacher', '/me')).body.permissions).not.toContain('notices.send_scoped');
    await canSend(true);
    expect((await api.get('teacher', '/me')).body.permissions).toEqual(expect.arrayContaining(['notices.send_scoped']));
    expect((await send(theirs.id, 4, {}, 'teacher')).status).toBe(403); expect((await api.get('teacher', `/notices/${theirs.id}`)).status).toBe(403);
    expect((await send(mine.id, 4, { audience: { audience_type: 'all' } }, 'teacher')).status).toBe(403);
    expect((await send(mine.id, 3, {}, 'teacher')).status).toBe(202);
    expect((await api.get('teacher', '/notices')).body.data.map((x: any) => x.id)).toEqual([mine.id]);
    expect((await api.get('admin', '/notices')).body.pagination.total).toBe(2); expect((await api.get('admin', '/notices?mine=true')).body.pagination.total).toBe(1); expect((await api.get('admin', '/notices?status=sent')).body.pagination.total).toBe(1);
    expect((await api.get('teacher', '/notices/history')).status).toBe(403);
    expect((await api.as(B, 'admin', 'get', `/notices/${mine.id}`)).status).toBe(404); expect((await api.as(B, 'admin', 'post', '/notices', { ...WINTER, audience_type: 'section', audience_ref: S.sectionA })).status).toBe(404);
  });

  it('shows a teacher who got the notices they wrote, only for their own children, and lets them try again', async () => {
    await canSend(true);
    const list = async () => (await api.get('teacher', '/messages/batches?kind=notice')).body.data;
    const mine = await create({ audience_type: 'section', audience_ref: S.sectionA }, 'teacher'), theirs = await create();
    await send(theirs.id, 4); // by the admin, who wrote it
    const other = (await api.get('admin', '/messages/batches')).body.data[0].id;
    expect(await list()).toEqual([]);
    expect((await api.get('teacher', `/messages/batches/${other}`)).status).toBe(404);

    fake.failFor('+923001000002', 'invalid_number');
    const { batch_id: id } = (await send(mine.id, 3, {}, 'teacher')).body; await worker.tick({ limit: 50 });
    expect(await list()).toMatchObject([{ id, total: 3, counts: { sent: 2, failed: 1 } }]);
    const b = (await api.get('teacher', `/messages/batches/${id}`)).body, failed = b.messages.find((m: any) => m.status === 'failed');
    expect(b.messages.map((m: any) => m.student_name).sort()).toEqual(['Student 1', 'Student 3', 'Student 4']); expect(JSON.stringify(b)).not.toContain('300100000');
    expect((await api.post('teacher', `/messages/${failed.id}/retry`, {})).status).toBe(200);
    expect((await api.post('teacher', `/messages/batches/${id}/cancel`, {})).status).toBe(403);

    // An admin sends the teacher's notice to everybody: the teacher sees their own children in it, and tries only these again.
    await sql(`DELETE FROM messages`);
    const all = (await send(mine.id, 4, { audience: { audience_type: 'all' } })).body.batch_id;
    await sql(`UPDATE messages SET status = 'failed', error_code = 'INVALID_NUMBER'`);
    const [foreign] = await sql(`SELECT id FROM messages WHERE student_id = $1`, [kid(4)]);
    const seen = (await api.get('teacher', `/messages/batches/${all}`)).body;
    expect(seen).toMatchObject({ total: 3, counts: { failed: 3 } }); expect(seen.messages.map((m: any) => m.id)).not.toContain(foreign.id);
    expect((await api.get('teacher', '/messages')).body.pagination.total).toBe(3);
    expect((await api.post('teacher', `/messages/${foreign.id}/retry`, {})).status).toBe(404);
    expect((await api.post('teacher', `/messages/batches/${all}/retry-failed`, {})).body).toMatchObject({ retried: 3 });
    expect((await sql(`SELECT status FROM messages WHERE id = $1`, [foreign.id]))[0].status).toBe('failed');
    await canSend(false);
    expect((await api.get('teacher', '/messages/batches')).status).toBe(403);
  });

  it('hides last session\'s pupils from their old teacher', async () => {
    await canSend(true);
    const mine = await create({ audience_type: 'section', audience_ref: S.sectionA }, 'teacher');
    const all = (await send(mine.id, 4, { audience: { audience_type: 'all' } })).body.batch_id;
    await sql(`UPDATE messages SET status = 'failed', error_code = 'INVALID_NUMBER'`);
    const [m] = await sql(`SELECT id FROM messages WHERE student_id = $1`, [kid(4)]); // now in section B, which is not theirs
    const [year] = await sql(`INSERT INTO academic_years(school_id, name, start_date, end_date) VALUES ($1, 'Last', '2025-04-01', '2026-03-31') RETURNING id`, [S.schoolId]);
    const [cls] = await sql(`INSERT INTO classes(school_id, academic_year_id, name) VALUES ($1, $2, 'Old') RETURNING id`, [S.schoolId, year.id]);
    const [old] = await sql(`INSERT INTO sections(school_id, class_id, name) VALUES ($1, $2, 'A') RETURNING id`, [S.schoolId, cls.id]);
    await sql(`INSERT INTO enrollments(school_id, student_id, section_id, academic_year_id) VALUES ($1, $2, $3, $4)`, [S.schoolId, kid(4), old.id, year.id]);
    await sql(`INSERT INTO teacher_assignments(school_id, staff_id, section_id) SELECT $1, id, $2 FROM staff_profiles WHERE school_id = $1 AND role = 'teacher'`, [S.schoolId, old.id]);
    expect((await api.get('teacher', `/students/${kid(4)}`)).status).toBe(403);
    expect((await api.get('teacher', `/messages/batches/${all}`)).body.messages.map((x: any) => x.id)).not.toContain(m.id);
    expect((await api.post('teacher', `/messages/${m.id}/retry`, {})).status).toBe(404);
  });

  it('counts a family\'s message for the child it is sent for now', async () => {
    await canSend(true);
    const mine = await create({ audience_type: 'section', audience_ref: S.sectionA }, 'teacher');
    const first = (await send(mine.id, 2, { audience: { audience_type: 'section', audience_ref: S.sectionB } })).body.batch_id; // Student 2 stands for the family
    expect((await api.post('admin', `/messages/batches/${first}/cancel`)).status).toBe(200);
    const r = (await send(mine.id, 3, { audience: { audience_type: 'section', audience_ref: S.sectionA } }, 'teacher')).body;
    expect(r).toMatchObject({ queued: 3 });
    expect((await api.get('teacher', `/messages/batches/${r.batch_id}`)).body.messages.map((x: any) => x.student_name).sort()).toEqual(['Student 1', 'Student 3', 'Student 4']);
  });

  it('keeps a history of every send with its progress', async () => {
    const n = await create({ audience_type: 'section', audience_ref: S.sectionA });
    await send(n.id, 3); await worker.tick({ limit: 50 });
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi' }).format(new Date());
    const h = (await api.get('admin', `/notices/history?from=${today}&to=${today}`)).body;
    expect(h).toMatchObject({ data: [{ notice: { id: n.id, title: 'Winter vacation' }, batch: { kind: 'notice', notice_id: n.id, section_id: S.sectionA, created_by: S.adminUserId, counts: { total: 3, sent: 3, pending: 0 } } }], pagination: { total: 1 } });
    expect((await api.get('admin', '/notices/history?to=2020-01-01')).body.data).toEqual([]);
    expect((await api.as(B, 'admin', 'get', '/notices/history')).body.data).toEqual([]);
  });
});

describe('while WhatsApp is not connected', () => {
  const connect = (on: boolean) => sql(`UPDATE whatsapp_platform_config SET phone_number_id = $1`, [on ? '1234567890' : null]);
  const approve = (on: boolean) => sql(`UPDATE whatsapp_templates SET status = $1`, [on ? 'approved' : 'draft']);
  const isOn = async (who: 'admin' | 'teacher') => (await api.get(who, '/me')).body.sending_on;
  afterEach(async () => { await connect(true); await approve(true); });

  it('refuses everything that would put a message on the queue, and says so in /me', async () => {
    await sql(`UPDATE guardians SET whatsapp_number = '+923009999991' WHERE student_id = $1`, [kid(3)]); fake.failFor('+923009999991', 'invalid_number');
    const old = await create({ audience_type: 'student', audience_ref: kid(3) }); await send(old.id, 1); await worker.tick({ limit: 50 });
    const [failed] = await sql(`SELECT id, batch_id FROM messages WHERE status = 'failed'`), n = await create();
    expect([await isOn('admin'), await isOn('teacher')]).toEqual([true, true]);

    await connect(false);
    expect([await isOn('admin'), await isOn('teacher')]).toEqual([false, false]);
    const refused = [
      await send(n.id, 4), await api.post('admin', '/messages/results/send', {}), await api.post('admin', `/diary/${n.id}/send`, {}),
      await api.post('admin', `/messages/${failed.id}/retry`), await api.post('admin', `/messages/batches/${failed.batch_id}/retry-failed`),
    ];
    for (const r of refused) { expect(r.status).toBe(409); expect(r.body.error.message).toContain('WhatsApp is not connected'); }
    expect((await api.post('teacher', '/messages/results/send', {})).status).toBe(403); // without permission that comes first
    expect((await sql(`SELECT status FROM messages`)).map((m) => m.status)).toEqual(['failed']);
    expect((await api.get('admin', `/notices/${n.id}`)).body.status).toBe('draft');
    expect((await preview(n.id)).counts.will_send).toBe(4); // looking sends nothing
    expect((await api.get('admin', '/messages/batches')).status).toBe(200);

    await connect(true);
    expect((await send(n.id, 4)).status).toBe(202);
  });

  it('stays off until Meta has approved a template', async () => {
    const n = await create(); await approve(false);
    expect(await isOn('admin')).toBe(false); expect((await send(n.id, 4)).status).toBe(409);
    await sql(`UPDATE whatsapp_templates SET status = 'approved' WHERE name = 'school_notice' AND language = 'en'`);
    expect(await isOn('admin')).toBe(true); expect((await send(n.id, 4)).status).toBe(202);
  });
});
