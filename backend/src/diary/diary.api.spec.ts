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
import { META_CLIENT, MetaClient } from '../whatsapp/meta/meta-client';
import { OutboxWorker } from '../whatsapp/outbox.worker';

jest.setTimeout(180_000);
let t: TestApp, fake: FakeMeta, S: SeededSchool, B: SeededSchool, fx: ExamFixture, files: MemoryPdfStorage, worker: OutboxWorker;
const api = mkApi({ get http() { return t.http; } } as TestApp, () => ({ school: S, englishTeacherUserId: fx.englishTeacherUserId }));
const sql = async (q: string, p: unknown[] = []) => (await t.db.admin.query<any>(q, p)).rows;
const DAY = '2026-12-21';
const maths = (homework = 'Exercise 4.2', over: object = {}) => ({ subject_id: fx.subjMaths, homework, ...over });
const english = (homework = 'Write 5 sentences', over: object = {}) => ({ subject_id: fx.subjEnglish, homework, ...over });
const create = (lines: object[] = [maths(), english()], who: Who = 'admin', over: object = {}) => api.post(who, '/diary', { section_id: S.sectionA, date: DAY, lines, ...over });
const send = (id: string, who: Who = 'admin', body: object = {}) => api.post(who, `/diary/${id}/send`, body);
const canSend = (on: boolean) => sql(`UPDATE staff_profiles SET can_send_diary = $1 WHERE role = 'teacher'`, [on]);
const del = async (who: 'admin' | 'english', id: string) => request(t.http).delete(`/api/v1/diary/${id}`).set('Authorization',
  `Bearer ${await signTestToken({ sub: who === 'admin' ? S.adminUserId : fx.englishTeacherUserId, role: who === 'admin' ? 'admin' : 'teacher', schoolId: S.schoolId })}`);

beforeAll(async () => {
  fake = await FakeMeta.start();
  process.env.WHATSAPP_GRAPH_BASE_URL = fake.url;
  t = await createApiTestApp(54706, { env: { THROTTLE_DEFAULT_LIMIT: '100000' } });
  files = t.app.get(PDF_STORAGE); worker = t.app.get(OutboxWorker); worker.pace = async () => undefined;
  S = await seedSchool(t.db, 'Alpha'); B = await seedSchool(t.db, 'Beta');
  fx = await seedExam(t.db, S, 4);
  // Students 1 and 2 are siblings with one number.
  for (let i = 0; i < 4; i++) await sql(`INSERT INTO guardians(school_id, student_id, relation, name, whatsapp_number, is_primary, whatsapp_opt_in) VALUES ($1,$2,'father','Dad',$3,true,true)`, [S.schoolId, fx.students[i].studentId, `+92300100000${i === 1 ? 0 : i}`]);
  const cfg = await request(t.http).put('/api/v1/platform/whatsapp/config').set('Authorization', `Bearer ${await signTestToken({ sub: randomUUID(), role: 'super_admin', schoolId: null })}`)
    .send({ phone_number_id: '1234567890', waba_id: '9876543210', access_token: 'EAAtest-token-value-000001', app_secret: 'app-secret-value-00001', verify_token: 'verify-token-value-0001', send_rate_per_sec: 80 });
  if (cfg.status !== 200) throw new Error(JSON.stringify(cfg.body));
  await sql(`UPDATE whatsapp_templates SET status = 'approved'`);
});
afterAll(async () => { await t?.close(); await fake?.stop(); delete process.env.WHATSAPP_GRAPH_BASE_URL; });
beforeEach(async () => {
  for (const x of ['messages', 'message_batches', 'diary_versions', 'diary_entries']) await sql(`DELETE FROM ${x}`);
  await sql(`UPDATE guardians SET whatsapp_opt_in = true`); await sql(`UPDATE students SET preferred_language = NULL`);
  await canSend(false); files.files.clear(); fake.reset();
});

describe('writing the diary', () => {
  it('keeps one diary per section and day, in subject order, with every version', async () => {
    const r = await create([english('  Write 5 sentences  '), maths('Exercise 4.2', { notes: 'Bring a ruler', deadline: '2026-12-23' })]);
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({
      section_id: S.sectionA, section_label: 'Class of Alpha-A', date: DAY, version: 1, last_sent_version: null, created_by: S.adminUserId,
      lines: [{ subject_id: fx.subjMaths, subject_name: 'Maths', homework: 'Exercise 4.2', notes: 'Bring a ruler', deadline: '2026-12-23' }, { subject_name: 'English', homework: 'Write 5 sentences', notes: null, deadline: null }],
    });
    expect((await create()).status).toBe(409);
    const id = r.body.id, p = await api.patch('admin', `/diary/${id}`, { lines: [maths('Exercise 4.3')] });
    expect(p.body).toMatchObject({ version: 2, lines: [{ homework: 'Exercise 4.3' }] });
    expect((await api.patch('admin', `/diary/${id}`, { lines: [maths('Exercise 4.3')] })).body.version).toBe(2); // nothing changed
    expect((await api.patch('admin', `/diary/${id}`, { lines: [maths('x')], base_version: 1 })).status).toBe(409);
    const v = (await api.get('admin', `/diary/${id}/versions`)).body.data;
    expect(v.map((x: any) => [x.version, x.lines.length, x.sent_at])).toEqual([[2, 1, null], [1, 2, null]]);
    expect((await api.get('admin', `/diary?sectionId=${S.sectionA}&date=${DAY}`)).body).toMatchObject({ data: [{ id, version: 2 }], pagination: { total: 1 } });
    expect((await api.get('admin', `/diary?from=2026-12-22`)).body.data).toEqual([]);
    expect((await sql(`SELECT action FROM audit_logs WHERE entity = 'diary' AND entity_id = $1 ORDER BY created_at`, [id])).map((x) => x.action)).toEqual(['diary.create', 'diary.update']);
  });

  it('checks the date, the subjects and the lines', async () => {
    for (const [lines, over] of [
      [[]], [[maths(), maths()]], [[maths(' ')]], [[{ subject_id: randomUUID(), homework: 'x' }]], [[maths('x', { deadline: '2026-12-20' })]], [[maths('x', { deadline: '2026-02-30' })]],
      [[maths()], { date: '2027-04-01' }],
    ] as [object[], object?][]) expect((await create(lines, 'admin', over)).status).toBe(422);
    const id = (await create()).body.id;
    expect((await api.patch('admin', `/diary/${id}`, { lines: [] })).status).toBe(422);
  });

  it('lets a subject teacher change only their own subject, without losing the others', async () => {
    expect((await create([maths()], 'english')).status).toBe(403);
    const id = (await create([maths(), english()])).body.id;
    const mine = await api.patch('english', `/diary/${id}`, { lines: [english('Learn the poem')] });
    expect(mine.body.lines.map((l: any) => l.homework)).toEqual(['Exercise 4.2', 'Learn the poem']);
    expect((await api.patch('english', `/diary/${id}`, { lines: [maths(), english('Read it aloud')] })).body.lines[1].homework).toBe('Read it aloud'); // repeating Maths unchanged is fine
    expect((await api.patch('english', `/diary/${id}`, { lines: [maths('Nothing'), english()] })).status).toBe(403);
    expect((await api.patch('english', `/diary/${id}`, { lines: [] })).body.lines).toHaveLength(1);
    expect((await del('english', id)).status).toBe(403);
    expect((await api.patch('teacher', `/diary/${id}`, { lines: [maths('All mine')] })).status).toBe(200); // the whole section's teacher
  });

  it('keeps teachers to their sections and schools apart', async () => {
    expect((await create([maths()], 'teacher', { section_id: S.sectionB })).status).toBe(403);
    const b = (await create([maths()], 'admin', { section_id: S.sectionB })).body.id;
    for (const url of [`/diary/${b}`, `/diary/${b}/versions`, `/diary?sectionId=${S.sectionB}`]) expect((await api.get('teacher', url)).status).toBe(403);
    expect((await api.get('teacher', '/diary')).body.data).toEqual([]);
    expect((await api.as(B, 'admin', 'get', `/diary/${b}`)).status).toBe(404);
    expect((await api.as(B, 'admin', 'post', `/diary/${b}/send`, {})).status).toBe(404);
  });

  it('can be deleted until parents have it', async () => {
    const id = (await create()).body.id;
    expect((await del('admin', id)).status).toBe(204); expect((await api.get('admin', `/diary/${id}`)).status).toBe(404);
    const again = await create(); expect(again.status).toBe(201);
    await send(again.body.id); expect((await del('admin', again.body.id)).status).toBe(409);
  });
});

describe('sending the diary', () => {
  it('sends one message per child, siblings too, sharing one PDF per language', async () => {
    await sql(`UPDATE students SET preferred_language = 'ur' WHERE id = $1`, [fx.students[3].studentId]);
    const id = (await create()).body.id, r = await send(id);
    expect(r.status).toBe(202); expect(r.body).toEqual({ batch_id: expect.any(String), queued: 4, skipped: 0, duplicates: 0 });
    expect(files.files.size).toBe(2);
    expect((await worker.tick({ limit: 50 })).sent).toBe(4);
    const sent = fake.sentMessages();
    expect(sent.map((m) => m.params[1]).sort()).toEqual(['Student 1', 'Student 2', 'Student 3', 'Student 4']);
    expect(sent.find((m) => m.params[1] === 'Student 1')!.params).toEqual(['Alpha', 'Student 1', 'Class of Alpha', 'A', 'Monday, 21 December 2026']);
    expect(sent.find((m) => m.params[1] === 'Student 4')).toMatchObject({ language: 'ur' });
    expect(await api.get('admin', `/diary/${id}`).then((x) => x.body.last_sent_version)).toBe(1);
    expect((await send(id)).body).toMatchObject({ queued: 0, duplicates: 4 }); expect(files.files.size).toBe(2);
  });

  it('sends an edited diary as a new version, and an old one still waiting never follows it', async () => {
    const id = (await create()).body.id;
    await send(id); await sql(`UPDATE messages SET status = 'failed', error_code = 'INVALID_NUMBER' WHERE student_id = $1`, [fx.students[2].studentId]);
    const [failed] = await sql(`SELECT id FROM messages WHERE status = 'failed'`);
    await api.patch('admin', `/diary/${id}`, { lines: [maths('Corrected')] });
    expect((await send(id)).body).toMatchObject({ queued: 4, duplicates: 0 });
    expect((await sql(`SELECT count(*)::int AS n FROM messages WHERE error_code = 'REPLACED'`))[0].n).toBe(4); // the failed one too
    expect((await api.post('admin', `/messages/${failed.id}/retry`)).status).toBe(409);
    expect((await worker.tick({ limit: 50 })).sent).toBe(4);
    expect((await api.get('admin', `/diary/${id}/versions`)).body.data.every((v: any) => v.sent_at)).toBe(true);
  });

  it('edited and edited back, only parents who got the edit are sent it again; one refused mid-send is not retried', async () => {
    const id = (await create([maths()])).body.id, edit = (h: string) => api.patch('admin', `/diary/${id}`, { lines: [maths(h)] });
    await send(id); await worker.tick({ limit: 50 }); fake.reset();
    await edit('Wrong page'); await send(id, 'admin', { student_ids: [fx.students[0].studentId] });
    const meta = t.app.get<MetaClient>(META_CLIENT), real = meta.sendTemplate.bind(meta);
    const spy = jest.spyOn(meta, 'sendTemplate').mockImplementationOnce(async (...a) => {
      await edit('Exercise 4.2'); expect((await send(id)).body).toMatchObject({ queued: 1, duplicates: 3 });
      fake.failNext('server_error'); return real(...a);
    });
    await worker.tick({ limit: 50 }); spy.mockRestore();
    await sql(`UPDATE messages SET next_attempt_at = now() - interval '1 minute'`); await worker.tick({ limit: 50 });
    expect(fake.sentMessages()).toHaveLength(1); expect((await sql(`SELECT error_code FROM messages WHERE status = 'cancelled'`))).toEqual([{ error_code: 'REPLACED' }]);
    expect((await api.get('admin', `/diary/${id}`)).body).toMatchObject({ version: 3, last_sent_version: 3 });
  });

  it('edited back before the edit arrived: nobody is told the same twice, and the edit never leaves', async () => {
    const id = (await create([maths()])).body.id, edit = (h: string) => api.patch('admin', `/diary/${id}`, { lines: [maths(h)] });
    await send(id); await worker.tick({ limit: 50 }); fake.reset();
    await edit('Wrong page'); expect((await send(id)).body.queued).toBe(4);
    const [failed] = await sql(`UPDATE messages SET status = 'failed', error_code = 'INVALID_NUMBER', send_started_at = now() WHERE student_id = $1 AND status = 'pending' RETURNING id`, [fx.students[2].studentId]);
    await edit('Exercise 4.2'); const made = files.files.size;
    expect((await send(id)).body).toMatchObject({ queued: 0, duplicates: 4 }); expect(files.files.size).toBe(made);
    expect((await sql(`SELECT count(*)::int AS n FROM messages WHERE error_code = 'REPLACED'`))[0].n).toBe(4);
    expect((await api.post('admin', `/messages/${failed.id}/retry`)).status).toBe(409);
    expect((await worker.tick({ limit: 50 })).sent).toBe(0);
    await edit('Wrong page'); expect((await send(id)).body.queued).toBe(4); // a text no parent has goes out
  });

  it('sends only the version that was read, when it is named', async () => {
    const id = (await create()).body.id;
    await sql(`UPDATE diary_entries SET version = 2 WHERE id = $1`, [id]);
    await sql(`INSERT INTO diary_versions (school_id, diary_id, version, lines, edited_by) SELECT school_id, diary_id, 2, lines, edited_by FROM diary_versions WHERE diary_id = $1 AND version = 1`, [id]);
    expect((await send(id, 'admin', { version: 1 })).status).toBe(409);
    expect((await sql(`SELECT 1 FROM messages WHERE kind = 'diary' AND idempotency_key LIKE $1`, [`diary:${id}:%`])).length).toBe(0);
    expect((await send(id, 'admin', { version: 2 })).body.queued).toBe(4);
  });

  it('needs can_send_diary and an own section from a teacher', async () => {
    const a = (await create()).body.id, b = (await create([maths()], 'admin', { section_id: S.sectionB })).body.id;
    expect((await send(a, 'teacher')).status).toBe(403);
    await canSend(true);
    expect((await send(b, 'teacher')).status).toBe(403);
    expect((await send(a, 'teacher', { student_ids: [fx.students[0].studentId] })).body.queued).toBe(1);
    expect((await send(a, 'teacher', { student_ids: [randomUUID()] })).status).toBe(422);
    expect((await send(b)).status).toBe(422); // no students in it
  });

  it('shows parents without consent as skipped; sends nothing when storage is down', async () => {
    const id = (await create()).body.id;
    const put = jest.spyOn(files, 'put').mockRejectedValue(new Error('down'));
    expect((await send(id)).status).toBe(502); put.mockRestore();
    expect(await sql(`SELECT id FROM messages`)).toHaveLength(0);
    await sql(`UPDATE guardians SET whatsapp_opt_in = false`);
    expect((await send(id)).body).toMatchObject({ queued: 0, skipped: 4 }); expect(files.files.size).toBe(0);
    expect((await api.get('admin', `/diary/${id}`)).body.last_sent_version).toBeNull();
    await sql(`UPDATE guardians SET whatsapp_opt_in = true`);
    expect((await send(id)).body).toMatchObject({ queued: 4, skipped: 0 });
  });

  it('shows a teacher who got the diary of their own section', async () => {
    await canSend(true);
    const { batch_id: id } = (await send((await create()).body.id, 'teacher')).body;
    expect((await api.get('teacher', '/messages/batches?kind=diary')).body.data).toMatchObject([{ id, kind: 'diary' }]);
    expect((await api.get('teacher', `/messages/batches/${id}`)).body.messages.length).toBeGreaterThan(0);
    await sql(`UPDATE message_batches SET ref = jsonb_set(ref, '{section_id}', to_jsonb($1::text))`, [S.sectionB]);
    expect((await api.get('teacher', `/messages/batches/${id}`)).status).toBe(404); expect((await api.get('teacher', '/messages')).body.data).toEqual([]);
  });
});
