import { PGlite } from '@electric-sql/pglite';
import { join } from 'path';
import { loadConfig } from '../common/config/config';
import { planHosted, HostedEnvError } from './hosted-env';
import { migrate, pendingMigrations, readMigrations, scramVerifier, setAppPassword, Sql } from './migrate';
import { SupabaseError } from '../auth/supabase/auth-client';
import { makePlatformOwner } from './platform-owner';
import { checkSigningKeys, ensurePrivateBucket } from './supabase-check';

const KEY = Buffer.alloc(32, 7).toString('base64');
const typed = (over: Record<string, string | undefined> = {}) => ({
  NODE_ENV: 'production', SUPABASE_URL: 'https://abcdefgh.supabase.co/rest/v1/', SUPABASE_ANON_KEY: 'sb_publishable_aaaaaaaaaaaa', SUPABASE_SERVICE_KEY: 'sb_secret_aaaaaaaaaaaaaaa',
  SUPABASE_DB_HOST: 'aws-1-ap-south-1.pooler.supabase.com', APP_DB_PASSWORD: 'a/b+c=', FIELD_ENC_KEY: KEY, FIELD_HASH_KEY: KEY, ...over,
});
const school = { SETUP_DB_PASSWORD: 'own#er@pw', SETUP_SCHOOL_NAME: 'Test School', SETUP_ADMIN_NAME: 'Test Admin', SETUP_ADMIN_EMAIL: 'admin@school.example', SETUP_ADMIN_PASSWORD: 'long-enough-1' };
const problems = (over: Record<string, string | undefined>) => { try { planHosted(typed(over), '/ca.crt'); } catch (e) { return (e as HostedEnvError).problems.join('\n'); } return ''; };

describe('variables on a host without a shell', () => {
  it('works out everything the API needs, as the limited database user and with a checked certificate', () => {
    const plan = planHosted(typed(), '/app/ca.crt');
    const cfg = loadConfig({ ...typed(), ...plan.env });
    const db = new URL(cfg.db.url);
    expect([db.username, decodeURIComponent(db.password), db.host]).toEqual(['app_api.abcdefgh', 'a/b+c=', 'aws-1-ap-south-1.pooler.supabase.com:6543']);
    expect([db.searchParams.get('sslmode'), db.searchParams.get('sslrootcert')]).toEqual(['verify-full', '/app/ca.crt']);
    expect(cfg.supabase.url).toBe('https://abcdefgh.supabase.co');
    expect(cfg.jwt).toMatchObject({ jwksUrl: 'https://abcdefgh.supabase.co/auth/v1/.well-known/jwks.json', issuer: 'https://abcdefgh.supabase.co/auth/v1' });
    expect(cfg.fieldEnc.active.id).toBe('k1');
    expect(plan.ownerUrl).toBeUndefined(); expect(plan.school).toBeUndefined();
  });
  it('names the commit it was built from as its version', () => {
    const version = (over: Record<string, string>) => loadConfig({ ...typed(over), ...planHosted(typed(over), '/ca.crt').env }).version;
    expect(version({ RENDER_GIT_COMMIT: '2aaf438e00000000000000000000000000000000' })).toBe('2aaf438');
    expect(version({ RENDER_GIT_COMMIT: '2aaf438e', APP_VERSION: '1.2.0' })).toBe('1.2.0');
  });
  it('uses the owner in session mode only while the password is there, and takes a pasted link for the host', () => {
    const plan = planHosted(typed({ ...school, SUPABASE_DB_HOST: 'postgresql://postgres.abcdefgh:[YOUR-PASSWORD]@aws-0-eu-central-1.pooler.supabase.com:5432/postgres' }), '/ca.crt');
    const db = new URL(plan.ownerUrl!);
    expect([db.username, decodeURIComponent(db.password), db.host]).toEqual(['postgres.abcdefgh', 'own#er@pw', 'aws-0-eu-central-1.pooler.supabase.com:5432']);
    expect(plan.school).toMatchObject({ name: 'Test School', language: 'en', admin: { email: 'admin@school.example', temporaryPassword: 'long-enough-1' } });
  });
  it('still updates the database after the passwords for the first start were deleted', () => {
    const plan = planHosted(typed({ ...school, SETUP_ADMIN_PASSWORD: undefined }), '/ca.crt');
    expect(plan.ownerUrl).toBeDefined(); expect(plan.school).toBeUndefined(); expect(plan.schoolNeeds).toEqual(['SETUP_ADMIN_PASSWORD']);
  });
  it('makes no gate account from a left-over email', () => {
    expect(planHosted(typed({ ...school, SETUP_GATE_EMAIL: 'gate@school.example' }), '/ca.crt').school?.gate).toBeUndefined();
    expect(planHosted(typed({ ...school, SETUP_GATE_EMAIL: 'gate@school.example', SETUP_GATE_PASSWORD: 'long-enough-2' }), '/ca.crt').school?.gate?.email).toBe('gate@school.example');
  });
  it('says what is wrong with names, never values', () => {
    expect(problems({ SUPABASE_DB_HOST: 'db.abcdefgh.supabase.co' })).toMatch(/SUPABASE_DB_HOST.*Session pooler/);
    expect(problems({ SUPABASE_URL: 'https://supabase.com/dashboard/project/abcdefgh' })).toMatch(/SUPABASE_URL/);
    const short = problems({ ...school, SETUP_ADMIN_PASSWORD: 'tiny-pw' });
    expect(short).toMatch(/^SETUP_ADMIN_PASSWORD must be at least 10/); expect(short).not.toContain('tiny-pw');
    expect(problems({ ...school, SETUP_GATE_EMAIL: 'gate@school.example', SETUP_GATE_PASSWORD: 'tiny' })).toMatch(/^Set SETUP_GATE_PASSWORD/);
  });
});

describe('the owner login on a host without a shell', () => {
  const owner = { SETUP_OWNER_EMAIL: 'Me@Owner.test', SETUP_OWNER_PASSWORD: 'long-enough-12' };
  it('needs no database password, and is left out once its password was deleted', () => {
    const plan = planHosted(typed(owner), '/ca.crt');
    expect(plan.platformOwner).toEqual({ name: 'Owner', email: 'me@owner.test', password: 'long-enough-12' }); expect(plan.ownerUrl).toBeUndefined();
    expect(planHosted(typed({ SETUP_OWNER_EMAIL: 'me@owner.test' }), '/ca.crt').platformOwner).toBeUndefined();
  });
  it('says what is wrong with names, never values', () => {
    expect(problems({ ...owner, SETUP_OWNER_PASSWORD: 'tiny-pw' })).toBe('Set SETUP_OWNER_PASSWORD (at least 12 characters)');
    expect(problems({ ...owner, SETUP_OWNER_EMAIL: 'nope' })).toBe('SETUP_OWNER_EMAIL must be a valid email');
    expect(problems({ SETUP_OWNER_PASSWORD: owner.SETUP_OWNER_PASSWORD })).toMatch(/^SETUP_OWNER_EMAIL: missing/);
  });
  it('makes the account once, and never keeps the server from starting', async () => {
    const lines: string[] = [], say = (l: string) => lines.push(l), who = { name: 'Owner', email: 'me@owner.test', password: 'long-enough-12' };
    const createUser = jest.fn().mockResolvedValueOnce({ id: 'u' }).mockRejectedValueOnce(new SupabaseError('conflict', 'x')).mockRejectedValueOnce(new SupabaseError('upstream', 'x'));
    for (let i = 0; i < 3; i++) await makePlatformOwner(who, { createUser }, say);
    expect(createUser).toHaveBeenCalledWith({ email: who.email, password: who.password, appMetadata: { role: 'super_admin' }, userMetadata: { name: 'Owner' } });
    expect(lines).toEqual([expect.stringMatching(/^Owner login made/), expect.stringMatching(/refused the email/), expect.stringMatching(/did not answer/)]);
    expect(lines.join()).not.toContain('long-enough-12');
  });
});

describe('migrations with a list of what ran', () => {
  const files = readMigrations(join(__dirname, '..', '..', 'db', 'migrations'));
  const open = async () => {
    const pg = new PGlite();
    const db: Sql = { query: async (t, v) => (v ? pg.query(t, v) : { rows: (await pg.exec(t)).at(-1)?.rows ?? [] }) as Promise<{ rows: any[] }> };
    return { pg, db };
  };
  it('runs each file once, picks up a new one, and shows app_api the list but nothing more', async () => {
    const { pg, db } = await open(); const lines: string[] = [];
    expect(await pendingMigrations(db, files)).toHaveLength(files.length);
    expect(await migrate(db, files.slice(0, -1), (l) => lines.push(l))).toBe(files.length - 1);
    expect(await pendingMigrations(db, files)).toEqual([files.at(-1)!.name]);
    expect(await migrate(db, files, () => undefined)).toBe(1);
    expect(await migrate(db, files, () => undefined)).toBe(0);
    await pg.exec('SET ROLE app_api');
    expect(await pendingMigrations(db, files)).toEqual([]);
    await expect(pg.query(`INSERT INTO schema_migrations (name, checksum) VALUES ('x', 'x')`)).rejects.toThrow(/permission denied/);
    await pg.close();
  });
  it('undoes a file that fails, and refuses a changed file and a database set up by hand', async () => {
    const { pg, db } = await open();
    const bad = [files[0], { name: '0001_bad.sql', sql: 'CREATE TABLE half (id int); SELECT nonsense;', checksum: 'x' }];
    await expect(migrate(db, bad, () => undefined)).rejects.toThrow(/0001_bad.sql failed and was undone/);
    expect((await pg.query<{ t: string | null }>(`SELECT to_regclass('public.half')::text AS t`)).rows[0].t).toBeNull();
    await expect(migrate(db, [{ ...files[0], checksum: 'other' }], () => undefined)).rejects.toThrow(/changed after they ran: 0000_init.sql/);
    await pg.close();
    const hand = await open();
    await hand.pg.exec('CREATE TABLE schools (id int)');
    await expect(migrate(hand.db, files, () => undefined)).rejects.toThrow(/set up by hand/);
    expect(await pendingMigrations(hand.db, files)).toEqual([]);
    await hand.pg.close();
  });
  it('sends a verifier in place of the password', async () => {
    // RFC 7677, the example for SCRAM-SHA-256: password "pencil"
    expect(scramVerifier('pencil', Buffer.from('W22ZaJ0SNY7soEsUEjb6gQ==', 'base64'))).toBe('SCRAM-SHA-256$4096:W22ZaJ0SNY7soEsUEjb6gQ==$WG5d8oPm3OtcPnkdi4Uo7BkeZkBFzpcXkuLmtbsT4qY=:wfPLwcE6nTWhTAmQ7tl2KeoiWGPlZqQxSrmfPwDl2dU=');
    const sent: string[] = [];
    await setAppPassword({ query: async (t) => { sent.push(t); return { rows: [] }; } }, 'plain-secret');
    expect(sent.join()).not.toContain('plain-secret');
  });
});

describe('checks of the Supabase project', () => {
  const answer = (...replies: [number, unknown][]) => { const calls: { url: string; init?: RequestInit }[] = []; const f = (async (url: string, init?: RequestInit) => { calls.push({ url, init }); const [status, body] = replies.shift()!; return new Response(JSON.stringify(body), { status }); }) as unknown as typeof fetch; return { f, calls }; };
  it('makes a private bucket once, and refuses a public one', async () => {
    const a = answer([400, { statusCode: '404' }], [200, {}]);
    expect(await ensurePrivateBucket('https://x', 'sb_secret_x', 'school-pdfs', a.f)).toBe('made');
    expect(JSON.parse(a.calls[1].init!.body as string)).toEqual({ id: 'school-pdfs', name: 'school-pdfs', public: false });
    expect(await ensurePrivateBucket('https://x', 'k', 'school-pdfs', answer([200, { public: false }]).f)).toBe('there');
    await expect(ensurePrivateBucket('https://x', 'k', 'school-pdfs', answer([200, { public: true }]).f)).rejects.toThrow(/is public/);
    await expect(ensurePrivateBucket('https://x', 'sb_secret_x', 'school-pdfs', answer([403, {}]).f)).rejects.toThrow(/SUPABASE_SERVICE_KEY/);
  });
  it('tells when the project publishes no signing keys', async () => {
    await expect(checkSigningKeys('https://x', answer([200, { keys: [] }]).f)).rejects.toThrow(/JWT Keys/);
    await checkSigningKeys('https://x', answer([200, { keys: [{}] }]).f);
  });
});
