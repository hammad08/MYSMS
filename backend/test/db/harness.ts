/**
 * Reusable PGlite harness for database tests.
 *
 *   const h = await createTestDb();            // empty Postgres with every migration applied
 *   await h.withSchool(schoolId, 'admin', tx => tx.query('SELECT * FROM classes'));
 *   await h.close();
 *
 * PGlite ignores the login user and runs as superuser, so every scoped call runs
 * SET LOCAL ROLE app_api inside its own transaction (the same role the real API uses).
 */
import { PGlite, Transaction } from '@electric-sql/pglite';
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';

export const MIGRATIONS_DIR = join(__dirname, '..', '..', 'db', 'migrations');
const MIGRATION_NAME = /^\d{4}_[a-z0-9_]+\.sql$/;

export type AppRole = 'super_admin' | 'admin' | 'teacher' | 'system';
export type Tx = Transaction;

export function listMigrations(dir = MIGRATIONS_DIR): string[] {
  const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
  for (const f of files) {
    if (!MIGRATION_NAME.test(f)) throw new Error(`Bad migration file name: ${f} (expected NNNN_snake_case.sql)`);
  }
  // Numbers must be unique and start at 0000. Gaps are allowed because parallel tasks reserve number ranges.
  const nums = files.map((f) => Number(f.slice(0, 4)));
  if (nums[0] !== 0) throw new Error(`Migrations must start at 0000; first is ${files[0]}`);
  nums.forEach((n, i) => {
    if (i > 0 && n === nums[i - 1]) throw new Error(`Duplicate migration number: ${files[i - 1]} and ${files[i]}`);
  });
  return files;
}

export async function applyMigrations(db: PGlite, dir = MIGRATIONS_DIR): Promise<string[]> {
  const files = listMigrations(dir);
  for (const f of files) {
    try {
      await db.exec(readFileSync(join(dir, f), 'utf8'));
    } catch (e) {
      throw new Error(`Migration ${f} failed: ${(e as Error).message}`);
    }
  }
  return files;
}

export interface TestDb {
  db: PGlite;
  /** Runs fn in a transaction as app_api with the given tenant context. schoolId null = no school set. */
  withSchool<T>(schoolId: string | null, role: AppRole | null, fn: (tx: Tx) => Promise<T>): Promise<T>;
  /** Superuser access for fixtures (bypasses nothing it shouldn't: use only to set up data). */
  admin: PGlite;
  /** Creates a school as the system role and returns its id. */
  createSchool(name: string): Promise<string>;
  close(): Promise<void>;
}

export async function createTestDb(): Promise<TestDb> {
  const db = await PGlite.create();
  await applyMigrations(db);

  const withSchool: TestDb['withSchool'] = (schoolId, role, fn) =>
    db.transaction(async (tx) => {
      await tx.query('SET LOCAL ROLE app_api');
      if (schoolId !== null) await tx.query(`SELECT set_config('app.school_id', $1, true)`, [schoolId]);
      if (role !== null) await tx.query(`SELECT set_config('app.role', $1, true)`, [role]);
      return fn(tx);
    });

  return {
    db,
    admin: db,
    withSchool,
    async createSchool(name: string) {
      return withSchool(null, 'system', async (tx) => {
        const r = await tx.query<{ id: string }>(`INSERT INTO schools(name) VALUES ($1) RETURNING id`, [name]);
        return r.rows[0].id;
      });
    },
    close: () => db.close(),
  };
}
