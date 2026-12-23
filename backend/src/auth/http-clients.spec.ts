import { serviceHeaders } from './supabase/service-headers';
import { loadConfig } from '../common/config/config';
import { testEnv } from '../common/testing/test-app';
import { SupabaseError } from './supabase/auth-client';
import { HttpSupabaseAdminClient, HttpSupabaseAuthClient } from './supabase/http-clients';

const cfg = loadConfig(testEnv());
const json = (status: number, body?: unknown) => ({ status, text: async () => (body === undefined ? '' : JSON.stringify(body)) }) as unknown as Response;

describe('Supabase HTTP clients (fetch mocked, no network)', () => {
  it('sign-in posts to the token endpoint with the anon key and maps the session', async () => {
    const f = jest.fn().mockResolvedValue(json(200, { access_token: 'a', refresh_token: 'r', expires_in: 1800 }));
    const c = new HttpSupabaseAuthClient(cfg, f as any);
    expect(await c.signInWithPassword('x@y.test', 'pw')).toEqual({ accessToken: 'a', refreshToken: 'r', expiresIn: 1800 });
    const [url, init] = f.mock.calls[0];
    expect(url).toBe('https://test.supabase.example/auth/v1/token?grant_type=password');
    expect(init.headers.apikey).toBe(cfg.supabase.anonKey);
    expect(init.headers.Authorization).toBeUndefined();
    expect(JSON.parse(init.body)).toEqual({ email: 'x@y.test', password: 'pw' });
  });
  it('maps 400 to invalid, 429 and network errors to upstream', async () => {
    await expect(new HttpSupabaseAuthClient(cfg, (async () => json(400, { error: 'invalid_grant' })) as any).signInWithPassword('a@b.test', 'p')).rejects.toMatchObject({ kind: 'invalid' });
    await expect(new HttpSupabaseAuthClient(cfg, (async () => json(429)) as any).signInWithPassword('a@b.test', 'p')).rejects.toMatchObject({ kind: 'upstream' });
    await expect(new HttpSupabaseAuthClient(cfg, (async () => { throw new Error('ECONNRESET'); }) as any).refresh('r')).rejects.toBeInstanceOf(SupabaseError);
  });
  it('refresh and sign-out use the right endpoints', async () => {
    const f = jest.fn().mockResolvedValueOnce(json(200, { access_token: 'a', refresh_token: 'r2', expires_in: 60 })).mockResolvedValueOnce(json(204));
    const c = new HttpSupabaseAuthClient(cfg, f as any);
    await c.refresh('r1'); await c.signOut('tok');
    expect(f.mock.calls[0][0]).toContain('grant_type=refresh_token');
    expect(f.mock.calls[1][0]).toContain('/logout?scope=local');
    expect(f.mock.calls[1][1].headers.Authorization).toBe('Bearer tok');
  });
  it('sends an older service key as a token too, and a newer one only as apikey', () => {
    expect(serviceHeaders('eyJhbGciOi.x.y')).toEqual({ apikey: 'eyJhbGciOi.x.y', Authorization: 'Bearer eyJhbGciOi.x.y' });
    expect(serviceHeaders('sb_secret_abc')).toEqual({ apikey: 'sb_secret_abc' });
  });
  it('admin client uses the service key and the admin endpoints', async () => {
    const f = jest.fn().mockResolvedValueOnce(json(200, { id: 'u1' })).mockResolvedValue(json(200, {}));
    const c = new HttpSupabaseAdminClient(cfg, f as any);
    expect(await c.createUser({ email: 'a@b.test', password: 'p', appMetadata: { role: 'teacher', school_id: 's' } })).toEqual({ id: 'u1' });
    await c.setAppMetadata('u1', { role: 'admin' }); await c.disableUser('u1'); await c.enableUser('u1');
    expect(f.mock.calls[0][0]).toBe('https://test.supabase.example/auth/v1/admin/users');
    expect(f.mock.calls[0][1].headers.apikey).toBe(cfg.supabase.serviceKey);
    expect(JSON.parse(f.mock.calls[0][1].body).app_metadata).toEqual({ role: 'teacher', school_id: 's' });
    expect(JSON.parse(f.mock.calls[2][1].body)).toEqual({ ban_duration: '876000h' });
    expect(JSON.parse(f.mock.calls[3][1].body)).toEqual({ ban_duration: 'none' });
    await expect(new HttpSupabaseAdminClient(cfg, (async () => json(422)) as any).createUser({ email: 'a@b.test', appMetadata: { role: 'admin' } })).rejects.toMatchObject({ kind: 'conflict' });
  });
});
