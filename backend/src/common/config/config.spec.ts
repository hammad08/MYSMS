import { loadConfig } from './config';
import { testEnv, TEST_KEY_A, TEST_KEY_B } from '../testing/test-app';

const bad = (over: Record<string, string>, unset: string[] = []) => { const e: Record<string, string | undefined> = testEnv(over); unset.forEach((k) => delete e[k]); return () => loadConfig(e); };

describe('config', () => {
  it('loads a valid environment with defaults', () => {
    const c = loadConfig(testEnv());
    expect(c.throttle.defaultLimit).toBe(120); expect(c.trustProxy).toBe(false); expect(c.corsOrigins).toEqual([]);
    expect(c.jwt.issuer).toBe('https://test.supabase.example/auth/v1'.replace(/.*/, testEnv().SUPABASE_JWT_ISSUER));
  });
  it('fails fast and names the variables, not the values', () => {
    const secret = 'super-secret-database-password-xyz';
    let msg = '';
    try { loadConfig({ ...testEnv(), DATABASE_URL: `mysql://u:${secret}@h/db`, SUPABASE_SERVICE_KEY: 'short', FIELD_ENC_KEY: `k1:${secret}` }); } catch (e) { msg = (e as Error).message; }
    expect(msg).toMatch(/DATABASE_URL/); expect(msg).toMatch(/SUPABASE_SERVICE_KEY/);
    expect(msg).not.toContain(secret); expect(msg).not.toContain('short');
  });
  it('requires a JWT secret or a JWKS URL', () => {
    expect(bad({}, ['SUPABASE_JWT_SECRET'])).toThrow(/SUPABASE_JWT_SECRET or SUPABASE_JWKS_URL/);
    expect(bad({ SUPABASE_JWKS_URL: 'https://x.supabase.example/.well-known/jwks.json' }, ['SUPABASE_JWT_SECRET'])).not.toThrow();
  });
  it('takes an empty line in the .env file as not set', () => {
    const c = loadConfig(testEnv({ SUPABASE_JWKS_URL: '', SUPABASE_JWT_ISSUER: ' ', DATABASE_POOL_MAX: '' }));
    expect(c.jwt.jwksUrl).toBeUndefined(); expect(c.jwt.issuer).toMatch(/\/auth\/v1$/); expect(c.db.poolMax).toBe(10);
    expect(bad({ NODE_ENV: '' })).toThrow(/NODE_ENV/);
    expect(bad({ SUPABASE_JWT_SECRET: '' })).toThrow(/SUPABASE_JWT_SECRET or SUPABASE_JWKS_URL/);
  });
  it('requires 32-byte keys and unique key ids, and accepts previous keys', () => {
    expect(bad({ FIELD_ENC_KEY: 'k1:AAAA' })).toThrow(/FIELD_ENC_KEY/);
    expect(bad({ FIELD_ENC_KEY: TEST_KEY_A, FIELD_ENC_KEY_PREVIOUS: TEST_KEY_A })).toThrow(/unique/);
    const c = loadConfig(testEnv({ FIELD_ENC_KEY: TEST_KEY_B, FIELD_ENC_KEY_PREVIOUS: TEST_KEY_A }));
    expect(c.fieldEnc.active.id).toBe('k2'); expect(c.fieldEnc.previous.map((k) => k.id)).toEqual(['k1']);
    expect(bad({ FIELD_HASH_KEY: 'c2hvcnQ=' })).toThrow(/FIELD_HASH_KEY/);
  });
  it('parses TRUST_PROXY and CORS origins', () => {
    expect(loadConfig(testEnv({ TRUST_PROXY: '1' })).trustProxy).toBe(1);
    expect(loadConfig(testEnv({ TRUST_PROXY: 'loopback, 10.0.0.0/8' })).trustProxy).toEqual(['loopback', '10.0.0.0/8']);
    expect(loadConfig(testEnv({ CORS_ORIGINS: 'https://a.example, https://b.example:8443' })).corsOrigins).toEqual(['https://a.example', 'https://b.example:8443']);
    expect(bad({ CORS_ORIGINS: '*' })).toThrow(/wildcard/);
    expect(bad({ CORS_ORIGINS: 'https://a.example/path' })).toThrow(/bare origins/);
  });
  it('enforces production guard rails (https, no superuser, no blanket proxy trust)', () => {
    const prod = { NODE_ENV: 'production', SUPABASE_URL: 'https://x.supabase.co', DATABASE_URL: 'postgresql://app_api.projref:pw@pooler.supabase.com:6543/postgres' };
    expect(bad(prod)).not.toThrow();
    expect(bad({ ...prod, SUPABASE_URL: 'http://x.supabase.co' })).toThrow(/https/);
    expect(bad({ ...prod, DATABASE_URL: 'postgresql://postgres.projref:pw@pooler.supabase.com:6543/postgres' })).toThrow(/app_api/);
    expect(bad({ ...prod, TRUST_PROXY: 'true' })).toThrow(/TRUST_PROXY/);
    expect(bad({ ...prod, DB_SET_ROLE: 'app_api' })).toThrow(/test-only/);
  });
});
