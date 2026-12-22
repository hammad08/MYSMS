import 'reflect-metadata';
import { ArgumentsHost, HttpStatus } from '@nestjs/common';
import { AuditService } from './audit.service';
import { stripSecrets } from './sanitize';
import { AuditLogQuery } from './audit.dto';
import { createValidationPipe } from '../auth/validation';
import { ProblemDetailFilter } from '../common/problem-detail.filter';

const ACTOR = '11111111-1111-4111-8111-111111111111';
const mkPrisma = () => ({ auditLog: { create: jest.fn().mockResolvedValue({}), findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0) } });

describe('stripSecrets', () => {
  it('removes secret keys at any depth', () => {
    const out = stripSecrets({ name: 'a', password: 'x', access_token: 't', nested: { secret: 's', webhook_secret: 'w', ok: 1, list: [{ token: 'z', keep: true }] } });
    expect(out).toEqual({ name: 'a', nested: { ok: 1, list: [{ keep: true }] } });
  });
  it('survives cycles', () => {
    const a: any = { x: 1 }; a.self = a;
    expect(() => stripSecrets(a)).not.toThrow();
  });
});

describe('AuditService', () => {
  it('record strips secrets before persisting', async () => {
    const p = mkPrisma();
    await new AuditService(p as any).record({ actor: ACTOR, action: 'user.update', entityType: 'user', entityId: 'u1', before: { password: 'a', n: 1 }, after: { refresh_token: 'b', n: 2 }, ip: '1.1.1.1', deviceId: 'd' });
    const data = p.auditLog.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ actor_user_id: ACTOR, before: { n: 1 }, after: { n: 2 }, ip: '1.1.1.1', device_id: 'd' });
    expect(JSON.stringify(data)).not.toMatch(/password|refresh_token/);
  });
  it('record never throws when the database fails', async () => {
    const p = mkPrisma(); p.auditLog.create.mockRejectedValue(new Error('db down'));
    await expect(new AuditService(p as any).record({ action: 'a', entityType: 'b' })).resolves.toBeUndefined();
  });
  it('is append-only: no update or delete API', () => {
    const names = Object.getOwnPropertyNames(AuditService.prototype);
    expect(names.sort()).toEqual(['constructor', 'list', 'record']);
    expect(names.filter((n) => /update|delete|remove|destroy|upsert|truncate/i.test(n))).toEqual([]);
    const p = mkPrisma();
    const calls = JSON.stringify(Object.keys(p.auditLog));
    expect(calls).not.toMatch(/update|delete/);
  });
  it('list returns the PageAuditLog shape and applies filters', async () => {
    const p = mkPrisma();
    const created = new Date('2026-01-02T03:04:05.000Z');
    p.auditLog.findMany.mockResolvedValue([{ id: 'i', actor_user_id: ACTOR, action: 'x', entity_type: 'student', entity_id: 's1', before: null, after: { a: 1 }, ip: null, device_id: null, created_at: created }]);
    p.auditLog.count.mockResolvedValue(7);
    const res = await new AuditService(p as any).list({ actor: ACTOR, action: 'x', entity_type: 'student', entity_id: 's1', from: '2026-01-01T00:00:00Z', to: '2026-02-01T00:00:00Z', page: 2, page_size: 5 });
    expect(res.meta).toEqual({ page: 2, page_size: 5, total: 7 });
    expect(res.data[0]).toEqual({ id: 'i', actor_user_id: ACTOR, action: 'x', entity_type: 'student', entity_id: 's1', after: { a: 1 }, created_at: created.toISOString() });
    const arg = p.auditLog.findMany.mock.calls[0][0];
    expect(arg).toMatchObject({ skip: 5, take: 5, where: { actor_user_id: ACTOR, action: 'x', entity_type: 'student', entity_id: 's1' } });
    expect(arg.where.created_at.gte).toEqual(new Date('2026-01-01T00:00:00Z'));
  });
});

describe('validation pipe and problem filter', () => {
  const run = (value: unknown) => createValidationPipe().transform(value, { type: 'query', metatype: AuditLogQuery });
  it('returns 422 with fields[] for bad input', async () => {
    const err: any = await run({ actor: 'nope', page_size: '999' }).catch((e) => e);
    expect(err.getStatus()).toBe(422);
    expect(err.getResponse()).toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(err.getResponse().fields.map((f: any) => f.field).sort()).toEqual(['actor', 'page_size']);
  });
  it('coerces valid query', async () => {
    expect(await run({ page: '2', page_size: '10' })).toMatchObject({ page: 2, page_size: 10 });
  });
  it('filter emits code, message, status, fields', async () => {
    const err: any = await run({ actor: 'nope' }).catch((e) => e);
    const out: any = {};
    const res: any = { status: (s: number) => ((out.http = s), res), type: () => res, json: (b: unknown) => ((out.body = b), res) };
    const host = { switchToHttp: () => ({ getResponse: () => res, getRequest: () => ({ originalUrl: '/x', headers: {} }) }) } as unknown as ArgumentsHost;
    new ProblemDetailFilter().catch(err, host);
    expect(out.http).toBe(HttpStatus.UNPROCESSABLE_ENTITY);
    expect(out.body).toMatchObject({ code: 'VALIDATION_ERROR', message: 'Validation failed', status: 422 });
    expect(out.body.fields[0]).toMatchObject({ field: 'actor' });
  });
});
