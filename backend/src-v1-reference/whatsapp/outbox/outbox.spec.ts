import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { CryptoService } from '../config/crypto.service';
import { OutboxService } from './outbox.service';
import { OutboxProcessor, resolveSendRate, workerOptions } from './outbox.processor';
import { defaultJobOptions } from './outbox.queue';
import { idempotencyKey } from './idempotency';
import { OutboxQueue, SendTemplateArgs, WhatsAppSendClient, WhatsAppSendError } from './outbox.types';

const TOKEN = 'EAAGsecretTOKENvalue1234567890';
const crypto = new CryptoService({ WHATSAPP_ENC_KEY: Buffer.alloc(32, 7).toString('base64') });
const ADMIN = { id: 'u-admin', role: 'admin' as const, name: 'A' };
const TEACHER = { id: 'u-t1', role: 'teacher' as const, name: 'T' };
const OTHER_TEACHER = { id: 'u-t2', role: 'teacher' as const, name: 'T2' };

/** In-memory Prisma double covering only what the outbox touches. */
function fakePrisma(cfg: Record<string, unknown> | null = { phone_number_id: 'pn1', waba_id: 'w1', access_token_encrypted: crypto.encrypt(TOKEN), send_rate_per_sec: 25 }) {
  const rows: any[] = [];
  const batches: any[] = [];
  const templates: any[] = [{ id: 'tpl1', name: 'result_v1', language: 'en', status: 'approved' }];
  let n = 0;
  const match = (r: any, w: any = {}) => Object.entries(w).every(([k, v]: [string, any]) => {
    if (v && typeof v === 'object' && 'in' in v) return v.in.includes(r[k]);
    return r[k] === v;
  });
  const p: any = {
    rows, batches, templates,
    $transaction: async (fn: any) => fn(p),
    messageBatch: {
      create: async ({ data }: any) => { const b = { id: `b${++n}`, created_at: new Date(), ...data }; batches.push(b); return b; },
      findUnique: async ({ where }: any) => batches.find((b) => b.id === where.id) ?? null,
    },
    messageOutbox: {
      findMany: async ({ where, skip = 0, take }: any = {}) => rows.filter((r) => match(r, where)).slice(skip, take === undefined ? undefined : skip + take),
      findUnique: async ({ where, include }: any) => {
        const r = rows.find((x) => (where.id ? x.id === where.id : x.idempotency_key === where.idempotency_key));
        return r ? { ...r, ...(include?.template ? { template: templates.find((t) => t.id === r.template_id) } : {}) } : null;
      },
      createMany: async ({ data }: any) => {
        let count = 0;
        for (const d of data) if (!rows.some((r) => r.idempotency_key === d.idempotency_key)) {
          rows.push({ id: `m${++n}`, attempts: 0, error_code: null, error_message: null, wa_message_id: null, sent_at: null, updated_at: new Date(), ...d }); count++;
        }
        return { count };
      },
      create: async ({ data }: any) => { const r = { id: `m${++n}`, attempts: 0, updated_at: new Date(), ...data }; rows.push(r); return r; },
      updateMany: async ({ where, data }: any) => {
        const hit = rows.filter((r) => match(r, where));
        for (const r of hit) for (const [k, v] of Object.entries<any>(data)) r[k] = v && typeof v === 'object' && 'increment' in v ? r[k] + v.increment : v;
        return { count: hit.length };
      },
      groupBy: async ({ where }: any) => {
        const g: Record<string, number> = {};
        rows.filter((r) => match(r, where)).forEach((r) => { g[r.status] = (g[r.status] ?? 0) + 1; });
        return Object.entries(g).map(([status, c]) => ({ status, _count: { _all: c } }));
      },
      count: async ({ where }: any) => rows.filter((r) => match(r, where)).length,
    },
    whatsappConfig: { findFirst: async () => cfg },
  };
  return p;
}

function fakeQueue() {
  const added: string[] = [];
  const q: OutboxQueue & { added: string[]; fail?: boolean } = {
    added,
    add: async (id) => { added.push(id); },
    addBulk: async (ids) => { if (q.fail) throw new Error('redis down'); added.push(...ids); },
  };
  return q;
}

class FakeClient implements WhatsAppSendClient {
  calls: SendTemplateArgs[] = [];
  script: (Error | { messageId: string })[] = [];
  async listTemplates() { return []; }
  async sendTemplate(a: SendTemplateArgs) {
    this.calls.push(a);
    const next = this.script.shift() ?? { messageId: `wamid.${this.calls.length}` };
    if (next instanceof Error) throw next;
    return next;
  }
}

const audit = () => ({ record: jest.fn(async () => undefined) });
const item = (s: string, g = 'g' + s, extra: Record<string, unknown> = {}) => ({
  studentId: s, guardianId: g, toE164: '+923001234567', templateId: 'tpl1', payload: { components: [{ type: 'body', parameters: [{ type: 'text', text: s }] }] },
  contentId: 'notice1', termOrDate: '', ...extra,
});
const meta = { createdBy: TEACHER.id, audience: { scope: 'class' } };

describe('enqueueBatch idempotency', () => {
  it('creates one row per (student, guardian) with a deterministic sha256 key', async () => {
    const db = fakePrisma(), q = fakeQueue();
    const svc = new OutboxService(db, audit() as any, q);
    const r = await svc.enqueueBatch('notice', [item('s1'), item('s2')], meta);
    expect(r.created).toBe(2);
    expect(db.rows[0].idempotency_key).toBe(idempotencyKey('notice', 'notice1', 's1', 'gs1', ''));
    expect(db.rows[0].idempotency_key).toMatch(/^[0-9a-f]{64}$/);
    expect(db.rows.every((x: any) => x.status === 'queued')).toBe(true);
    expect(q.added).toHaveLength(2);
  });

  it('a duplicate key creates no second row and is reported, not thrown', async () => {
    const db = fakePrisma(), q = fakeQueue();
    const svc = new OutboxService(db, audit() as any, q);
    await svc.enqueueBatch('notice', [item('s1')], meta);
    const again = await svc.enqueueBatch('notice', [item('s1'), item('s1'), item('s2')], meta);
    expect(db.rows).toHaveLength(2);
    expect(again.created).toBe(1);
    expect(again.skipped_duplicates).toBe(1);
    expect(again.skipped[0]).toMatchObject({ student_id: 's1', reason: 'already_sent_or_queued' });
    expect(q.added.filter((id) => id === db.rows[0].id)).toHaveLength(1);
  });

  it('explicit resend makes a new key with a counter and is audited', async () => {
    const db = fakePrisma(), q = fakeQueue(), a = audit();
    const svc = new OutboxService(db, a as any, q);
    await svc.enqueueBatch('notice', [item('s1')], meta);
    db.rows[0].status = 'sent';
    const r1: any = await svc.resend(db.rows[0].id, ADMIN);
    db.rows[1].status = 'sent';
    await svc.resend(db.rows[1].id, ADMIN);
    expect(db.rows).toHaveLength(3);
    expect(new Set(db.rows.map((x: any) => x.idempotency_key)).size).toBe(3);
    expect(db.rows[2].payload._resend.n).toBe(2);
    expect(r1.id).toBe(db.rows[1].id);
    expect(a.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'message.resend', actor: ADMIN.id }));
  });
});

describe('OutboxProcessor', () => {
  const ctx = (attempt: number) => ({ attempt, maxAttempts: 5 });
  async function setup(script: (Error | { messageId: string })[] = []) {
    const db = fakePrisma(), q = fakeQueue(), client = new FakeClient();
    client.script = script;
    const svc = new OutboxService(db, audit() as any, q);
    await svc.enqueueBatch('notice', [item('s1')], meta);
    return { db, client, proc: new OutboxProcessor(db, crypto, client), id: db.rows[0].id as string };
  }

  it('sends with the stored template and payload, stores wa_message_id', async () => {
    const { db, client, proc, id } = await setup();
    expect(await proc.process(id, ctx(1))).toBe('sent');
    expect(client.calls[0]).toMatchObject({ phoneNumberId: 'pn1', to: '923001234567', templateName: 'result_v1', language: 'en', accessToken: TOKEN });
    expect(client.calls[0].components).toEqual(db.rows[0].payload.components);
    expect(db.rows[0]).toMatchObject({ status: 'sent', wa_message_id: 'wamid.1', attempts: 1 });
  });

  it.each(['sent', 'delivered', 'read', 'failed'])('never re-sends a row that is %s', async (status) => {
    const { db, client, proc, id } = await setup();
    db.rows[0].status = status;
    expect(await proc.process(id, ctx(1))).toBe('skipped');
    expect(client.calls).toHaveLength(0);
  });

  it('a duplicate job for a row that just got sent does not send twice', async () => {
    const { client, proc, id } = await setup();
    await proc.process(id, ctx(1));
    await proc.process(id, ctx(1));
    expect(client.calls).toHaveLength(1);
  });

  it('retries a transient error (429, 5xx, network) then succeeds', async () => {
    const { db, client, proc, id } = await setup([new WhatsAppSendError('slow down', 429), new WhatsAppSendError('boom', 503), new Error('ECONNRESET')]);
    await expect(proc.process(id, ctx(1))).rejects.toThrow('slow down');
    expect(db.rows[0]).toMatchObject({ status: 'queued', error_code: 'RATE_LIMITED' });
    await expect(proc.process(id, ctx(2))).rejects.toThrow();
    await expect(proc.process(id, ctx(3))).rejects.toThrow();
    expect(await proc.process(id, ctx(4))).toBe('sent');
    expect(client.calls).toHaveLength(4);
    expect(db.rows[0]).toMatchObject({ status: 'sent', attempts: 4, error_code: null });
  });

  it('marks failed (retryable) after the last attempt', async () => {
    const { db, proc, id } = await setup([new WhatsAppSendError('down', 500)]);
    expect(await proc.process(id, ctx(5))).toBe('failed');
    expect(db.rows[0]).toMatchObject({ status: 'failed', error_code: 'SERVER_ERROR' });
  });

  it('permanent errors fail immediately without retry', async () => {
    const { db, client, proc, id } = await setup([new WhatsAppSendError('not on whatsapp', 400, 131026)]);
    expect(await proc.process(id, ctx(1))).toBe('failed');
    expect(db.rows[0]).toMatchObject({ status: 'failed', error_code: 'INVALID_NUMBER' });
    expect(client.calls).toHaveLength(1);
  });

  it('an unapproved template fails without calling the API', async () => {
    const { db, client, proc, id } = await setup();
    db.templates[0].status = 'rejected';
    expect(await proc.process(id, ctx(1))).toBe('failed');
    expect(db.rows[0].error_code).toBe('TEMPLATE_NOT_APPROVED');
    expect(client.calls).toHaveLength(0);
  });

  it('configures retries as 5 attempts with exponential backoff', () => {
    expect(defaultJobOptions).toMatchObject({ attempts: 5, backoff: { type: 'exponential' } });
  });

  it('reads the rate limiter from whatsapp_config, falling back to env then 10', async () => {
    expect(await resolveSendRate(fakePrisma(), {})).toBe(25);
    expect(workerOptions(25).limiter).toEqual({ max: 25, duration: 1000 });
    const noCfg = fakePrisma(null);
    expect(await resolveSendRate(noCfg, { WHATSAPP_RATE_PER_SEC: '7' })).toBe(7);
    expect(await resolveSendRate(noCfg, {})).toBe(10);
  });

  it('keeps the access token out of job data, logs, errors and audit payloads', async () => {
    const lines: string[] = [];
    const spies = (['log', 'warn', 'error', 'debug', 'verbose'] as const).map((m) => jest.spyOn(Logger.prototype, m).mockImplementation((...a: any[]) => { lines.push(a.join(' ')); }));
    const db = fakePrisma(), q = fakeQueue(), a = audit(), client = new FakeClient();
    client.script = [new WhatsAppSendError(`Invalid Bearer ${TOKEN} rejected ${TOKEN}`, 400)];
    const svc = new OutboxService(db, a as any, q);
    await svc.enqueueBatch('notice', [item('s1')], meta);
    const proc = new OutboxProcessor(db, crypto, client);
    await proc.process(db.rows[0].id, ctx(1));
    db.rows[0].status = 'failed';
    await svc.retryMessage(db.rows[0].id, ADMIN).catch(() => undefined);
    spies.forEach((s) => s.mockRestore());
    // job data is the row id only
    expect(q.added.every((x) => /^m\d+$/.test(x))).toBe(true);
    const everything = JSON.stringify([q.added, lines, db.rows, (a.record as jest.Mock).mock.calls]);
    expect(everything).not.toContain(TOKEN);
    expect(db.rows[0].error_message).toContain('[redacted]');
  });
});

describe('batch reads and retry', () => {
  async function setup() {
    const db = fakePrisma(), q = fakeQueue(), a = audit();
    const svc = new OutboxService(db, a as any, q);
    const r = await svc.enqueueBatch('notice', ['s1', 's2', 's3', 's4', 's5', 's6'].map((s) => item(s)), meta);
    const st: [string, string | null][] = [['sent', null], ['delivered', null], ['read', null], ['failed', 'INVALID_NUMBER'], ['failed', 'SERVER_ERROR'], ['failed', 'TEMPLATE_NOT_APPROVED']];
    st.forEach(([s, c], i) => { db.rows[i].status = s; db.rows[i].error_code = c; });
    q.added.length = 0;
    return { db, q, svc, batchId: r.batch_id, a };
  }

  it('returns per-status counts and paginates messages', async () => {
    const { svc, batchId } = await setup();
    const b: any = await svc.getBatch(batchId, TEACHER);
    expect(b.counts).toEqual({ total: 6, pending: 0, queued: 0, sent: 1, delivered: 1, read: 1, failed: 3 });
    const p: any = await svc.listMessages(batchId, TEACHER, { page: 2, page_size: 4 });
    expect(p.data).toHaveLength(2);
    expect(p.meta).toEqual({ page: 2, page_size: 4, total: 6 });
    const f: any = await svc.listMessages(batchId, TEACHER, { status: 'failed' });
    expect(f.meta.total).toBe(3);
    expect(f.data.map((m: any) => m.retryable).sort()).toEqual([false, false, true]);
  });

  it('teachers read only their own batches; admins read all', async () => {
    const { svc, batchId } = await setup();
    await expect(svc.getBatch(batchId, OTHER_TEACHER)).rejects.toMatchObject({ status: 403 });
    await expect(svc.listMessages(batchId, OTHER_TEACHER, {})).rejects.toMatchObject({ status: 403 });
    await expect(svc.getBatch(batchId, ADMIN)).resolves.toBeDefined();
    await expect(svc.getBatch('nope', ADMIN)).rejects.toMatchObject({ status: 404 });
  });

  it('batch retry re-queues only retryable failed rows', async () => {
    const { svc, db, q, batchId } = await setup();
    await svc.retryBatch(batchId, TEACHER);
    expect(q.added).toEqual([db.rows[4].id]);
    expect(db.rows.map((r: any) => r.status)).toEqual(['sent', 'delivered', 'read', 'failed', 'queued', 'failed']);
  });

  it('message retry refuses non-failed and non-retryable rows', async () => {
    const { svc, db, q } = await setup();
    await expect(svc.retryMessage(db.rows[0].id, ADMIN)).rejects.toMatchObject({ status: 409 });
    await expect(svc.retryMessage(db.rows[3].id, ADMIN)).rejects.toMatchObject({ status: 409 });
    expect(q.added).toHaveLength(0);
    await svc.retryMessage(db.rows[4].id, ADMIN);
    expect(q.added).toEqual([db.rows[4].id]);
  });

  it('reverts rows to failed when the queue is unavailable', async () => {
    const { svc, db, q, batchId } = await setup();
    q.fail = true;
    await svc.retryBatch(batchId, ADMIN);
    expect(db.rows[4].status).toBe('failed');
  });
});
