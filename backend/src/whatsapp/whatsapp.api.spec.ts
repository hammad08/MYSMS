import { randomUUID } from 'crypto';
import { readFileSync } from 'fs';
import request from 'supertest';
import { FakeMeta } from '../../test/fake-meta';
import { signTestToken } from '../auth/testing/tokens';
import { seedSchool, SeededSchool } from '../common/testing/fixtures';
import { createApiTestApp, TestApp } from '../common/testing/test-app';
import { SystemTx } from '../tenancy/system-tx';
import { RequestContext } from '../tenancy/request-context';
import { EnqueueItem, EnqueueService } from './enqueue.service';
import { PdfNotFoundError } from '../pdf/storage/pdf-storage';
import { MediaLoaderRegistry } from './media-loader';
import { META_CLIENT } from './meta/meta-client';
import { OutboxWorker, MAX_ATTEMPTS } from './outbox.worker';
import { PlatformConfigService } from './platform-config.service';
import { diaryVariables, noticeVariables, resultVariables } from './variables';

const TOKEN = 'EAAGsecretAccessTokenValue1234567890';
const APP_SECRET = 'app-secret-value-for-hmac-0001';
const VERIFY = 'verify-token-value-0001';
const PHONE_DIGITS = ['923001110001', '923001110002', '923001110003', '923001110004', '923001110005', '923001110006', '923001110007', '923001110008', '923001110009', '923001110010', '923001110011', '923001110012'];

let t: TestApp; let fake: FakeMeta; let A: SeededSchool; let B: SeededSchool;
let enqueue: EnqueueService; let worker: OutboxWorker; let system: SystemTx;
let phoneSeq = 0;
const out: string[] = []; const spies: jest.SpyInstance[] = [];
const sql = (q: string, p: unknown[] = []) => t.db.admin.query<any>(q, p);

const tok = (s: SeededSchool | null, role: 'admin' | 'teacher' | 'super_admin') =>
  signTestToken({ sub: role === 'admin' ? s!.adminUserId : role === 'teacher' ? s!.teacherUserId : randomUUID(), role, schoolId: s?.schoolId ?? null });
const call = async (method: 'get' | 'post' | 'put' | 'patch', s: SeededSchool | null, role: 'admin' | 'teacher' | 'super_admin', url: string, body?: object) =>
  (request(t.http) as any)[method](`/api/v1${url}`).set('Authorization', `Bearer ${await tok(s, role)}`).send(body);

/** Student with a primary guardian (consent as given). The number is unique per call unless fixed. */
async function addStudent(s: SeededSchool, o: { optIn?: boolean; number?: string | null; name?: string; stop?: boolean } = {}) {
  const id = randomUUID(); const gid = randomUUID();
  const number = o.number === undefined ? `+92300${String(2000000 + ++phoneSeq)}` : o.number;
  const optIn = o.optIn ?? true;
  await t.db.withSchool(s.schoolId, 'admin', async (tx) => {
    await tx.query(`INSERT INTO students(id, school_id, admission_no, name, gender, date_of_birth, father_name, whatsapp_number, whatsapp_opt_in) VALUES ($1,$2,$3,$4,'F','2015-01-01','Father',$5,$6)`,
      [id, s.schoolId, `ADM-${id.slice(0, 8)}`, o.name ?? `Student ${phoneSeq}`, number, optIn && !!number]);
    if (number) {
      await tx.query(`INSERT INTO guardians(id, school_id, student_id, relation, name, whatsapp_number, is_primary, whatsapp_opt_in, opt_out_source, opted_out_at) VALUES ($1,$2,$3,'father','Father',$4,true,$5,$6,$7)`,
        [gid, s.schoolId, id, number, optIn, o.stop ? 'stop_reply' : null, o.stop ? new Date() : null]);
    }
  });
  return { id, gid, number: number as string };
}

let keySeq = 0;
const noticeItem = (studentId: string, over: Partial<EnqueueItem> = {}): EnqueueItem => ({
  studentId, idempotencyKey: `key-${++keySeq}-${randomUUID()}`, templateName: 'school_notice', language: 'en',
  variables: noticeVariables({ school: 'Alpha', title: 'Meeting', text: 'Please attend.' }), ...over,
});
const asAdmin = <T>(s: SeededSchool, fn: () => Promise<T>) => new Promise<T>((resolve, reject) => {
  // Runs service code under a real request context, like a controller would (TenantTx needs the verified identity).
  const ctx = t.app.get(RequestContext);
  const auth = { userId: s.adminUserId, role: 'admin' as const, schoolId: s.schoolId, email: 'a@x.test', displayName: 'Admin' };
  ctx.runWith({ requestId: 'test', auth } as any, () => fn().then(resolve, reject));
});
const enq = (s: SeededSchool, kind: 'result' | 'notice' | 'diary', items: EnqueueItem[]) => asAdmin(s, () => enqueue.enqueue({ kind, items, label: 'test' }));
const rows = async (where = 'true', p: unknown[] = []) => (await sql(`SELECT * FROM messages WHERE ${where} ORDER BY created_at`, p)).rows;
const due = () => sql(`UPDATE messages SET next_attempt_at = now() - interval '1 second' WHERE status = 'pending'`);
const tickAll = () => worker.tick({ limit: 500 });
const reset = async () => { await sql(`DELETE FROM messages`); await sql(`DELETE FROM message_batches`); fake.reset(); };

beforeAll(async () => {
  for (const [obj, fn] of [[process.stdout, 'write'], [process.stderr, 'write'], [console, 'log'], [console, 'error'], [console, 'warn']] as const) {
    spies.push(jest.spyOn(obj as any, fn as any).mockImplementation(((...a: unknown[]) => { out.push(a.map(String).join(' ')); return true; }) as any));
  }
  fake = await FakeMeta.start();
  process.env.WHATSAPP_GRAPH_BASE_URL = fake.url;
  t = await createApiTestApp(54777, { env: { THROTTLE_DEFAULT_LIMIT: '100000', LOG_LEVEL: 'debug' } });
  A = await seedSchool(t.db, 'Alpha'); B = await seedSchool(t.db, 'Beta');
  enqueue = t.app.get(EnqueueService); worker = t.app.get(OutboxWorker); system = t.app.get(SystemTx);
  worker.pace = async () => undefined;
  // Platform configuration through the real endpoint, then the eight templates approved.
  const r = await call('put', null, 'super_admin', '/platform/whatsapp/config', { phone_number_id: '1234567890', waba_id: '9876543210', access_token: TOKEN, app_secret: APP_SECRET, verify_token: VERIFY, send_rate_per_sec: 80 });
  if (r.status !== 200) throw new Error(`config failed ${r.status} ${JSON.stringify(r.body)}`);
  await sql(`UPDATE whatsapp_templates SET status = 'approved'`);
});
afterAll(async () => { spies.forEach((s) => s.mockRestore()); await t.close(); await fake.stop(); delete process.env.WHATSAPP_GRAPH_BASE_URL; });
beforeEach(reset);

describe('platform config and templates', () => {
  it('is super admin only and never returns or stores secrets in clear', async () => {
    expect((await call('get', A, 'admin', '/platform/whatsapp/config')).status).toBe(403);
    expect((await call('put', A, 'teacher', '/platform/whatsapp/config', { access_token: 'x'.repeat(20) })).status).toBe(403);
    const g = await call('get', null, 'super_admin', '/platform/whatsapp/config');
    expect(g.status).toBe(200);
    expect(g.body).toMatchObject({ phone_number_id: '1234567890', waba_id: '9876543210', has_access_token: true, has_app_secret: true, has_verify_token: true, configured: true, send_rate_per_sec: 80 });
    const text = JSON.stringify(g.body);
    for (const s of [TOKEN, APP_SECRET, VERIFY, 'enc:v1']) expect(text).not.toContain(s);
    const put = await call('put', null, 'super_admin', '/platform/whatsapp/config', { send_rate_per_sec: 80 });
    expect(JSON.stringify(put.body)).not.toContain(TOKEN);
    expect(put.body.has_access_token).toBe(true); // an omitted secret keeps the stored one
    const stored = (await sql(`SELECT * FROM whatsapp_platform_config`)).rows[0];
    for (const col of ['access_token_enc', 'app_secret_enc', 'verify_token_enc']) expect(stored[col]).toMatch(/^enc:v1:/);
    expect(JSON.stringify(stored)).not.toContain(TOKEN);
    expect((await call('put', null, 'super_admin', '/platform/whatsapp/config', { unknown_field: 1 })).status).toBe(422);
  });

  it('lists the eight registry rows and validates variable counts and wording', async () => {
    const list = await call('get', null, 'super_admin', '/platform/whatsapp/templates');
    expect(list.body.data).toHaveLength(8);
    expect(list.body.data.map((x: any) => `${x.name}:${x.variable_count}`).filter((v: string, i: number, a: string[]) => a.indexOf(v) === i).sort())
      .toEqual(['daily_diary:5', 'result_report:7', 'school_notice:3', 'school_notice_pdf:2']);
    await sql(`DELETE FROM whatsapp_templates WHERE name = 'daily_diary' AND language = 'en'`);
    const bad = await call('post', null, 'super_admin', '/platform/whatsapp/templates', { name: 'daily_diary', language: 'en', variable_count: 4 });
    expect(bad.status).toBe(422);
    const badBody = await call('post', null, 'super_admin', '/platform/whatsapp/templates', { name: 'daily_diary', language: 'en', variable_count: 5, body: 'Hello {{1}} and {{2}}' });
    expect(badBody.status).toBe(422);
    const nl = await call('post', null, 'super_admin', '/platform/whatsapp/templates', { name: 'daily_diary', language: 'en', variable_count: 5, sample_values: ['a', 'b\nc', 'd', 'e', 'f'] });
    expect(nl.status).toBe(422);
    expect((await call('post', null, 'super_admin', '/platform/whatsapp/templates', { name: 'made_up', language: 'en', variable_count: 1 })).status).toBe(422);
    const ok = await call('post', null, 'super_admin', '/platform/whatsapp/templates', { name: 'daily_diary', language: 'en', variable_count: 5 });
    expect(ok.status).toBe(201);
    expect((await call('post', null, 'super_admin', '/platform/whatsapp/templates', { name: 'daily_diary', language: 'en', variable_count: 5 })).status).toBe(409);
    await sql(`UPDATE whatsapp_templates SET status = 'approved'`);
  });

  it('submits to Meta, then syncs the decision back', async () => {
    await sql(`UPDATE whatsapp_templates SET status = 'draft'`);
    const list = (await call('get', null, 'super_admin', '/platform/whatsapp/templates')).body.data;
    const notice = list.find((x: any) => x.name === 'school_notice' && x.language === 'en');
    const sub = await call('post', null, 'super_admin', `/platform/whatsapp/templates/${notice.id}/submit`);
    expect(sub.status).toBe(200);
    expect(sub.body.status).toBe('pending');
    const req = fake.requests.find((r) => /message_templates$/.test(r.path) && r.method === 'POST')!;
    expect(req.body.name).toBe('school_notice');
    expect(req.body.components.find((c: any) => c.type === 'BODY').text).toContain('{{3}}');
    expect(req.headers.authorization).toBe(`Bearer ${TOKEN}`);
    expect((await call('post', null, 'super_admin', `/platform/whatsapp/templates/${notice.id}/submit`)).status).toBe(409); // already pending
    fake.setTemplateStatus('school_notice', 'en', 'APPROVED');
    const sync = await call('post', null, 'super_admin', '/platform/whatsapp/templates/sync');
    expect(sync.status).toBe(200);
    expect(sync.body.data.find((x: any) => x.id === notice.id).status).toBe('approved');
    expect((await call('patch', null, 'super_admin', `/platform/whatsapp/templates/${notice.id}`, { body: 'Hi {{1}} {{2}} {{3}}' })).status).toBe(409); // approved text is locked
    await sql(`UPDATE whatsapp_templates SET status = 'approved'`);
  });
});

describe('enqueue: consent, idempotency, validation', () => {
  it('queues consented parents, skips the rest with a reason, and rejects bad variables without writing anything', async () => {
    const ok = await addStudent(A); const noConsent = await addStudent(A, { optIn: false }); const noNumber = await addStudent(A, { number: null });
    const stopped = await addStudent(A, { optIn: false, stop: true });
    const res = await enq(A, 'notice', [ok, noConsent, noNumber, stopped].map((s) => noticeItem(s.id)));
    expect(res).toMatchObject({ queued: 1, skipped: 3, duplicates: 0 });
    expect(res.items.map((i) => i.reason ?? i.status)).toEqual(['queued', 'NO_CONSENT', 'NO_NUMBER', 'OPTED_OUT']);
    const m = await rows();
    expect(m.map((r: any) => r.status)).toEqual(['pending', 'skipped', 'skipped', 'skipped']);
    expect(m.find((r: any) => r.student_id === noNumber.id).recipient_e164).toBeNull();
    const batch = (await sql(`SELECT total, skipped, duplicates FROM message_batches`)).rows[0];
    expect(batch).toMatchObject({ total: 4, skipped: 3, duplicates: 0 });

    const before = (await sql(`SELECT count(*)::int n FROM messages`)).rows[0].n;
    await expect(enq(A, 'notice', [noticeItem(ok.id), noticeItem(ok.id, { variables: ['a', 'multi\nline', 'c'] })])).rejects.toMatchObject({ status: 422 });
    await expect(enq(A, 'notice', [noticeItem(ok.id, { variables: ['only', 'two'] })])).rejects.toMatchObject({ status: 422 });
    await expect(enq(A, 'notice', [noticeItem(ok.id, { templateName: 'school_notice_pdf', variables: ['a', 'b'] })])).rejects.toMatchObject({ status: 422 }); // pdf template needs media
    await expect(enq(A, 'diary', [noticeItem(ok.id)])).rejects.toMatchObject({ status: 422 }); // wrong kind
    expect((await sql(`SELECT count(*)::int n FROM messages`)).rows[0].n).toBe(before);
  });

  it('a second identical request creates no second message and reports duplicate', async () => {
    const s = await addStudent(A);
    const item = noticeItem(s.id);
    const first = await enq(A, 'notice', [item]);
    const second = await enq(A, 'notice', [{ ...item }]);
    expect(first.queued).toBe(1);
    expect(second).toMatchObject({ queued: 0, duplicates: 1 });
    expect(second.items[0]).toMatchObject({ status: 'duplicate', message_id: first.items[0].message_id });
    expect((await rows()).length).toBe(1);
    // the same key twice inside one request
    const s2 = await addStudent(A); const dup = noticeItem(s2.id);
    expect(await enq(A, 'notice', [dup, { ...dup }])).toMatchObject({ queued: 1, duplicates: 1 });
    // the same key in another school is a different message
    const other = await addStudent(B);
    expect((await enq(B, 'notice', [{ ...item, studentId: other.id }])).queued).toBe(1);
  });

  it('revives a skipped message once consent is given, and a cancelled one on resend, but never a failed one', async () => {
    const s = await addStudent(A, { optIn: false });
    const item = noticeItem(s.id);
    expect((await enq(A, 'notice', [item])).skipped).toBe(1);
    expect((await enq(A, 'notice', [item])).skipped).toBe(1); // still no consent: same row, nothing new
    expect((await rows()).length).toBe(1);
    await sql(`UPDATE guardians SET whatsapp_opt_in = true WHERE id = $1`, [s.gid]);
    const again = await enq(A, 'notice', [item]);
    expect(again.queued).toBe(1);
    expect((await rows()).map((r: any) => r.status)).toEqual(['pending']);
    await sql(`UPDATE messages SET status = 'failed', error_code = 'INVALID_NUMBER'`);
    expect((await enq(A, 'notice', [item])).duplicates).toBe(1);
  });
});

describe('worker', () => {
  it('sends a queued message through Meta with the template, language and ordered variables', async () => {
    const s = await addStudent(A);
    const vars = resultVariables({ school: 'Alpha', term: 1, student: 'Ayesha Khan', className: '5', section: 'A', outcome: 'PASS', percentage: '78.5', language: 'ur' });
    const media = t.app.get(MediaLoaderRegistry);
    media.register({ load: async () => ({ data: Buffer.from('%PDF-1.4 fake') }) });
    await enq(A, 'result', [{ studentId: s.id, idempotencyKey: 'result-1-key', templateName: 'result_report', language: 'ur', variables: vars, media: { ref: 'schools/a/results/1.pdf', filename: 'result.pdf' } }]);
    expect(await tickAll()).toMatchObject({ claimed: 1, sent: 1 });
    const sent = fake.sentMessages();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: s.number.replace('+', ''), template: 'result_report', language: 'ur', params: vars, documentFilename: 'result.pdf' });
    expect(sent[0].params[1]).toBe('ٹرم 1'); expect(sent[0].params[5]).toBe('پاس');
    expect(fake.uploads()).toHaveLength(1);
    expect(fake.requests.every((r) => r.headers.authorization === `Bearer ${TOKEN}`)).toBe(true);
    const row = (await rows())[0];
    expect(row).toMatchObject({ status: 'sent', attempts: 1, meta_message_id: sent[0].id });
    expect(await tickAll()).toMatchObject({ claimed: 0 }); // nothing is sent twice
  });

  it('uploads a shared PDF once for many parents (diary)', async () => {
    const kids = [await addStudent(A), await addStudent(A), await addStudent(A)];
    t.app.get(MediaLoaderRegistry).register({ load: async () => ({ data: Buffer.from('%PDF diary') }) });
    await enq(A, 'diary', kids.map((k) => ({ studentId: k.id, idempotencyKey: `diary-${k.id}`, templateName: 'daily_diary', language: 'en' as const,
      variables: diaryVariables({ school: 'Alpha', student: 'S', className: '5', section: 'A', date: '12 January 2027' }), media: { ref: 'schools/a/diary/2027-01-12.pdf', filename: 'diary.pdf' } })));
    expect(await tickAll()).toMatchObject({ sent: 3 });
    expect(fake.uploads()).toHaveLength(1);
    expect(new Set(fake.sentMessages().map((m) => m.documentId)).size).toBe(1);
  });

  it('retries a temporary failure with backoff, then succeeds', async () => {
    const s = await addStudent(A);
    await enq(A, 'notice', [noticeItem(s.id)]);
    fake.failNext('server_error', 2);
    expect(await tickAll()).toMatchObject({ claimed: 1, retried: 1, sent: 0 });
    let r = (await rows())[0];
    expect(r).toMatchObject({ status: 'pending', attempts: 1, error_code: 'SERVER_ERROR' });
    expect(new Date(r.next_attempt_at).getTime()).toBeGreaterThan(Date.now() + 30_000); // backing off
    expect(await tickAll()).toMatchObject({ claimed: 0 }); // not due yet
    await due();
    expect(await tickAll()).toMatchObject({ retried: 1 });
    r = (await rows())[0];
    expect(r.attempts).toBe(2);
    const delay2 = new Date(r.next_attempt_at).getTime() - Date.now();
    expect(delay2).toBeGreaterThan(200_000); // growing delay (5 minutes after the second failure)
    await due();
    expect(await tickAll()).toMatchObject({ sent: 1 });
    r = (await rows())[0];
    expect(r).toMatchObject({ status: 'sent', attempts: 3, error_code: null });
    expect(fake.sentMessages()).toHaveLength(1);
  });

  it('gives up after the retries are used up and keeps the failure code', async () => {
    const s = await addStudent(A);
    await enq(A, 'notice', [noticeItem(s.id)]);
    fake.failNext('server_error', 10);
    for (let i = 0; i < MAX_ATTEMPTS; i++) { await due(); await tickAll(); }
    const r = (await rows())[0];
    expect(r).toMatchObject({ status: 'failed', attempts: MAX_ATTEMPTS, error_code: 'SERVER_ERROR' });
    expect(fake.sendAttempts()).toHaveLength(MAX_ATTEMPTS);
    await due(); expect((await tickAll()).claimed).toBe(0);
  });

  it('fails a permanent error at once (one call), and a manual retry after the number is fixed sends it', async () => {
    const s = await addStudent(A);
    const bad = s.number;
    fake.failFor(bad, 'invalid_number');
    const res = await enq(A, 'notice', [noticeItem(s.id)]);
    expect(await tickAll()).toMatchObject({ failed: 1 });
    expect(fake.sendAttempts()).toHaveLength(1);
    expect((await rows())[0]).toMatchObject({ status: 'failed', attempts: 1, error_code: 'INVALID_NUMBER' });
    const id = res.items[0].message_id!;
    // retry before fixing: still sent to the same bad number, fails again
    expect((await call('post', A, 'admin', `/messages/${id}/retry`)).status).toBe(200);
    expect((await call('post', A, 'admin', `/messages/${id}/retry`)).status).toBe(409); // already pending
    await tickAll();
    expect((await rows())[0].status).toBe('failed');
    // fix the number on the guardian, retry, send
    const fixed = '+923009990001';
    await sql(`UPDATE guardians SET whatsapp_number = $2 WHERE id = $1`, [s.gid, fixed]);
    expect((await call('post', A, 'admin', `/messages/${id}/retry`)).status).toBe(200);
    expect(await tickAll()).toMatchObject({ sent: 1 });
    expect(fake.sentMessages().pop()!.to).toBe(fixed.slice(1));
  });

  it('fails when the template is not approved and when no PDF loader exists', async () => {
    const s = await addStudent(A);
    await sql(`UPDATE whatsapp_templates SET status = 'pending' WHERE name = 'school_notice' AND language = 'en'`);
    await enq(A, 'notice', [noticeItem(s.id)]);
    await tickAll();
    expect((await rows())[0]).toMatchObject({ status: 'failed', error_code: 'TEMPLATE_NOT_APPROVED' });
    expect(fake.sendAttempts()).toHaveLength(0);
    await sql(`UPDATE whatsapp_templates SET status = 'approved'`);
    await reset();
    t.app.get(MediaLoaderRegistry).register(null as any);
    const s2 = await addStudent(A);
    await enq(A, 'diary', [{ studentId: s2.id, idempotencyKey: 'diary-nomedia-1', templateName: 'daily_diary', language: 'en', variables: diaryVariables({ school: 'A', student: 'S', className: '5', section: 'A', date: 'x' }), media: { ref: 'p.pdf', filename: 'd.pdf' } }]);
    await tickAll();
    expect((await rows())[0]).toMatchObject({ status: 'failed', error_code: 'MEDIA_ERROR' });
  });

  it('retries when storage is down, and fails at once when the PDF is gone', async () => {
    const media = t.app.get(MediaLoaderRegistry), s = await addStudent(A);
    const send = (key: string) => enq(A, 'diary', [{ studentId: s.id, idempotencyKey: key, templateName: 'daily_diary', language: 'en', variables: diaryVariables({ school: 'A', student: 'S', className: '5', section: 'A', date: 'x' }), media: { ref: `${key}.pdf`, filename: 'd.pdf' } }]);
    media.register({ load: async () => { throw new Error('storage unreachable'); } });
    await send('diary-outage-1');
    expect(await worker.tick()).toMatchObject({ retried: 1, failed: 0 });
    expect((await rows())[0]).toMatchObject({ status: 'pending', error_code: 'MEDIA_ERROR' });
    media.register({ load: async () => ({ data: Buffer.from('%PDF-1.4 fake') }) });
    await due(); await worker.tick();
    expect((await rows())[0].status).toBe('sent'); expect(fake.sendAttempts()).toHaveLength(1);
    media.register({ load: async () => { throw new PdfNotFoundError(); } });
    await send('diary-gone-1');
    expect(await worker.tick()).toMatchObject({ retried: 0, failed: 1 });
  });

  it('stops the pass and backs off the rest when Meta rate-limits', async () => {
    const kids = [await addStudent(A), await addStudent(A), await addStudent(A)];
    await enq(A, 'notice', kids.map((k) => noticeItem(k.id)));
    fake.failNext('rate_limit', 1);
    const r = await tickAll();
    expect(r).toMatchObject({ claimed: 3, retried: 1, released: 2, sent: 0 });
    expect(fake.sendAttempts()).toHaveLength(1); // the other two were not even tried
    const m = await rows();
    expect(m.map((x: any) => x.attempts).sort()).toEqual([0, 0, 1]); // released rows did not lose an attempt
    expect(m.every((x: any) => x.status === 'pending')).toBe(true);
  });

  it('two workers racing never send the same row', async () => {
    const kids: Awaited<ReturnType<typeof addStudent>>[] = [];
    for (let i = 0; i < 12; i++) kids.push(await addStudent(A));
    await enq(A, 'notice', kids.map((k) => noticeItem(k.id)));
    const second = new OutboxWorker(system, t.app.get(PlatformConfigService), t.app.get(MediaLoaderRegistry), t.app.get(META_CLIENT), t.cfg);
    second.pace = async () => undefined;
    const results = await Promise.all([worker.tick({ limit: 5 }), second.tick({ limit: 5 }), worker.tick({ limit: 5 }), second.tick({ limit: 5 })]);
    expect(results.reduce((n, r) => n + r.claimed, 0)).toBe(12);
    const to = fake.sentMessages().map((m) => m.to);
    expect(to).toHaveLength(12);
    expect(new Set(to).size).toBe(12);
    expect((await rows()).every((r: any) => r.status === 'sent' && r.attempts === 1)).toBe(true);
  });

  it('claims with FOR UPDATE SKIP LOCKED (a locked row is skipped, not waited on)', async () => {
    const src = readFileSync(require.resolve('./outbox.worker'), 'utf8') as string;
    expect(src).toMatch(/FOR UPDATE SKIP LOCKED/);
  });

  it('does not send when the parent withdrew consent after queueing, and never sends cancelled rows', async () => {
    const a = await addStudent(A); const b = await addStudent(A); const c = await addStudent(A);
    const res = await enq(A, 'notice', [a, b, c].map((k) => noticeItem(k.id)));
    await sql(`UPDATE guardians SET whatsapp_opt_in = false WHERE id = $1`, [a.gid]);
    expect((await call('post', A, 'admin', `/messages/${res.items[1].message_id}/cancel`)).status).toBe(200);
    expect((await call('post', A, 'admin', `/messages/${res.items[1].message_id}/cancel`)).status).toBe(409);
    await tickAll();
    expect(fake.sentMessages().map((m) => m.to)).toEqual([c.number.slice(1)]);
    expect((await rows()).map((r: any) => `${r.status}:${r.error_code ?? ''}`).sort()).toEqual(['cancelled:CANCELLED', 'cancelled:OPTED_OUT', 'sent:']);
  });

  it('cancels a whole batch, and retry-failed re-queues only the failed ones', async () => {
    const kids = [await addStudent(A), await addStudent(A), await addStudent(A)];
    const res = await enq(A, 'notice', kids.map((k) => noticeItem(k.id)));
    const cancel = await call('post', A, 'admin', `/messages/batches/${res.batch_id}/cancel`);
    expect(cancel.body).toMatchObject({ cancelled: 3 });
    await tickAll();
    expect(fake.sendAttempts()).toHaveLength(0);
    expect((await call('get', A, 'admin', `/messages/batches/${res.batch_id}`)).body).toMatchObject({ status: 'cancelled', counts: { cancelled: 3 } });

    await reset();
    const res2 = await enq(A, 'notice', kids.map((k) => noticeItem(k.id)));
    fake.failFor(kids[0].number, 'invalid_number'); fake.failFor(kids[1].number, 'invalid_number');
    await tickAll();
    fake.clearFailures();
    const retry = await call('post', A, 'admin', `/messages/batches/${res2.batch_id}/retry-failed`);
    expect(retry.body).toMatchObject({ retried: 2, not_eligible: [] });
    await tickAll();
    expect((await call('get', A, 'admin', `/messages/batches/${res2.batch_id}`)).body.counts).toMatchObject({ sent: 3, failed: 0 });
  });
});

describe('a parent never gets the same message twice', () => {
  const later = () => sql(`UPDATE messages SET next_attempt_at = now() - interval '1 second'`);
  const hook = async (h: { body: string; signature: string }) => (await request(t.http).post('/api/v1/webhooks/whatsapp').set('Content-Type', 'application/json').set('X-Hub-Signature-256', h.signature).send(h.body)).status;
  const token = () => fake.sendAttempts().at(-1)!.body.biz_opaque_callback_data as string;
  async function lostSend() {
    const s = await addStudent(A);
    const item = noticeItem(s.id);
    const res = await enq(A, 'notice', [item]);
    fake.loseNextAnswer('dropped');
    expect(await tickAll()).toMatchObject({ claimed: 1, failed: 1, retried: 0 });
    return { item, id: res.items[0].message_id!, batch: res.batch_id };
  }

  it('does not repeat a send whose answer was lost, not even through retry-failed; retrying that one message still works', async () => {
    const { id, batch } = await lostSend();
    expect((await rows())[0]).toMatchObject({ status: 'failed', error_code: 'DELIVERY_UNKNOWN' });
    await later(); await tickAll();
    const bulk = await call('post', A, 'admin', `/messages/batches/${batch}/retry-failed`);
    expect(bulk.body).toMatchObject({ retried: 0, not_eligible: [{ id }] });
    await tickAll();
    expect(fake.sendAttempts()).toHaveLength(1);
    expect((await call('post', A, 'admin', `/messages/${id}/retry`)).status).toBe(200);
    expect(await tickAll()).toMatchObject({ sent: 1 });
    expect(fake.sendAttempts()).toHaveLength(2);
  });

  it('corrects the status when the webhook shows that Meta had accepted it', async () => {
    await lostSend();
    const wamid = fake.messageId(0);
    expect(await hook(fake.statusWebhook(APP_SECRET, wamid, 'delivered', undefined, token()))).toBe(200);
    expect((await rows())[0]).toMatchObject({ status: 'delivered', meta_message_id: wamid, error_code: null });
    // an unknown or malformed token changes nothing
    const v = (await rows())[0].version;
    await hook(fake.statusWebhook(APP_SECRET, 'wamid.OTHER', 'read', undefined, randomUUID()));
    await hook(fake.statusWebhook(APP_SECRET, 'wamid.OTHER', 'read', undefined, 'not-a-token'));
    expect((await rows())[0].version).toBe(v);
  });

  it('after a crash or a database error following the send, the row is settled as unknown, not sent again', async () => {
    const s = await addStudent(A);
    await enq(A, 'notice', [noticeItem(s.id)]);
    await sql(`ALTER TABLE messages ADD CONSTRAINT test_no_sent CHECK (status <> 'sent')`);
    try { expect(await tickAll()).toMatchObject({ sent: 1, retried: 0 }); } finally { await sql(`ALTER TABLE messages DROP CONSTRAINT test_no_sent`); }
    expect((await rows())[0].status).toBe('pending');
    expect(await tickAll()).toMatchObject({ claimed: 0, unresolved: 0 }); // the lease still protects it
    await later();
    expect(await tickAll()).toMatchObject({ claimed: 0, unresolved: 1 });
    expect((await rows())[0]).toMatchObject({ status: 'failed', error_code: 'DELIVERY_UNKNOWN' });
    expect(fake.sendAttempts()).toHaveLength(1);
  });

  it('a slow worker that lost its lease does not send what another worker already sent', async () => {
    const kids = [await addStudent(A), await addStudent(A)];
    await enq(A, 'notice', kids.map((k) => noticeItem(k.id)));
    const second = new OutboxWorker(system, t.app.get(PlatformConfigService), t.app.get(MediaLoaderRegistry), t.app.get(META_CLIENT), t.cfg);
    second.pace = async () => undefined;
    worker.pace = async () => { await due(); await second.tick({ limit: 10 }); }; // the lease runs out between the two rows
    try { await tickAll(); } finally { worker.pace = async () => undefined; }
    expect(fake.sentMessages().map((m) => m.to).sort()).toEqual(kids.map((k) => k.number.slice(1)).sort());
  });

  it('a message cancelled while its send was in progress ends as unknown, and an admin can send it again', async () => {
    const s = await addStudent(A);
    const { items } = await enq(A, 'notice', [noticeItem(s.id)]);
    const id = items[0].message_id!;
    const meta = t.app.get(META_CLIENT);
    const orig = meta.sendTemplate.bind(meta);
    const spy = jest.spyOn(meta, 'sendTemplate').mockImplementationOnce(async (c: any, m: any) => {
      expect((await call('post', A, 'admin', `/messages/${id}/cancel`)).status).toBe(200);
      fake.loseNextAnswer('dropped');
      return orig(c, m);
    });
    try { await tickAll(); } finally { spy.mockRestore(); }
    expect((await rows())[0]).toMatchObject({ status: 'failed', error_code: 'DELIVERY_UNKNOWN' });
    await later(); await tickAll();
    expect(fake.sendAttempts()).toHaveLength(1);
    expect((await call('post', A, 'admin', `/messages/${id}/retry`)).status).toBe(200);
    expect(await tickAll()).toMatchObject({ sent: 1 });
  });

  it('settles a message cancelled during a send that crashed, but leaves an ordinary cancelled one alone', async () => {
    const [a, b] = [await addStudent(A), await addStudent(A)];
    await enq(A, 'notice', [noticeItem(a.id), noticeItem(b.id)]);
    await sql(`UPDATE messages SET status = 'cancelled', error_code = 'CANCELLED'`);
    await sql(`UPDATE messages SET send_started_at = now() WHERE student_id = $1`, [a.id]);
    await later();
    expect(await tickAll()).toMatchObject({ claimed: 0, unresolved: 1 });
    expect((await rows('student_id = $1', [a.id]))[0]).toMatchObject({ status: 'failed', error_code: 'DELIVERY_UNKNOWN' });
    expect((await rows('student_id = $1', [b.id]))[0]).toMatchObject({ status: 'cancelled', error_code: 'CANCELLED' });
  });

  it('does not revive a message that was cancelled while its send was in progress', async () => {
    const { item } = await lostSend();
    await sql(`UPDATE messages SET status = 'cancelled'`);
    expect((await enq(A, 'notice', [item])).duplicates).toBe(1);
  });
});

describe('message listing and tenant isolation', () => {
  it('lists with masked phones only, filters, paginates, and keeps schools apart', async () => {
    const a = await addStudent(A, { name: 'Alpha Kid' }); const b = await addStudent(B, { name: 'Beta Kid' });
    await enq(A, 'notice', [noticeItem(a.id)]); await enq(B, 'notice', [noticeItem(b.id)]);
    await tickAll();
    const list = await call('get', A, 'admin', '/messages?status=sent');
    expect(list.status).toBe(200);
    expect(list.body.pagination).toMatchObject({ total: 1, page: 1 });
    expect(list.body.data[0]).toMatchObject({ student_name: 'Alpha Kid', status: 'sent', recipient_masked: `${'*'.repeat(8)}${a.number.slice(-4)}` });
    const text = JSON.stringify(list.body);
    expect(text).not.toContain(a.number); expect(text).not.toContain(a.number.slice(1)); expect(text).not.toContain('wamid');
    expect(text).not.toContain(b.number); expect(text).not.toContain('Beta Kid');
    const batches = await call('get', A, 'admin', '/messages/batches');
    expect(batches.body.data).toHaveLength(1);
    expect(batches.body.data[0]).toMatchObject({ kind: 'notice', status: 'completed', total: 1, counts: { sent: 1 } });
    const bid = batches.body.data[0].id;
    // The same send again reaches nobody, so the list does not show it.
    const again = await enq(A, 'notice', [{ ...noticeItem(a.id), idempotencyKey: (await sql(`SELECT idempotency_key FROM messages WHERE batch_id = $1`, [bid])).rows[0].idempotency_key }]);
    expect(again).toMatchObject({ queued: 0, duplicates: 1 });
    expect((await call('get', A, 'admin', '/messages/batches')).body).toMatchObject({ data: [{ id: bid }], pagination: { total: 1 } });
    const detail = await call('get', A, 'admin', `/messages/batches/${bid}`);
    expect(detail.body.messages).toHaveLength(1);
    expect(JSON.stringify(detail.body)).not.toContain(a.number);
    // school B cannot see A's batch
    expect((await call('get', B, 'admin', `/messages/batches/${bid}`)).status).toBe(404);
    expect((await call('get', B, 'admin', '/messages?status=sent')).body.pagination.total).toBe(1);
    const aMsg = list.body.data[0].id;
    expect((await call('post', B, 'admin', `/messages/${aMsg}/cancel`)).status).toBe(404);
    // roles
    expect((await call('get', A, 'teacher', '/messages')).status).toBe(403);
    expect((await call('get', null, 'super_admin', '/messages')).status).toBe(403);
    expect((await call('get', A, 'admin', '/messages?status=bogus')).status).toBe(422);
  });
});

describe('webhook', () => {
  const post = (hook: { body: string; signature?: string }, header = hook.signature) => {
    const r = request(t.http).post('/api/v1/webhooks/whatsapp').set('Content-Type', 'application/json');
    if (header !== undefined) r.set('X-Hub-Signature-256', header);
    return r.send(hook.body);
  };
  async function sentMessage() {
    const s = await addStudent(A);
    await enq(A, 'notice', [noticeItem(s.id)]);
    await tickAll();
    return { s, id: fake.messageId(fake.sentMessages().length - 1) };
  }

  it('answers the verification handshake only for the right token', async () => {
    const ok = await request(t.http).get('/api/v1/webhooks/whatsapp').query({ 'hub.mode': 'subscribe', 'hub.verify_token': VERIFY, 'hub.challenge': 'abc123' });
    expect(ok.status).toBe(200); expect(ok.text).toBe('abc123');
    for (const q of [{ 'hub.mode': 'subscribe', 'hub.verify_token': 'wrong', 'hub.challenge': 'x' }, { 'hub.mode': 'subscribe', 'hub.challenge': 'x' }, { 'hub.mode': 'other', 'hub.verify_token': VERIFY, 'hub.challenge': 'x' }]) {
      expect((await request(t.http).get('/api/v1/webhooks/whatsapp').query(q)).status).toBe(403);
    }
  });

  it('rejects a bad, missing or wrong-secret signature before doing anything with the body', async () => {
    const { id } = await sentMessage();
    const good = fake.statusWebhook(APP_SECRET, id, 'delivered');
    const tampered = good.body.replace('delivered', 'read');
    for (const res of [
      await post({ body: good.body }, undefined),
      await post({ body: good.body }, 'sha256=' + '0'.repeat(64)),
      await post({ body: tampered }, good.signature),
      await post(fake.statusWebhook('some-other-secret', id, 'delivered')),
      await post({ body: good.body }, good.signature.replace('sha256=', '')),
      await post({ body: '{"entry":[{"changes":[{"value":{"statuses":[{"id":"x","status":"read"}]}}]}]}' }, 'garbage'),
    ]) expect(res.status).toBe(401);
    expect((await rows())[0].status).toBe('sent');
    const ok = await post(good);
    expect(ok.status).toBe(200);
    expect((await rows())[0].status).toBe('delivered');
  });

  it('rejects everything while no app secret is configured', async () => {
    const { id } = await sentMessage();
    await sql(`UPDATE whatsapp_platform_config SET app_secret_enc = NULL`);
    try { expect((await post(fake.statusWebhook(APP_SECRET, id, 'read'))).status).toBe(401); }
    finally {
      await call('put', null, 'super_admin', '/platform/whatsapp/config', { app_secret: APP_SECRET });
    }
    expect((await rows())[0].status).toBe('sent');
  });

  it('moves statuses forward only, and repeating an event changes nothing', async () => {
    const { id } = await sentMessage();
    const send = (st: 'sent' | 'delivered' | 'read' | 'failed', err?: { code: number; title: string }) => post(fake.statusWebhook(APP_SECRET, id, st, err));
    const status = async () => (await rows())[0].status;
    await send('read');                    // delivered event lost: read arrives straight after sent
    expect(await status()).toBe('read');
    expect((await rows())[0].delivered_at).not.toBeNull();
    for (const st of ['delivered', 'sent'] as const) { await send(st); expect(await status()).toBe('read'); }
    await send('failed', { code: 131026, title: 'Undeliverable' });
    expect(await status()).toBe('read');
    const v = (await rows())[0].version;
    await send('read');                    // same event again
    expect((await rows())[0].version).toBe(v);
    expect((await send('delivered')).body).toEqual({ received: true });
    // unknown id and malformed payloads are accepted and ignored
    expect((await post(fake.statusWebhook(APP_SECRET, 'wamid.UNKNOWN', 'delivered'))).status).toBe(200);
    const junk = '{"entry":"nope"}';
    expect((await post({ body: junk, signature: fake.sign(APP_SECRET, junk) })).status).toBe(200);
    const notJson = 'not json at all';
    expect((await post({ body: notJson, signature: fake.sign(APP_SECRET, notJson) })).status).toBeLessThan(500);
  });

  it('records a failed callback on a sent message and never moves a failed one forward', async () => {
    const { id } = await sentMessage();
    await post(fake.statusWebhook(APP_SECRET, id, 'failed', { code: 131026, title: 'Message undeliverable' }));
    expect((await rows())[0]).toMatchObject({ status: 'failed', error_code: 'META_131026' });
    await post(fake.statusWebhook(APP_SECRET, id, 'delivered'));
    expect((await rows())[0].status).toBe('failed');
  });

  it('a STOP that arrived while the student was being saved still holds, when choosing who gets a message and when sending', async () => {
    const a = await addStudent(A, { number: '+923007770009' }), b = await addStudent(B, { number: '+923007770009' });
    await enq(A, 'notice', [noticeItem(a.id)]); await enq(B, 'notice', [noticeItem(b.id)]);
    // The student is saved with permission although the number is on the list, for school A only.
    await sql(`INSERT INTO whatsapp_stops(school_id, whatsapp_number) VALUES ($1, '+923007770009')`, [A.schoolId]);
    await tickAll();
    expect((await rows()).map((r: any) => [r.school_id === A.schoolId, r.status, r.error_code]).sort()).toEqual([[false, 'sent', null], [true, 'cancelled', 'OPTED_OUT']]);
    expect((await enq(A, 'notice', [noticeItem(a.id)])).items[0]).toMatchObject({ status: 'skipped', reason: 'OPTED_OUT' });
  });

  it('a STOP reply opts the number out in every school, cancels queued messages and stops later sends', async () => {
    const shared = '+923007770001';
    const a = await addStudent(A, { number: shared }); const b = await addStudent(B, { number: shared }); const other = await addStudent(A);
    await enq(A, 'notice', [noticeItem(a.id), noticeItem(other.id)]); await enq(B, 'notice', [noticeItem(b.id)]);
    expect((await rows("status = 'pending'")).length).toBe(3);
    const res = await post(fake.inboundTextWebhook(APP_SECRET, shared, 'STOP'));
    expect(res.status).toBe(200);
    const g = (await sql(`SELECT whatsapp_opt_in, opt_out_source FROM guardians WHERE whatsapp_number = $1`, [shared])).rows;
    expect(g).toHaveLength(2);
    expect(g.every((x: any) => x.whatsapp_opt_in === false && x.opt_out_source === 'stop_reply')).toBe(true);
    expect((await sql(`SELECT whatsapp_opt_in FROM students WHERE whatsapp_number = $1`, [shared])).rows.every((x: any) => !x.whatsapp_opt_in)).toBe(true);
    const m = await rows();
    expect(m.filter((x: any) => x.recipient_e164 === shared).every((x: any) => x.status === 'cancelled' && x.error_code === 'OPTED_OUT')).toBe(true);
    await tickAll();
    expect(fake.sentMessages().map((x) => x.to)).toEqual([other.number.slice(1)]); // only the unrelated parent
    // later enqueue is skipped with the STOP reason
    const later = await enq(A, 'notice', [noticeItem(a.id)]);
    expect(later.items[0]).toMatchObject({ status: 'skipped', reason: 'OPTED_OUT' });
    await tickAll();
    expect(fake.sentMessages()).toHaveLength(1);
  });

  it.each(['Stop', 'stop.', ' UNSUBSCRIBE ', 'بند', 'ایقاف'])('treats %j as an opt-out', async (word) => {
    const n = `+92300888${String(1000 + ++phoneSeq)}`;
    const s = await addStudent(A, { number: n });
    expect((await post(fake.inboundTextWebhook(APP_SECRET, n, word))).status).toBe(200);
    expect((await sql(`SELECT whatsapp_opt_in FROM guardians WHERE id = $1`, [s.gid])).rows[0].whatsapp_opt_in).toBe(false);
  });

  it('ignores ordinary replies', async () => {
    const n = `+92300666${String(1000 + ++phoneSeq)}`;
    const s = await addStudent(A, { number: n });
    for (const text of ['Thank you', 'please do not stop the bus', 'stopwatch', '']) await post(fake.inboundTextWebhook(APP_SECRET, n, text));
    expect((await sql(`SELECT whatsapp_opt_in FROM guardians WHERE id = $1`, [s.gid])).rows[0].whatsapp_opt_in).toBe(true);
  });
});

describe('secrets and phone numbers stay out of logs', () => {
  it('shows no token, secret, verify token, ciphertext or full number in anything logged during this whole run', async () => {
    const s = await addStudent(A);
    await enq(A, 'notice', [noticeItem(s.id)]);
    fake.failNext('auth', 1); await tickAll();           // an auth failure echoes Meta's text; it must be scrubbed
    const joined = out.join('\n');
    expect(joined.length).toBeGreaterThan(0);            // logging was really on
    for (const secret of [TOKEN, APP_SECRET, VERIFY, 'enc:v1']) expect(joined).not.toContain(secret);
    for (const d of PHONE_DIGITS) expect(joined).not.toContain(d);
    expect(joined).not.toMatch(/\+92300\d{7}/);
    expect(joined).not.toMatch(/923\d{9}/);
    const stored = (await rows())[0];
    expect(`${stored.error_message}`).not.toContain(TOKEN);
  });
});
