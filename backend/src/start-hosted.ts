/**
 * Start for a host without a shell, such as Render's free plan (docs/deploy/render.md). Works out the missing variables, and while the
 * database owner's password is there also brings the database up to date and makes the first school. Then it starts the API as usual.
 * Safe to run at every start: what is done is skipped.
 */
import 'reflect-metadata';
import { join } from 'path';
import { NestFactory } from '@nestjs/core';
import { Client } from 'pg';
import { AppConfig, loadConfig } from './common/config/config';
import { HostedEnvError, HostedPlan, planHosted } from './hosting/hosted-env';
import { alone, migrate, MigrationFile, pendingMigrations, readMigrations, setAppPassword } from './hosting/migrate';
import { HttpSupabaseAdminClient } from './auth/supabase/http-clients';
import { makePlatformOwner } from './hosting/platform-owner';
import { checkSigningKeys, ensurePrivateBucket } from './hosting/supabase-check';

const ROOT = join(__dirname, '..');
// eslint-disable-next-line no-console
const say = (line: string) => console.log(`[setup] ${line}`);
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function connect(url: string): Promise<Client> {
  const db = new Client({ connectionString: url, connectionTimeoutMillis: 15_000 });
  db.on('error', () => undefined); // a lost connection shows in the next query
  await db.connect();
  return db;
}
async function using<T>(url: string, work: (db: Client) => Promise<T>): Promise<T> {
  const db = await connect(url);
  try { return await work(db); } finally { await db.end().catch(() => undefined); }
}
const opens = (url: string) => using(url, (db) => db.query('SELECT 1')).then(() => true, () => false);

async function setUp(plan: HostedPlan, ownerUrl: string): Promise<void> {
  const cfg = loadConfig(process.env);
  const files = readMigrations(join(ROOT, 'db', 'migrations'));
  if (cfg.jwt.jwksUrl) await checkSigningKeys(cfg.jwt.jwksUrl);
  let owner: Client;
  try { owner = await connect(ownerUrl); }
  catch (e) { throw new Error(`The database could not be opened as its owner: ${(e as Error).message}. Check SETUP_DB_PASSWORD and SUPABASE_DB_HOST`); }
  try { await alone(owner, () => setUpAlone(plan, cfg, files, owner)); } finally { await owner.end().catch(() => undefined); }
  say('Setup is finished. Now delete SETUP_DB_PASSWORD and SETUP_ADMIN_PASSWORD from the server\'s environment: it does not need them any more.');
}

/** Everything that must not happen twice when two servers start together. */
async function setUpAlone(plan: HostedPlan, cfg: AppConfig, files: MigrationFile[], owner: Client): Promise<void> {
  const bucket = await ensurePrivateBucket(cfg.supabase.url, cfg.supabase.serviceKey, cfg.supabase.pdfBucket);
  say(bucket === 'made' ? 'Storage for PDFs made.' : 'Storage for PDFs is there.');

  const n = await migrate(owner, files, say);
  say(n ? `Database: ${n} files done.` : 'Database is up to date.');
  if (n === files.length || !(await opens(cfg.db.url))) {
    await setAppPassword(owner, decodeURIComponent(new URL(cfg.db.url).password));
    let ok = false;
    // The pooler may need a moment to notice, and shuts the door for a while after many failed tries.
    for (const s of [2, 10, 20, 30]) { await pause(s * 1000); if ((ok = await opens(cfg.db.url))) break; }
    if (!ok) await using(cfg.db.url, async () => undefined); // throws the reason
    say('The server has its own, limited access to the database.');
  }
  const schools: { id: string; name: string; gate: boolean }[] = (await owner.query(`SELECT s.id, s.name, EXISTS (SELECT 1 FROM staff_profiles p WHERE p.school_id = s.id AND p.role = 'gate') AS gate FROM schools s WHERE s.deleted_at IS NULL`)).rows;

  if (!schools.length && plan.schoolNeeds.length) throw new Error(`There is no school yet, and to make it these are missing: ${plan.schoolNeeds.join(', ')}`);
  const hasAccount = async (email: string) => (await owner.query('SELECT 1 FROM staff_profiles WHERE lower(email) = $1 LIMIT 1', [email])).rows.length > 0;
  let wanted = plan.school;
  if (wanted?.gate && (await hasAccount(wanted.gate.email))) {
    say('No gate phone account was made: the email in SETUP_GATE_EMAIL already has one.');
    wanted = { ...wanted, gate: undefined };
  }
  const same = wanted && schools.find((s) => s.name.toLowerCase() === wanted.name.toLowerCase());
  const needsGate = !!wanted?.gate && !!same && !same.gate;
  // The values stay in the environment and the server starts often, also after the admin renamed the school. So a school is only made for
  // an admin who has no account yet.
  const known = wanted && (await hasAccount(wanted.admin.email));
  if (wanted && ((!same && !known) || needsGate)) {
    const { AppModule } = await import('./app.module');
    const { SchoolsService } = await import('./schools/schools.service');
    const { runCreateSchool } = await import('./schools/create-school.cli');
    const { normalizePhone } = await import('./staff/phone');
    const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error'] });
    try {
      const service = app.get(SchoolsService);
      if (needsGate) { await service.addGate(same!.id, wanted!.gate!, { id: null, role: 'system', name: 'server setup' }); say('Gate phone account made.'); }
      else { await runCreateSchool(wanted, { schools: service, normalizePhone, log: () => undefined }); say(`School "${wanted.name}" and its admin made${wanted.gate ? ', and the gate phone account' : ''}. You can sign in to the app.`); }
    } catch (e) {
      // Left over from a start that broke off, or an address already used in this project. Without a hint no later start would get past it.
      if (/email already exists/i.test((e as Error).message)) throw new Error(`Supabase already has an account with the email in ${needsGate ? 'SETUP_GATE_EMAIL' : 'SETUP_ADMIN_EMAIL or SETUP_GATE_EMAIL'}. Use another email. If the account is left over from a start that broke off, delete it in Supabase, Authentication, Users`);
      throw e;
    } finally { await app.close(); }
  } else if (wanted && !same) say('No school was made: the email in SETUP_ADMIN_EMAIL already belongs to someone in a school. For another school, use another email.');
  else if (wanted && !known) say('No school was made: there is one with the name in SETUP_SCHOOL_NAME already. For another school, use another name.');
  else say('There is a school already; none was made.');
}

async function start() {
  const plan = planHosted(process.env, join(ROOT, 'db', 'certs', 'supabase-root-2021.crt'));
  Object.assign(process.env, plan.env);
  for (const k of Object.keys(process.env)) if (k.startsWith('SETUP_')) delete process.env[k]; // the API itself never sees them
  if (plan.ownerUrl) await setUp(plan, plan.ownerUrl);
  else {
    const pending = await using(loadConfig(process.env).db.url, (db) => pendingMigrations(db, readMigrations(join(ROOT, 'db', 'migrations'))))
      .catch((e: Error) => { say(`The database could not be asked for its version: ${e.message}. If this is the first start, SETUP_DB_PASSWORD is missing`); return [] as string[]; }); // e.g. paused: start anyway, /health tells
    if (pending.length) throw new Error(`The database is older than this version (${pending.join(', ')}). Set SETUP_DB_PASSWORD once more, so that it is brought up to date`);
  }
  if (plan.platformOwner) await makePlatformOwner(plan.platformOwner, new HttpSupabaseAdminClient(loadConfig(process.env)), say);
  await import('./main');
}

start().catch((e) => {
  for (const line of e instanceof HostedEnvError ? e.problems : [e instanceof Error ? e.message : 'unknown error']) say(`STOPPED: ${line}`);
  process.exit(1);
});
