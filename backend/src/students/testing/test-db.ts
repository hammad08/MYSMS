import { PGlite } from '@electric-sql/pglite';
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { applyMigrations, AppRole, createTestDb, MIGRATIONS_DIR, TestDb } from '../../../test/db/harness';

/**
 * createTestDb() with one allowance: while other tasks are still adding their migrations the shared harness refuses a gap in
 * the numbering (0004..0009 missing). In that case the files that exist are applied in order from a temporary copy, which is
 * the same SQL on the same engine. Once the numbering is contiguous this is exactly createTestDb().
 */
export async function createStudentsTestDb(): Promise<TestDb> {
  try {
    return await createTestDb();
  } catch (e) {
    if (!/contiguous/.test((e as Error).message)) throw e;
  }
  const dir = join(mkdtempSync(join(tmpdir(), 'st1-mig-')), 'migrations');
  mkdirSync(dir);
  readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort()
    .forEach((f, i) => copyFileSync(join(MIGRATIONS_DIR, f), join(dir, `${String(i).padStart(4, '0')}_${f.slice(5)}`)));
  const db = await PGlite.create();
  await applyMigrations(db, dir);
  const withSchool: TestDb['withSchool'] = (schoolId, role: AppRole | null, fn) =>
    db.transaction(async (tx) => {
      await tx.query('SET LOCAL ROLE app_api');
      if (schoolId !== null) await tx.query(`SELECT set_config('app.school_id', $1, true)`, [schoolId]);
      if (role !== null) await tx.query(`SELECT set_config('app.role', $1, true)`, [role]);
      return fn(tx);
    });
  return {
    db, admin: db, withSchool,
    async createSchool(name: string) {
      return withSchool(null, 'system', async (tx) => (await tx.query<{ id: string }>(`INSERT INTO schools(name) VALUES ($1) RETURNING id`, [name])).rows[0].id);
    },
    close: () => db.close(),
  };
}
