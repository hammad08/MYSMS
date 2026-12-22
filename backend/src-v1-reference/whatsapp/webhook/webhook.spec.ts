import 'reflect-metadata';
import { ExecutionContext, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { WebhookAuthService } from './webhook.config';
import { WebhookSignatureGuard } from './webhook.guard';
import { WebhookService } from './webhook.service';
import { WebhookController } from './webhook.controller';
import { computeSignature } from './webhook.signature';
import { makeParseErrorHandler } from './webhook.module';

const SECRET = 'app-secret-value';
const VERIFY = 'verify-token-value';
const fakeCrypto: any = { decrypt: (v: string) => v.replace(/^enc:/, '') };

function makePrisma(rows: any[]) {
  return {
    whatsappConfig: { findFirst: jest.fn(async () => ({ webhook_secret_encrypted: `enc:${SECRET}`, verify_token: `enc:${VERIFY}` })) },
    messageOutbox: {
      updateMany: jest.fn(async ({ where, data }: any) => {
        const m = rows.filter((r) => r.wa_message_id === where.wa_message_id && where.status.in.includes(r.status));
        m.forEach((r) => Object.assign(r, data));
        return { count: m.length };
      }),
      findFirst: jest.fn(async ({ where }: any) => rows.find((r) => r.wa_message_id === where.wa_message_id) ?? null),
    },
  } as any;
}

function setup(rows: any[]) {
  const prisma = makePrisma(rows);
  const auth = new WebhookAuthService(prisma, fakeCrypto);
  const service = new WebhookService(prisma);
  const guard = new WebhookSignatureGuard(auth);
  const controller = new WebhookController(auth, service);
  return { prisma, auth, service, guard, controller };
}

const ctx = (raw: Buffer | undefined, sig?: string) =>
  ({ switchToHttp: () => ({ getRequest: () => ({ rawBody: raw, headers: sig ? { 'x-hub-signature-256': sig } : {} }) }) }) as unknown as ExecutionContext;

const payload = (statuses: any[], extra: any = {}) => ({ entry: [{ changes: [{ value: { statuses, ...extra } }] }] });
const st = (id: string, status: string, extra: any = {}) => ({ id, status, recipient_id: '15550001111', ...extra });

describe('signature guard', () => {
  const raw = Buffer.from(JSON.stringify(payload([st('w1', 'sent')])));
  it('accepts a valid signature', async () => {
    const { guard } = setup([]);
    await expect(guard.canActivate(ctx(raw, computeSignature(SECRET, raw)))).resolves.toBe(true);
  });
  it('rejects a wrong signature', async () => {
    const { guard } = setup([]);
    await expect(guard.canActivate(ctx(raw, computeSignature('other', raw)))).rejects.toBeInstanceOf(UnauthorizedException);
  });
  it('rejects a missing signature and a missing raw body', async () => {
    const { guard } = setup([]);
    await expect(guard.canActivate(ctx(raw))).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(guard.canActivate(ctx(undefined, computeSignature(SECRET, raw)))).rejects.toBeInstanceOf(UnauthorizedException);
  });
  it('rejects a tampered body', async () => {
    const { guard } = setup([]);
    const sig = computeSignature(SECRET, raw);
    await expect(guard.canActivate(ctx(Buffer.from(raw.toString() + ' '), sig))).rejects.toBeInstanceOf(UnauthorizedException);
  });
  it('uses the same generic error for every failure', async () => {
    const { guard } = setup([]);
    const msgs = new Set<string>();
    for (const c of [ctx(raw), ctx(raw, 'sha256=00'), ctx(raw, 'garbage')]) {
      try { await guard.canActivate(c); } catch (e: any) { msgs.add(JSON.stringify(e.getResponse())); }
    }
    expect(msgs.size).toBe(1);
  });
});

describe('verification handshake', () => {
  it('echoes the challenge for the right token', async () => {
    const { controller } = setup([]);
    await expect(controller.verify({ 'hub.mode': 'subscribe', 'hub.verify_token': VERIFY, 'hub.challenge': '12345' })).resolves.toBe('12345');
  });
  it('403 for a wrong token, wrong mode or missing token', async () => {
    const { controller } = setup([]);
    await expect(controller.verify({ 'hub.mode': 'subscribe', 'hub.verify_token': 'nope', 'hub.challenge': '1' })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(controller.verify({ 'hub.mode': 'unsubscribe', 'hub.verify_token': VERIFY, 'hub.challenge': '1' })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(controller.verify({ 'hub.mode': 'subscribe', 'hub.challenge': '1' })).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('status processing', () => {
  const row = (status: string) => ({ wa_message_id: 'w1', status, error_code: null, error_message: null });

  it('moves forward sent -> delivered -> read', async () => {
    const rows = [row('queued')];
    const { service } = setup(rows);
    await service.handle(payload([st('w1', 'sent')]));
    expect(rows[0].status).toBe('sent');
    await service.handle(payload([st('w1', 'delivered')]));
    expect(rows[0].status).toBe('delivered');
    await service.handle(payload([st('w1', 'read')]));
    expect(rows[0].status).toBe('read');
  });
  it('delivered then a late sent stays delivered', async () => {
    const rows = [row('delivered')];
    const { service } = setup(rows);
    const r = await service.handle(payload([st('w1', 'sent')]));
    expect(rows[0].status).toBe('delivered');
    expect(r.ignored).toBe(1);
  });
  it('read then a late delivered stays read', async () => {
    const rows = [row('read')];
    const { service } = setup(rows);
    await service.handle(payload([st('w1', 'delivered')]));
    expect(rows[0].status).toBe('read');
  });
  it('failed after sent is recorded with the first error', async () => {
    const rows = [row('sent')];
    const { service } = setup(rows);
    await service.handle(payload([st('w1', 'failed', { errors: [{ code: 131026, title: 'Message undeliverable' }, { code: 1, title: 'second' }] })]));
    expect(rows[0]).toMatchObject({ status: 'failed', error_code: '131026', error_message: 'Message undeliverable' });
  });
  it('failed after delivered or read is ignored', async () => {
    const rows = [row('delivered'), { ...row('read'), wa_message_id: 'w2' }];
    const { service } = setup(rows);
    await service.handle(payload([st('w1', 'failed', { errors: [{ code: 1, title: 't' }] }), st('w2', 'failed', { errors: [{ code: 1, title: 't' }] })]));
    expect(rows.map((r) => r.status)).toEqual(['delivered', 'read']);
    expect(rows[0].error_code).toBeNull();
  });
  it('unknown wa_message_id is ignored and counted', async () => {
    const { service } = setup([row('sent')]);
    const r = await service.handle(payload([st('nope', 'delivered')]));
    expect(r).toEqual({ updated: 0, ignored: 0, unknown: 1 });
  });
  it('duplicate delivery of the same event is idempotent', async () => {
    const rows = [row('sent')];
    const { service } = setup(rows);
    const p = payload([st('w1', 'delivered')]);
    expect((await service.handle(p)).updated).toBe(1);
    expect((await service.handle(p)).updated).toBe(0);
    expect(rows[0].status).toBe('delivered');
    const f = payload([st('w2', 'failed', { errors: [{ code: 5, title: 'x' }] })]);
    const rows2 = [{ ...row('sent'), wa_message_id: 'w2' }];
    const s2 = setup(rows2).service;
    await s2.handle(f); await s2.handle(f);
    expect(rows2[0]).toMatchObject({ status: 'failed', error_code: '5' });
  });
  it('ignores inbound messages entirely', async () => {
    const { service, prisma } = setup([row('sent')]);
    const r = await service.handle(payload([], { messages: [{ from: '15550002222', id: 'wamid.in', text: { body: 'hello' } }], contacts: [{ wa_id: '15550002222' }] }));
    expect(r).toEqual({ updated: 0, ignored: 0, unknown: 0 });
    expect(prisma.messageOutbox.updateMany).not.toHaveBeenCalled();
    expect(prisma.messageOutbox.findFirst).not.toHaveBeenCalled();
  });
  it('malformed JSON after a valid signature returns 200', async () => {
    const { service, controller } = setup([]);
    const bad = Buffer.from('{not json');
    await expect(service.handleRaw(bad)).resolves.toEqual({ updated: 0, ignored: 0, unknown: 0 });
    await expect(controller.receive({ rawBody: bad })).resolves.toEqual({ received: true });
    await expect(controller.receive({ rawBody: undefined })).resolves.toEqual({ received: true });
  });
  it('tolerates odd shapes', async () => {
    const { service } = setup([]);
    await expect(service.handle(null)).resolves.toBeDefined();
    await expect(service.handle({ entry: [null, { changes: [null, { value: { statuses: [null, {}, { id: 1, status: 'x' }] } }] }] })).resolves.toBeDefined();
  });
});

describe('parse error middleware', () => {
  const run = async (sig: string | undefined, raw: Buffer | undefined, path = '/api/v1/webhooks/whatsapp') => {
    const { auth } = setup([]);
    const res: any = { status: jest.fn().mockReturnThis(), json: jest.fn() };
    const next = jest.fn();
    makeParseErrorHandler(auth)({ type: 'entity.parse.failed', status: 400 }, { method: 'POST', path, rawBody: raw, headers: sig ? { 'x-hub-signature-256': sig } : {} }, res, next);
    await new Promise((r) => setImmediate(r));
    return { res, next };
  };
  const bad = Buffer.from('{oops');
  it('200 when the signature is valid', async () => {
    const { res } = await run(computeSignature(SECRET, bad), bad);
    expect(res.status).toHaveBeenCalledWith(200);
  });
  it('401 when the signature is wrong or missing', async () => {
    expect((await run('sha256=00', bad)).res.status).toHaveBeenCalledWith(401);
    expect((await run(undefined, bad)).res.status).toHaveBeenCalledWith(401);
  });
  it('passes other routes through', async () => {
    const { next } = await run(undefined, bad, '/api/v1/students');
    expect(next).toHaveBeenCalled();
  });
});
