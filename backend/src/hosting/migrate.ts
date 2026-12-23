import { createHash, createHmac, pbkdf2Sync, randomBytes } from 'crypto';
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';

/** The part of pg's Client that is used here. */
export interface Sql { query(text: string, values?: unknown[]): Promise<{ rows: any[] }> }

export interface MigrationFile { name: string; sql: string; checksum: string }

export function readMigrations(dir: string): MigrationFile[] {
  return readdirSync(dir).filter((f) => f.endsWith('.sql')).sort().map((name) => {
    const sql = readFileSync(join(dir, name), 'utf8');
    return { name, sql, checksum: createHash('sha256').update(sql).digest('hex') };
  });
}

const LOCK = 7_301_944;
const hasTable = async (db: Sql, name: string) => (await db.query('SELECT to_regclass($1) IS NOT NULL AS there', [`public.${name}`])).rows[0].there as boolean;

/** Keeps two starting servers apart. The lock belongs to the connection, so this needs one in session mode, kept open until the end. */
export async function alone<T>(db: Sql, work: () => Promise<T>): Promise<T> {
  await db.query('SELECT pg_advisory_lock($1)', [LOCK]);
  try { return await work(); } finally { await db.query('SELECT pg_advisory_unlock($1)', [LOCK]).catch(() => undefined); }
}

/** Runs the files that did not run yet, each in a transaction together with its line in schema_migrations. As the owner, inside alone(). */
export async function migrate(db: Sql, files: MigrationFile[], log: (line: string) => void): Promise<number> {
  try {
    if (!(await hasTable(db, 'schema_migrations'))) {
      if (await hasTable(db, 'schools')) throw new Error('The database already has tables, but no list of the migration files that ran. It was set up by hand; see docs/deploy/render.md, "A database that was set up by hand".');
      await db.query(`BEGIN;
        CREATE TABLE public.schema_migrations (name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now());
        ALTER TABLE public.schema_migrations ENABLE ROW LEVEL SECURITY;
        COMMIT;`);
    }
    const done = new Map((await db.query('SELECT name, checksum FROM public.schema_migrations')).rows.map((r) => [r.name as string, r.checksum as string]));
    const changed = files.filter((f) => done.has(f.name) && done.get(f.name) !== f.checksum).map((f) => f.name);
    if (changed.length) throw new Error(`These migration files were changed after they ran: ${changed.join(', ')}`);
    const todo = files.filter((f) => !done.has(f.name));
    for (const f of todo) {
      try {
        await db.query('BEGIN');
        await db.query(f.sql);
        await db.query('INSERT INTO public.schema_migrations (name, checksum) VALUES ($1, $2)', [f.name, f.checksum]);
        await db.query('COMMIT');
      } catch (e) {
        await db.query('ROLLBACK').catch(() => undefined);
        throw new Error(`Migration ${f.name} failed and was undone: ${(e as Error).message}`);
      }
      log(`Database: ${f.name} done.`);
    }
    // The API may read which files ran, so that it can refuse to start on an older database.
    await db.query(`BEGIN;
      GRANT SELECT ON public.schema_migrations TO app_api;
      DROP POLICY IF EXISTS app_api_reads ON public.schema_migrations;
      CREATE POLICY app_api_reads ON public.schema_migrations FOR SELECT TO app_api USING (true);
      COMMIT;`);
    return todo.length;
  } catch (e) {
    await db.query('ROLLBACK').catch(() => undefined);
    throw e;
  }
}

/** Run as app_api: the files this version brings that the database has not seen. A database without the list is one set up by hand. */
export async function pendingMigrations(db: Sql, files: MigrationFile[]): Promise<string[]> {
  if (!(await hasTable(db, 'schema_migrations'))) {
    if (await hasTable(db, 'schools')) return [];
    return files.map((f) => f.name);
  }
  const done = new Set((await db.query('SELECT name FROM public.schema_migrations')).rows.map((r) => r.name));
  return files.filter((f) => !done.has(f.name)).map((f) => f.name);
}

/** What PostgreSQL stores for a password. Sent instead of the password, so that the password cannot end up in the database's log. */
export function scramVerifier(password: string, salt = randomBytes(16), iterations = 4096): string {
  const salted = pbkdf2Sync(password, salt, iterations, 32, 'sha256');
  const hmac = (text: string) => createHmac('sha256', salted).update(text).digest();
  const stored = createHash('sha256').update(hmac('Client Key')).digest('base64');
  return `SCRAM-SHA-256$${iterations}:${salt.toString('base64')}$${stored}:${hmac('Server Key').toString('base64')}`;
}

/** Gives app_api its password. The text is ASCII (Render makes base64), so no further preparation of it is needed. */
export async function setAppPassword(db: Sql, password: string): Promise<void> {
  if (!/^[\x21-\x7e]+$/.test(password)) throw new Error('APP_DB_PASSWORD may only have plain letters, digits and signs, without spaces');
  await db.query(`ALTER ROLE app_api WITH LOGIN PASSWORD '${scramVerifier(password)}'`);
}
