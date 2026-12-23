import { Controller, Get, Post } from '@nestjs/common';
import request from 'supertest';
import { Public } from '../auth/decorators';
import { createApiTestApp, TestApp } from './testing/test-app';
import { classifyRequest } from './throttle';

@Controller('webhooks')
class FakeWebhook {
  @Public() @Post('whatsapp') hook() { return { ok: true }; }
}
@Controller('x')
class Ping { @Public() @Get('ping') ping() { return { ok: true }; } }

describe('throttling', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createApiTestApp(54513, {
      controllers: [FakeWebhook, Ping],
      env: { THROTTLE_DEFAULT_LIMIT: '20', THROTTLE_ADDRESS_LIMIT: '45', THROTTLE_LOGIN_IP_LIMIT: '8', THROTTLE_LOGIN_ACCOUNT_LIMIT: '3', THROTTLE_REFRESH_IP_LIMIT: '6', THROTTLE_REFRESH_ACCOUNT_LIMIT: '2', THROTTLE_WEBHOOK_LIMIT: '12', TRUST_PROXY: '1' },
    });
  });
  afterAll(async () => { await t.close(); });
  const login = (email: string, ip: string) => request(t.http).post('/api/v1/auth/login').set('X-Forwarded-For', ip).send({ email, password: 'wrong' });

  it('returns 429 with the error envelope and Retry-After past the default per-IP limit', async () => {
    const codes: number[] = [];
    let last: any;
    for (let i = 0; i < 22; i++) { last = await request(t.http).get('/api/v1/x/ping').set('X-Forwarded-For', '10.0.0.1'); codes.push(last.status); }
    expect(codes.slice(0, 20).every((c) => c === 200)).toBe(true);
    expect(codes.slice(20)).toEqual([429, 429]);
    expect(last.body.error.code).toBe('rate_limited');
    expect(Object.keys(last.body.error).sort()).toEqual(['code', 'details', 'message', 'request_id']);
    expect(Number(last.headers['retry-after'])).toBeGreaterThan(0);
    // another client address is unaffected
    expect((await request(t.http).get('/api/v1/x/ping').set('X-Forwarded-For', '10.0.0.2')).status).toBe(200);
  });

  it('counts each person behind one address on their own, up to a limit for the whole address', async () => {
    const ping = (who: string) => request(t.http).get('/api/v1/x/ping').set('X-Forwarded-For', '10.0.0.9').set('Authorization', `Bearer ${who}`);
    const statuses = async (who: string, n: number) => { const s: number[] = []; for (let i = 0; i < n; i++) s.push((await ping(who)).status); return s; };
    expect((await statuses('one', 21)).filter((s) => s !== 200)).toEqual([429]);
    expect((await statuses('two', 20)).every((s) => s === 200)).toBe(true);
    // Made-up tokens do not get around the limit of the address.
    expect(new Set(await Promise.all(['a', 'b', 'c', 'd', 'e', 'f', 'g'].map(async (w) => (await ping(w)).status)))).toEqual(new Set([200, 429]));
    expect((await ping('h')).status).toBe(429);
  });

  it('limits login per account and client address, without locking the real user out from elsewhere (F-01)', async () => {
    const attacker = '10.1.0.1'; const home = '10.1.0.2';
    const codes: number[] = [];
    for (let i = 0; i < 5; i++) codes.push((await login('victim@school.test', attacker)).status);
    expect(codes).toEqual([401, 401, 401, 429, 429]);
    // the attacker's address is throttled for that account, other accounts from it still get through to the password check ...
    expect((await login('other@school.test', attacker)).status).toBe(401);
    // ... and the victim signing in from their own address is not throttled.
    expect((await login('victim@school.test', home)).status).toBe(401);
  });

  it('limits login per IP across different accounts', async () => {
    const ip = '10.2.0.1'; const codes: number[] = [];
    for (let i = 0; i < 10; i++) codes.push((await login(`user${i}@school.test`, ip)).status);
    expect(codes.slice(0, 8).every((c) => c === 401)).toBe(true);
    expect(codes.slice(8)).toEqual([429, 429]);
  });

  it('limits refresh per IP', async () => {
    const codes: number[] = [];
    for (let i = 0; i < 9; i++) codes.push((await request(t.http).post('/api/v1/auth/refresh').set('X-Forwarded-For', '10.3.0.1').send({ refresh_token: `token-number-${i}-xxxxxxxx` })).status);
    expect(codes.slice(0, 6).every((c) => c === 401)).toBe(true);
    expect(codes.slice(6)).toEqual([429, 429, 429]);
  });

  it('gives the webhook its own, more generous bucket (default limit 20, webhook limit 12)', async () => {
    const codes: number[] = [];
    for (let i = 0; i < 14; i++) codes.push((await request(t.http).post('/api/v1/webhooks/whatsapp').set('X-Forwarded-For', '10.4.0.1').send({})).status);
    expect(codes.slice(0, 12).every((c) => c === 201)).toBe(true);
    expect(codes.slice(12)).toEqual([429, 429]);
    // exhausting the webhook bucket does not consume the same client's default bucket
    expect((await request(t.http).get('/api/v1/x/ping').set('X-Forwarded-For', '10.4.0.1')).status).toBe(200);
  });

  it('classifies paths regardless of case, slashes and query', () => {
    expect(classifyRequest({ originalUrl: '/API/v1//Auth/Login/?a=1' })).toBe('login');
    expect(classifyRequest({ originalUrl: '/api/v1/auth/refresh' })).toBe('refresh');
    expect(classifyRequest({ route: { path: '/api/v1/webhooks/whatsapp' } })).toBe('webhook');
    expect(classifyRequest({ originalUrl: '/api/v1/students' })).toBe('other');
  });
});
