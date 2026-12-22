import { PGlite } from '@electric-sql/pglite';
import { applyMigrations, createTestDb, listMigrations, TestDb } from './harness';

describe('migrations', () => {
  it('apply cleanly from an empty database, in order', async () => {
    const db = await PGlite.create();
    const files = await applyMigrations(db);
    expect(files.length).toBeGreaterThanOrEqual(3);
    expect(files[0]).toBe('0000_init.sql');
    const t = await db.query<{ n: string }>(`SELECT count(*)::text n FROM pg_tables WHERE schemaname='public'`);
    expect(Number(t.rows[0].n)).toBeGreaterThanOrEqual(10);
    await db.close();
  });

  it('use unique, increasing NNNN_snake_case names (gaps allowed)', () => {
    expect(() => listMigrations()).not.toThrow();
  });

  describe('app_api role', () => {
    let t: TestDb;
    beforeAll(async () => { t = await createTestDb(); });
    afterAll(() => t.close());

    it('is NOSUPERUSER and NOBYPASSRLS', async () => {
      const r = await t.db.query<{ rolsuper: boolean; rolbypassrls: boolean }>(
        `SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname='app_api'`);
      expect(r.rows[0]).toEqual({ rolsuper: false, rolbypassrls: false });
    });

    it('helper functions read the session settings and fail closed', async () => {
      const id = '11111111-1111-1111-1111-111111111111';
      const set = await t.withSchool(id, 'teacher', async (tx) => (await tx.query<any>(`SELECT app_school_id() s, app_role() r`)).rows[0]);
      expect(set).toEqual({ s: id, r: 'teacher' });
      const unset = await t.withSchool(null, null, async (tx) => (await tx.query<any>(`SELECT app_school_id() s, app_role() r`)).rows[0]);
      expect(unset).toEqual({ s: null, r: null });
    });
  });
});
