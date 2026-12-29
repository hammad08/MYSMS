import { randomUUID } from 'crypto';
import { PDFDocument } from 'pdf-lib';
import { FakeMeta } from '../../../test/fake-meta';
import { seedSchool, SeededSchool } from '../../common/testing/fixtures';
import { createApiTestApp, TestApp } from '../../common/testing/test-app';
import { mkApi } from '../../exams/testing/api-helpers';
import { ExamFixture, seedExam } from '../../exams/testing/fixtures';
import { PDF_STORAGE } from '../../pdf/storage/pdf-storage';
import { MemoryPdfStorage } from '../../pdf/storage/memory-storage';
import { META_CLIENT, MetaClient } from '../../whatsapp/meta/meta-client';
import { OutboxWorker } from '../../whatsapp/outbox.worker';

jest.setTimeout(180_000);
const N = 30;
let t: TestApp, fake: FakeMeta, S: SeededSchool, B: SeededSchool, fx: ExamFixture, files: MemoryPdfStorage, worker: OutboxWorker;
const api = mkApi({ get http() { return t.http; } } as TestApp, () => ({ school: S, englishTeacherUserId: fx.englishTeacherUserId }));
const sql = async (q: string, p: unknown[] = []) => (await t.db.admin.query<any>(q, p)).rows;
const kid = (i: number) => fx.students[i].studentId;
const phone = (i: number) => `+92300${1000001 + i}`;
const body = (over: object = {}) => ({ session_id: fx.yearId, section_id: S.sectionA, term_no: 1, ...over });
const preview = async (over: object = {}) => (await api.post('admin', '/messages/results/preview', body(over))).body;
const send = (over: object = {}) => api.post('admin', '/messages/results/send', body({ confirm_lock: true, ...over }));
const messages = () => sql(`SELECT m.*, s.name FROM messages m JOIN students s ON s.id = m.student_id ORDER BY m.created_at, s.name`);
const mark = (i: number, cs: string, term: number, obtained: number) => sql(
  `INSERT INTO marks(school_id, enrollment_id, class_subject_id, term_no, obtained, is_absent) VALUES ($1,$2,$3,$4,$5,false)`, [S.schoolId, fx.students[i].enrollmentId, cs, term, obtained]);
const titleOf = async (ref: string) => (await PDFDocument.load(await files.get(ref))).getTitle();

beforeAll(async () => {
  fake = await FakeMeta.start();
  process.env.WHATSAPP_GRAPH_BASE_URL = fake.url;
  t = await createApiTestApp(54705, { env: { THROTTLE_DEFAULT_LIMIT: '100000' } });
  files = t.app.get(PDF_STORAGE); worker = t.app.get(OutboxWorker); worker.pace = async () => undefined;
  S = await seedSchool(t.db, 'Alpha'); B = await seedSchool(t.db, 'Beta');
  fx = await seedExam(t.db, S, N, { maxAll: '100' });
  await sql(`INSERT INTO school_settings(school_id) VALUES ($1) ON CONFLICT DO NOTHING`, [S.schoolId]);
  for (let i = 0; i < N; i++) {
    // Students 1 and 2 are siblings with one number.
    await sql(`INSERT INTO guardians(school_id, student_id, relation, name, whatsapp_number, is_primary, whatsapp_opt_in) VALUES ($1,$2,'father','Dad',$3,true,true)`, [S.schoolId, kid(i), phone(i === 1 ? 0 : i)]);
    for (const term of [1, 2, 3]) { await mark(i, fx.csMaths, term, 40 + i); await mark(i, fx.csEnglish, term, 50 + i); }
  }
  const admin = await api.as(S, 'admin', 'get', '/me'); if (admin.status !== 200) throw new Error('setup');
  const { signTestToken } = await import('../../auth/testing/tokens');
  const request = (await import('supertest')).default;
  const cfg = await request(t.http).put('/api/v1/platform/whatsapp/config').set('Authorization', `Bearer ${await signTestToken({ sub: randomUUID(), role: 'super_admin', schoolId: null })}`)
    .send({ phone_number_id: '1234567890', waba_id: '9876543210', access_token: 'EAAtest-token-value-000001', app_secret: 'app-secret-value-00001', verify_token: 'verify-token-value-0001', send_rate_per_sec: 80 });
  if (cfg.status !== 200) throw new Error(JSON.stringify(cfg.body));
  await sql(`UPDATE whatsapp_templates SET status = 'approved'`);
});
afterAll(async () => { await t?.close(); await fake?.stop(); delete process.env.WHATSAPP_GRAPH_BASE_URL; });
beforeEach(async () => {
  for (const x of ['messages', 'message_batches', 'result_publications']) await sql(`DELETE FROM ${x}`);
  await sql(`UPDATE guardians SET whatsapp_opt_in = true, opt_out_source = NULL, opted_out_at = NULL`);
  files.files.clear(); fake.reset();
});

describe('sending results', () => {
  it('sends each of 30 children one message with only their own result, siblings separately', async () => {
    const p = await preview();
    expect(p).toMatchObject({ locked: false, will_lock_on_send: true, counts: { total: N, selectable: N, blocked: 0, en: N, ur: 0 } });
    expect(p.recipients[0]).toMatchObject({ result_status: 'complete', outcome: 'PASS', percentage: '45.00', selectable: true, blockers: [], last_status: null });
    expect(JSON.stringify(p)).not.toContain(phone(0).slice(1));

    const r = await send();
    expect(r.status).toBe(202); expect(r.body).toEqual({ batch_id: expect.any(String), queued: N, skipped: 0, duplicates: 0 });
    expect((await preview()).locked).toBe(true);
    expect((await worker.tick({ limit: 500 })).sent).toBe(N);

    const sent = fake.sentMessages(), rows = await messages();
    expect(sent).toHaveLength(N); expect(rows).toHaveLength(N);
    expect(new Set(sent.map((m) => m.documentId)).size).toBe(N); // no two parents share a file
    expect(new Set(sent.map((m) => m.params[2])).size).toBe(N);
    for (let i = 0; i < N; i++) {
      const name = `Student ${i + 1}`, row = rows.find((x) => x.student_id === kid(i)), msg = sent.find((m) => m.params[2] === name)!;
      expect(msg.to.replace('+', '')).toBe(phone(i === 1 ? 0 : i).slice(1));
      expect(msg.params).toEqual(['Alpha', 'Term 1', name, 'Class of Alpha', 'A', 'PASS', `${45 + i}.00%`]);
      expect(msg.documentId).toBe(row.media_id);
      expect(await titleOf(row.media_ref)).toBe(`${name}, term 1`);
    }
    expect(sent.filter((m) => m.to.replace('+', '') === phone(0).slice(1)).map((m) => m.params[2]).sort()).toEqual(['Student 1', 'Student 2']);
    const [log] = await sql(`SELECT after FROM audit_logs WHERE action = 'results.send'`);
    expect(log.after).toMatchObject({ queued: N, published_now: true }); expect(JSON.stringify(log)).not.toContain('300100');
  });

  it('a second tap, or two admins at once, sends nothing twice', async () => {
    const [a, b] = await Promise.all([send(), send()]);
    expect([a.body.queued, b.body.queued].sort((x, y) => x - y)).toEqual([0, N]);
    const made = files.files.size, c = await send();
    expect(c.body).toMatchObject({ queued: 0, duplicates: N }); expect(files.files.size).toBe(made); // and draws nothing again
    expect(await messages()).toHaveLength(N);
  });

  it('lists parents who cannot be messaged as skipped with the reason, and sends once they agree', async () => {
    await sql(`UPDATE guardians SET whatsapp_opt_in = false WHERE student_id = $1`, [kid(2)]);
    await sql(`UPDATE guardians SET whatsapp_opt_in = false, opt_out_source = 'stop_reply', opted_out_at = now() WHERE student_id = $1`, [kid(3)]);
    const p = await preview();
    expect(p.recipients[2]).toMatchObject({ selectable: false, blockers: ['no_consent'] }); expect(p.recipients[3].blockers).toEqual(['opted_out_stop']);
    expect((await send()).body).toMatchObject({ queued: N - 2, skipped: 2 });
    expect((await messages()).filter((m) => m.status === 'skipped').map((m) => m.error_code).sort()).toEqual(['NO_CONSENT', 'OPTED_OUT']);
    await sql(`UPDATE guardians SET whatsapp_opt_in = true WHERE student_id = $1`, [kid(2)]);
    expect((await send({ student_ids: [kid(2)] })).body).toMatchObject({ queued: 1, skipped: 0, duplicates: 0 });
    expect(await titleOf((await messages()).find((m) => m.student_id === kid(2)).media_ref)).toBe('Student 3, term 1');
  });

  it('needs the lock confirmed and every mark entered', async () => {
    expect((await send({ confirm_lock: false })).status).toBe(409);
    await sql(`UPDATE marks SET deleted_at = now() WHERE enrollment_id = $1 AND class_subject_id = $2 AND term_no = 1`, [fx.students[4].enrollmentId, fx.csMaths]);
    try {
      const p = await preview();
      expect(p.counts.selectable).toBe(0);
      expect(p.recipients[4]).toMatchObject({ result_status: 'incomplete', outcome: 'n/a', percentage: null, blockers: ['incomplete_marks'] }); expect(p.recipients[0].blockers).toEqual(['section_incomplete']);
      for (const over of [{}, { student_ids: [kid(0)] }, { student_ids: [kid(4)] }]) { const r = await send(over); expect([r.status, r.body.error.code]).toEqual([422, 'incomplete_results']); }
      expect(await messages()).toHaveLength(0); expect((await preview()).locked).toBe(false);
    } finally { await sql(`UPDATE marks SET deleted_at = NULL`); }
  });

  const unpublish = (term_no = 1) => api.post('admin', '/exams/unpublish', { section_id: S.sectionA, term_no, reason: 'Wrong marks for one child' });
  const setMark = (i: number, obtained: number, term = 1) => sql(`UPDATE marks SET obtained = $1 WHERE enrollment_id = $2 AND class_subject_id = $3 AND term_no = $4`, [obtained, fx.students[i].enrollmentId, fx.csMaths, term]);

  const restore = async (i: number, obtained: number) => { await sql(`DELETE FROM result_publications`); await setMark(i, obtained); };

  it('after a correction only the corrected child is sent again', async () => {
    await send(); await worker.tick({ limit: 500 }); fake.reset();
    await unpublish(); await setMark(4, 99);
    try {
      const p = await preview();
      expect(p.counts).toMatchObject({ total: N, selectable: 1, already_sent: N - 1 });
      expect(p.recipients[4]).toMatchObject({ selectable: true, blockers: [], last_status: 'sent', previous_send: 'different' });
      expect(p.recipients[0]).toMatchObject({ selectable: false, blockers: ['already_sent'], last_status: 'sent', previous_send: 'same' });
      const made = files.files.size;
      expect((await send()).body).toMatchObject({ queued: 1, duplicates: N - 1 }); expect(files.files.size).toBe(made + 1);
      await worker.tick({ limit: 500 });
      expect(fake.sentMessages().map((m) => m.params[2])).toEqual(['Student 5']);
      // Corrected back: the parent holds the wrong one now, so the first result goes out once more.
      await unpublish(); await setMark(4, 44);
      expect((await send()).body).toMatchObject({ queued: 1, duplicates: N - 1 });
    } finally { await restore(4, 44); }
  });

  it('withdrawn results that had not reached a parent never leave, and go out again after publishing', async () => {
    await send();
    await sql(`UPDATE messages SET status = 'failed', error_code = 'INVALID_NUMBER' WHERE student_id = $1`, [kid(5)]);
    await unpublish();
    expect((await sql(`SELECT count(*)::int AS n FROM messages WHERE status = 'cancelled' AND error_code = 'RESULT_WITHDRAWN'`))[0].n).toBe(N);
    const old = (await messages()).find((m) => m.student_id === kid(5));
    expect((await api.post('admin', `/messages/${old.id}/retry`)).status).toBe(409);
    expect((await worker.tick({ limit: 500 })).sent).toBe(0);
    expect((await send()).body).toMatchObject({ queued: N, duplicates: 0 });
    expect((await worker.tick({ limit: 500 })).sent).toBe(N);
  });

  it('a result withdrawn during its send is not tried again when WhatsApp refuses it', async () => {
    await send({ student_ids: [kid(0)] });
    const meta = t.app.get<MetaClient>(META_CLIENT), real = meta.sendTemplate.bind(meta);
    const spy = jest.spyOn(meta, 'sendTemplate').mockImplementationOnce(async (...a) => { await unpublish(); fake.failNext('server_error'); return real(...a); });
    await worker.tick({ limit: 500 }); spy.mockRestore();
    await sql(`UPDATE messages SET next_attempt_at = now() - interval '1 minute'`);
    expect((await worker.tick({ limit: 500 })).claimed).toBe(0); expect(fake.sentMessages()).toHaveLength(0);
    expect((await messages())[0]).toMatchObject({ status: 'cancelled', error_code: 'RESULT_WITHDRAWN' });
  });

  it('a send that failed can still be retried after publishing the same result again', async () => {
    await send({ student_ids: [kid(0)] });
    await sql(`UPDATE messages SET status = 'failed', error_code = 'DELIVERY_UNKNOWN', send_started_at = now()`);
    const [m] = await messages();
    await unpublish(); expect((await api.post('admin', `/messages/${m.id}/retry`)).status).toBe(409);
    expect((await send({ student_ids: [kid(0)] })).body).toMatchObject({ queued: 0, duplicates: 1 }); // may have arrived, so only a person repeats it
    expect((await api.post('admin', `/messages/${m.id}/retry`)).status).toBe(200);
  });

  it('renaming or reordering a subject sends nothing again; a failed message asks for a retry', async () => {
    await send(); await sql(`UPDATE messages SET status = 'failed', error_code = 'INVALID_NUMBER' WHERE student_id = $1`, [kid(3)]);
    await sql(`UPDATE subjects SET name = 'Mathematics' WHERE id = $1`, [fx.subjMaths]); await sql(`UPDATE class_subjects SET display_order = 9 WHERE id = $1`, [fx.csMaths]);
    try {
      const p = await preview();
      expect(p.counts).toMatchObject({ selectable: 0, already_sent: N - 1 });
      expect(p.recipients[3]).toMatchObject({ blockers: ['send_failed'], last_status: 'failed', previous_send: 'same' });
      expect((await api.post('admin', `/messages/${p.recipients[3].last_message_id}/retry`)).status).toBe(200);
    } finally { await sql(`UPDATE subjects SET name = 'Maths' WHERE id = $1`, [fx.subjMaths]); await sql(`UPDATE class_subjects SET display_order = 1 WHERE id = $1`, [fx.csMaths]); }
  });

  it('a child who changes section is not sent the same result twice, and gets only the newer one', async () => {
    const move = (section: string) => sql(`UPDATE enrollments SET section_id = $1 WHERE id = $2`, [section, fx.students[7].enrollmentId]);
    await send(); await sql(`DELETE FROM messages WHERE student_id <> $1`, [kid(7)]);
    await move(S.sectionB);
    try {
      const inB = { section_id: S.sectionB };
      expect((await preview(inB)).recipients[0].previous_send).toBe('same');
      expect((await send(inB)).body).toMatchObject({ queued: 0, duplicates: 1 });
      await api.post('admin', '/exams/unpublish', { ...inB, term_no: 1, reason: 'Wrong marks' }); await setMark(7, 90);
      expect((await send(inB)).body.queued).toBe(1);
      await worker.tick({ limit: 500 });
      expect(fake.sentMessages().map((m) => m.params[6])).toEqual(['73.50%']); // the one still waiting from section A was replaced
    } finally { await move(S.sectionA); await restore(7, 47); }
  });

  it('Term 3 locks the terms it adds up, so it never goes out with old marks', async () => {
    await send({ term_no: 3, student_ids: [kid(0)] });
    for (const term of [1, 2, 3]) expect((await preview({ term_no: term })).locked).toBe(true);
    const r = await unpublish(1); expect(r.status).toBe(409); expect(r.body.error.message).toContain('Term 3');
    await unpublish(3); expect((await unpublish(1)).status).toBeLessThan(300); await setMark(0, 100);
    try {
      expect((await send({ term_no: 3, student_ids: [kid(0)] })).body.queued).toBe(1);
      await worker.tick({ limit: 500 });
      expect(fake.sentMessages().map((m) => m.params[6])).toEqual(['55.00%']);
    } finally { await restore(0, 40); }
  });

  it('sends the three-term result for Term 3, in Urdu where the family prefers it', async () => {
    await sql(`UPDATE marks SET obtained = 10 WHERE enrollment_id = $1 AND term_no = 1`, [fx.students[6].enrollmentId]);
    await sql(`UPDATE students SET preferred_language = 'ur' WHERE id = $1`, [kid(6)]);
    const p = await preview({ term_no: 3 });
    expect(p.recipients[6]).toMatchObject({ language: 'ur', percentage: '37.33', outcome: 'PASS' }); expect(p.counts).toMatchObject({ en: N - 1, ur: 1 });
    expect((await send({ term_no: 3, student_ids: [kid(6)] })).body.queued).toBe(1);
    await worker.tick({ limit: 500 });
    expect(fake.sentMessages()).toMatchObject([{ language: 'ur', params: ['Alpha', 'ٹرم 3', 'Student 7', 'Class of Alpha', 'A', 'پاس', '37.33%'] }]);
  });

  it('when storage is down nothing is published or queued; a lost PDF is made again by sending again', async () => {
    const put = jest.spyOn(files, 'put').mockRejectedValue(new Error('down'));
    expect((await send()).status).toBe(502); put.mockRestore();
    expect(await messages()).toHaveLength(0); expect((await preview()).locked).toBe(false);
    await send({ student_ids: [kid(0)] });
    files.files.clear();
    expect((await worker.tick({ limit: 500 })).failed).toBe(1);
    expect((await send({ student_ids: [kid(0)] })).body.queued).toBe(1);
    expect((await worker.tick({ limit: 500 })).sent).toBe(1);
  });

  it('a teacher sends results only when allowed, only for their own section, and cannot unlock them', async () => {
    const allow = (on: boolean) => sql(`UPDATE staff_profiles SET can_send_results = $1, can_send_diary = true, can_send_notices = true WHERE role = 'teacher' AND school_id = $2`, [on, S.schoolId]);
    const go = (who: 'teacher' | 'admin', over: object = {}) => api.post(who, '/messages/results/send', body({ confirm_lock: true, ...over }));
    // The diary and notices alone are not enough, for anything about results.
    await allow(false);
    expect((await go('teacher')).status).toBe(403);
    expect(await sql(`SELECT 1 FROM result_publications`)).toEqual([]);

    await allow(true);
    for (const path of ['preview', 'send']) expect((await api.post('teacher', `/messages/results/${path}`, body({ section_id: S.sectionB, confirm_lock: path === 'send' ? true : undefined }))).status).toBe(403);
    expect((await api.post('teacher', '/messages/results/preview', body())).body.counts.selectable).toBe(N);
    expect((await api.post('teacher', '/messages/results/send', body())).status).toBe(422); // the lock must be confirmed
    const r = await go('teacher');
    expect(r.body).toMatchObject({ queued: N, duplicates: 0 });
    expect((await go('admin')).body).toMatchObject({ queued: 0, duplicates: N });
    expect((await api.post('teacher', '/exams/unpublish', { section_id: S.sectionA, term_no: 1, reason: 'Wrong marks' })).status).toBe(403);
    expect(await sql(`SELECT 1 FROM result_publications`)).toHaveLength(1);

    // They follow and retry their own batch.
    await sql(`UPDATE messages SET status = 'failed', error_code = 'INVALID_NUMBER' WHERE student_id = $1`, [kid(0)]);
    expect((await api.get('teacher', `/messages/batches/${r.body.batch_id}`)).body.id).toBe(r.body.batch_id);
    const failed = (await api.get('teacher', `/messages?batchId=${r.body.batch_id}&status=failed`)).body;
    expect(failed.pagination.total).toBe(1); expect(JSON.stringify(failed)).not.toContain(phone(0).slice(1));
    expect((await api.post('teacher', `/messages/${failed.data[0].id}/retry`, {})).status).toBeLessThan(300);
    expect((await api.post('teacher', `/messages/${failed.data[0].id}/cancel`, {})).status).toBe(403);
    await sql(`UPDATE messages SET status = 'failed' WHERE student_id = $1`, [kid(0)]);
    expect((await api.post('teacher', `/messages/batches/${r.body.batch_id}/retry-failed`, {})).status).toBeLessThan(300);

    // The batch of another section, or another kind of message, looks as if it did not exist.
    const [m] = await sql(`SELECT id FROM messages WHERE student_id = $1`, [kid(1)]);
    const hidden = async () => {
      expect((await api.get('teacher', '/messages/batches')).body.data).toEqual([]);
      expect((await api.get('teacher', `/messages/batches/${r.body.batch_id}`)).status).toBe(404);
      expect((await api.post('teacher', `/messages/batches/${r.body.batch_id}/retry-failed`, {})).status).toBe(404);
    };
    await sql(`UPDATE enrollments SET section_id = $1`, [S.sectionB]);
    await sql(`UPDATE message_batches SET ref = jsonb_set(ref, '{section_id}', to_jsonb($1::text))`, [S.sectionB]);
    await hidden();
    expect((await api.get('teacher', '/messages')).body.data).toEqual([]);
    expect((await api.post('teacher', `/messages/${m.id}/retry`, {})).status).toBe(404);
    await sql(`UPDATE enrollments SET section_id = $1`, [S.sectionA]);
    expect((await api.get('teacher', '/messages')).body.pagination.total).toBe(N); // children who moved to them since
    await sql(`UPDATE message_batches SET ref = jsonb_set(ref, '{section_id}', to_jsonb($1::text))`, [S.sectionA]);
    // The second send reached nobody new, so it is not in the list.
    expect((await api.get('teacher', '/messages/batches')).body.data).toHaveLength(1);
    // With the diary and notices alone, results stay out of sight.
    await allow(false); await hidden();
    expect((await api.get('teacher', '/messages')).body.data).toEqual([]);
    expect((await api.post('teacher', `/messages/${m.id}/retry`, {})).status).toBe(404);
    await sql(`UPDATE staff_profiles SET can_send_diary = false, can_send_notices = false`);
    for (const path of ['/messages', '/messages/batches', `/messages/batches/${r.body.batch_id}`]) expect((await api.get('teacher', path)).status).toBe(403);
    await allow(true); await sql(`UPDATE staff_profiles SET can_send_diary = false`);
    await sql(`ALTER TABLE message_batches DISABLE TRIGGER ALL`);
    await sql(`UPDATE message_batches SET kind = 'diary'`); await hidden();
    await sql(`ALTER TABLE message_batches ENABLE TRIGGER ALL`);
  });

  it('is for the staff of the school only', async () => {
    for (const path of ['preview', 'send']) {
      expect((await api.as(B, 'admin', 'post', `/messages/results/${path}`, body({ ...(path === 'send' ? { confirm_lock: true } : {}) }))).status).toBe(404);
    }
    expect((await send({ session_id: randomUUID() })).status).toBe(422);
    expect((await send({ student_ids: [randomUUID()] })).status).toBe(422);
    expect((await send({ student_ids: [] })).status).toBe(422);
  });
});
