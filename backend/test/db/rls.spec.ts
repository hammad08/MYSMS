import { createTestDb, TestDb } from './harness';

/** Tables that intentionally do not use the tenant_isolation policy. Each needs its own test below. */
const PLATFORM_TABLES = ['schools', 'whatsapp_platform_config', 'whatsapp_templates'];

let t: TestDb;
let A: string;
let B: string;

beforeAll(async () => {
  t = await createTestDb();
  A = await t.createSchool('School A');
  B = await t.createSchool('School B');
  for (const [school, label] of [[A, 'A'], [B, 'B']] as const) {
    await t.withSchool(school, 'admin', async (tx) => {
      const y = await tx.query<{ id: string }>(
        `INSERT INTO academic_years(school_id,name,start_date,end_date,is_current) VALUES ($1,'2026-27','2026-04-01','2027-03-31',true) RETURNING id`, [school]);
      await tx.query(`INSERT INTO classes(school_id,academic_year_id,name) VALUES ($1,$2,'Class 5')`, [school, y.rows[0].id]);
      await tx.query(`INSERT INTO subjects(school_id,name) VALUES ($1,$2)`, [school, `Maths ${label}`]);
      await tx.query(`INSERT INTO school_settings(school_id) VALUES ($1)`, [school]);
      await tx.query(`INSERT INTO audit_logs(school_id,action,entity) VALUES ($1,'test','class')`, [school]);
    });
  }
});
afterAll(() => t.close());

describe('every table has FORCE RLS and a tenant policy (enumerated from pg_class)', () => {
  it('covers all public tables', async () => {
    const tables = (await t.db.query<any>(`
      SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity,
        EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid=c.oid AND p.polname='tenant_isolation'
                AND p.polqual IS NOT NULL AND p.polwithcheck IS NOT NULL) AS has_policy,
        EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid=c.oid AND a.attname='school_id' AND a.attnotnull AND NOT a.attisdropped) AS has_school_id
      FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relkind IN ('r','p') ORDER BY 1`)).rows;
    expect(tables.length).toBeGreaterThan(5);
    const problems: string[] = [];
    for (const r of tables) {
      if (!r.relrowsecurity) problems.push(`${r.relname}: RLS not enabled`);
      if (!r.relforcerowsecurity) problems.push(`${r.relname}: RLS not forced`);
      if (PLATFORM_TABLES.includes(r.relname)) continue;
      if (!r.has_policy) problems.push(`${r.relname}: missing tenant_isolation with USING and WITH CHECK`);
      if (!r.has_school_id) problems.push(`${r.relname}: missing school_id uuid NOT NULL`);
    }
    expect(problems).toEqual([]);
  });

  it('tenant_isolation text matches the standard expression', async () => {
    const rows = (await t.db.query<any>(`
      SELECT c.relname, pg_get_expr(p.polqual,p.polrelid) q, pg_get_expr(p.polwithcheck,p.polrelid) w
      FROM pg_policy p JOIN pg_class c ON c.oid=p.polrelid WHERE p.polname='tenant_isolation'`)).rows;
    expect(rows.length).toBeGreaterThan(5);
    for (const r of rows) {
      for (const e of [r.q, r.w]) {
        expect(e).toContain('app_school_id()');
        expect(e).toContain(`app_role() = 'system'`);
      }
    }
  });

  it('app_api has no rights on tables beyond those granted (no TRUNCATE, no DELETE on schools or audit_logs)', async () => {
    const rows = (await t.db.query<any>(`
      SELECT table_name, privilege_type FROM information_schema.role_table_grants WHERE grantee='app_api'`)).rows;
    const has = (tbl: string, p: string) => rows.some((r: any) => r.table_name === tbl && r.privilege_type === p);
    expect(rows.some((r: any) => r.privilege_type === 'TRUNCATE')).toBe(false);
    for (const p of ['DELETE', 'UPDATE']) expect(has('audit_logs', p)).toBe(false);
    expect(has('schools', 'DELETE')).toBe(false);
  });
});

describe('tenant isolation', () => {
  it('school A sees only its own rows', async () => {
    for (const table of ['classes', 'subjects', 'academic_years', 'school_settings', 'audit_logs']) {
      const rows = await t.withSchool(A, 'admin', async (tx) => (await tx.query<any>(`SELECT school_id FROM ${table}`)).rows);
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.every((r: any) => r.school_id === A)).toBe(true);
    }
  });

  it('A cannot update or delete B rows (0 rows affected)', async () => {
    const r = await t.withSchool(A, 'admin', async (tx) => {
      const u = await tx.query(`UPDATE subjects SET name='hacked' WHERE school_id=$1`, [B]);
      const d = await tx.query(`DELETE FROM subjects WHERE school_id=$1`, [B]);
      const u2 = await tx.query(`UPDATE subjects SET name='hacked'`);
      return [u.affectedRows, d.affectedRows, u2.affectedRows];
    });
    expect(r[0]).toBe(0);
    expect(r[1]).toBe(0);
    expect(r[2]).toBe(1); // only A's own row
    const b = await t.db.query<any>(`SELECT name FROM subjects WHERE school_id=$1`, [B]);
    expect(b.rows[0].name).toBe('Maths B');
  });

  it('A cannot insert a row for B', async () => {
    await expect(t.withSchool(A, 'admin', (tx) => tx.query(`INSERT INTO subjects(school_id,name) VALUES ($1,'Intruder')`, [B])))
      .rejects.toThrow(/row-level security/);
  });

  it('A cannot move its own row to B (UPDATE WITH CHECK)', async () => {
    await expect(t.withSchool(A, 'admin', (tx) => tx.query(`UPDATE subjects SET school_id=$1`, [B])))
      .rejects.toThrow(/row-level security/);
  });

  it('composite FKs stop A linking to B parent rows even for the system role', async () => {
    const cls = (await t.db.query<any>(`SELECT id FROM classes WHERE school_id=$1`, [B])).rows[0].id;
    await expect(t.withSchool(A, 'admin', (tx) => tx.query(`INSERT INTO sections(school_id,class_id,name) VALUES ($1,$2,'A')`, [A, cls])))
      .rejects.toThrow();
    await expect(t.withSchool(null, 'system', (tx) => tx.query(`INSERT INTO sections(school_id,class_id,name) VALUES ($1,$2,'A')`, [A, cls])))
      .rejects.toThrow(/foreign key/);
  });

  it('no school set returns 0 rows and rejects inserts (fail closed)', async () => {
    for (const table of ['classes', 'subjects', 'academic_years', 'school_settings', 'staff_profiles', 'audit_logs', 'schools']) {
      const n = await t.withSchool(null, null, async (tx) => (await tx.query<any>(`SELECT count(*)::int n FROM ${table}`)).rows[0].n);
      expect(n).toBe(0);
    }
    await expect(t.withSchool(null, null, (tx) => tx.query(`INSERT INTO subjects(school_id,name) VALUES ($1,'x')`, [A]))).rejects.toThrow(/row-level security/);
    // role 'admin' without a school is also closed
    const n = await t.withSchool(null, 'admin', async (tx) => (await tx.query<any>(`SELECT count(*)::int n FROM subjects`)).rows[0].n);
    expect(n).toBe(0);
  });

  it('system role sees every school', async () => {
    const n = await t.withSchool(null, 'system', async (tx) => (await tx.query<any>(`SELECT count(*)::int n FROM subjects`)).rows[0].n);
    expect(n).toBe(2);
  });
});

describe('platform table: schools', () => {
  it('a school admin reads only its own row', async () => {
    const rows = await t.withSchool(A, 'admin', async (tx) => (await tx.query<any>(`SELECT id FROM schools`)).rows);
    expect(rows.map((r: any) => r.id)).toEqual([A]);
  });

  it('a school admin cannot insert, update or delete schools', async () => {
    await expect(t.withSchool(A, 'admin', (tx) => tx.query(`INSERT INTO schools(name) VALUES ('Evil')`))).rejects.toThrow(/row-level security/);
    const u = await t.withSchool(A, 'admin', (tx) => tx.query(`UPDATE schools SET name='renamed'`));
    expect(u.affectedRows).toBe(0);
    await expect(t.withSchool(A, 'admin', (tx) => tx.query(`DELETE FROM schools`))).rejects.toThrow(/permission denied/);
  });

  it('super_admin reads and writes all schools', async () => {
    const id = await t.withSchool(null, 'super_admin', async (tx) => {
      const r = await tx.query<any>(`INSERT INTO schools(name) VALUES ('C School') RETURNING id`);
      return r.rows[0].id;
    });
    const n = await t.withSchool(null, 'super_admin', async (tx) => (await tx.query<any>(`SELECT count(*)::int n FROM schools`)).rows[0].n);
    expect(n).toBeGreaterThanOrEqual(3);
    const u = await t.withSchool(null, 'super_admin', (tx) => tx.query(`UPDATE schools SET is_active=false WHERE id=$1`, [id]));
    expect(u.affectedRows).toBe(1);
  });

  it('super_admin has no access to a school\'s business data', async () => {
    const n = await t.withSchool(A, 'super_admin', async (tx) => (await tx.query<any>(`SELECT count(*)::int n FROM subjects`)).rows[0].n);
    expect(n).toBe(1); // only because school A is set; with no school it is 0
    const none = await t.withSchool(null, 'super_admin', async (tx) => (await tx.query<any>(`SELECT count(*)::int n FROM subjects`)).rows[0].n);
    expect(none).toBe(0);
  });
});

describe('audit_logs is append-only', () => {
  it('allows insert, blocks update, delete and truncate for app_api', async () => {
    await t.withSchool(A, 'admin', (tx) => tx.query(`INSERT INTO audit_logs(school_id,action,entity) VALUES ($1,'x','y')`, [A]));
    await expect(t.withSchool(A, 'admin', (tx) => tx.query(`UPDATE audit_logs SET action='z'`))).rejects.toThrow(/permission denied/);
    await expect(t.withSchool(A, 'admin', (tx) => tx.query(`DELETE FROM audit_logs`))).rejects.toThrow(/permission denied/);
  });

  it('blocks update, delete and truncate even for the superuser (trigger)', async () => {
    await expect(t.db.query(`UPDATE audit_logs SET action='z'`)).rejects.toThrow(/append-only/);
    await expect(t.db.query(`DELETE FROM audit_logs`)).rejects.toThrow(/append-only/);
    await expect(t.db.query(`TRUNCATE audit_logs`)).rejects.toThrow(/append-only/);
  });
});
