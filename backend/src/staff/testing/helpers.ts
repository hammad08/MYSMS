import { randomUUID } from 'crypto';
import { MIGRATIONS_DIR, TestDb } from '../../../test/db/harness';
import { PGlite } from '@electric-sql/pglite';
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { signTestToken } from '../../auth/testing/tokens';
import { createApiTestApp, TestApp } from '../../common/testing/test-app';
import { seedSchool, SeededSchool } from '../../common/testing/fixtures';

/**
 * Test database for this task's specs. Migrations 0000-0002 and this task's 0010 are applied strictly. Files from other tasks
 * are applied best effort, in order, so a half-finished migration of another task cannot break these specs (they test their own).
 * (createTestDb() also insists on numbers with no gap, which does not hold while tasks use their own number ranges.)
 */
const MINE = /^(0000|0001|0002|0010)_/;
export async function createDb(): Promise<TestDb> {
  const db = await PGlite.create();
  for (const f of readdirSync(MIGRATIONS_DIR).filter((x) => x.endsWith('.sql')).sort()) {
    try { await db.exec(readFileSync(join(MIGRATIONS_DIR, f), 'utf8')); } catch (e) {
      if (MINE.test(f)) throw new Error(`Migration ${f} failed: ${(e as Error).message}`);
      // eslint-disable-next-line no-console
      console.warn(`[bd1 tests] skipped migration of another task: ${f}: ${(e as Error).message}`);
    }
  }
  const withSchool: TestDb['withSchool'] = (schoolId, role, fn) => db.transaction(async (tx) => {
    await tx.query('SET LOCAL ROLE app_api');
    if (schoolId !== null) await tx.query(`SELECT set_config('app.school_id', $1, true)`, [schoolId]);
    if (role !== null) await tx.query(`SELECT set_config('app.role', $1, true)`, [role]);
    return fn(tx);
  });
  return {
    db, admin: db, withSchool,
    createSchool: (name) => withSchool(null, 'system', async (tx) => (await tx.query<{ id: string }>(`INSERT INTO schools(name) VALUES ($1) RETURNING id`, [name])).rows[0].id),
    close: () => db.close(),
  };
}

export interface Env { t: TestApp; A: SeededSchool; B: SeededSchool; close(): Promise<void> }

/** App on PGlite with two seeded schools (Alpha, Beta), each with an admin, a teacher assigned to section A, a class, two sections and a subject. */
/** The gate phone's account of each school. */
const gates = new Map<string, string>();

export async function startEnv(port: number, controllers: any[] = []): Promise<Env> {
  const db = await createDb();
  const t = await createApiTestApp(port, { db, controllers, env: { THROTTLE_DEFAULT_LIMIT: '100000' } });
  // seedSchool does not set the can_send flags or school_settings; the API creates settings on first read.
  const A = await seedSchool(t.db, 'Alpha'); const B = await seedSchool(t.db, 'Beta');
  for (const s of [A, B]) await t.db.admin.query(`INSERT INTO school_settings(school_id) VALUES ($1) ON CONFLICT DO NOTHING`, [s.schoolId]);
  // Seeded staff also exist in the fake identity provider, so disable / enable calls on them behave like real accounts.
  for (const s of [A, B]) {
    const n = s.name.toLowerCase();
    t.supabase.addUser({ id: s.adminUserId, email: `admin@${n}.test`, password: 'Seed-pass-12345', role: 'admin', schoolId: s.schoolId });
    gates.set(s.schoolId, randomUUID());
    await t.db.admin.query(`INSERT INTO staff_profiles(school_id, auth_user_id, role, name) VALUES ($1,$2,'gate','Gate')`, [s.schoolId, gates.get(s.schoolId)]);
    t.supabase.addUser({ id: s.teacherUserId, email: `teacher@${n}.test`, password: 'Seed-pass-12345', role: 'teacher', schoolId: s.schoolId });
  }
  return { t, A, B, close: () => t.close() };
}

export type Who = 'admin' | 'teacher' | 'gate' | 'super_admin';
export async function bearer(who: Who, s?: SeededSchool, sub?: string): Promise<string> {
  const id = sub ?? (who === 'admin' ? s?.adminUserId : who === 'teacher' ? s?.teacherUserId : (s && gates.get(s.schoolId)) ?? randomUUID());
  return `Bearer ${await signTestToken({ sub: id, role: who, schoolId: who === 'super_admin' ? null : s?.schoolId ?? null })}`;
}
