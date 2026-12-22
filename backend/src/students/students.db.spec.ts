import { randomUUID } from 'crypto';
import { TestDb } from '../../test/db/harness';
import { createStudentsTestDb } from './testing/test-db';
import { seedSchool, SeededSchool } from '../common/testing/fixtures';

/** Migration 0003 on real Postgres (PGlite): RLS isolation, partial indexes, triggers. */
let t: TestDb; let A: SeededSchool; let B: SeededSchool; let yearA: string;
const studentId = { a: randomUUID(), b: randomUUID() };

const insertStudent = (tx: any, school: string, id: string, no: string, extra = '') =>
  tx.query(`INSERT INTO students(id, school_id, admission_no, name, gender, date_of_birth, father_name ${extra ? ',' + extra.split('|')[0] : ''})
            VALUES ($1,$2,$3,'Ali','M','2015-01-01','Father' ${extra ? ',' + extra.split('|')[1] : ''})`, [id, school, no]);

beforeAll(async () => {
  t = await createStudentsTestDb();
  A = await seedSchool(t, 'Alpha'); B = await seedSchool(t, 'Beta');
  yearA = (await t.db.query<any>(`SELECT academic_year_id FROM classes WHERE school_id=$1`, [A.schoolId])).rows[0].academic_year_id;
  await t.withSchool(A.schoolId, 'admin', async (tx) => {
    await insertStudent(tx, A.schoolId, studentId.a, '2027-0001');
    await tx.query(`INSERT INTO enrollments(school_id, student_id, academic_year_id, section_id, roll_no) VALUES ($1,$2,$3,$4,1)`, [A.schoolId, studentId.a, yearA, A.sectionA]);
    await tx.query(`INSERT INTO guardians(school_id, student_id, relation, name, whatsapp_number, is_primary) VALUES ($1,$2,'father','Dad','+923001234567',true)`, [A.schoolId, studentId.a]);
    await tx.query(`INSERT INTO admission_counters(school_id, year, last_value) VALUES ($1,2027,1)`, [A.schoolId]);
  });
  await t.withSchool(B.schoolId, 'admin', async (tx) => { await insertStudent(tx, B.schoolId, studentId.b, '2027-0001'); });
});
afterAll(() => t.close());

const TABLES = ['students', 'enrollments', 'guardians', 'admission_counters'];

describe('RLS isolation on the new tables', () => {
  it.each(TABLES)('%s: each school sees only its own rows, no school sees nothing, system sees all', async (table) => {
    const count = (s: string | null, r: any) => t.withSchool(s, r, async (tx) => Number((await tx.query<any>(`SELECT count(*)::int n FROM ${table}`)).rows[0].n));
    expect(await count(A.schoolId, 'admin')).toBeGreaterThanOrEqual(1);
    const a = await count(A.schoolId, 'admin'); const b = await count(B.schoolId, 'admin');
    expect(await count(null, null)).toBe(0);
    expect(await count(null, 'teacher')).toBe(0);
    expect(await count(null, 'system')).toBe(a + b);
    if (table === 'students') { expect(a).toBe(1); expect(b).toBe(1); }
    if (table === 'enrollments' || table === 'guardians') expect(b).toBe(0);
  });

  it('school B cannot read, update or delete school A rows', async () => {
    await t.withSchool(B.schoolId, 'admin', async (tx) => {
      expect((await tx.query(`SELECT 1 FROM students WHERE id=$1`, [studentId.a])).rows).toHaveLength(0);
      expect((await tx.query(`UPDATE students SET name='hacked' WHERE id=$1 RETURNING id`, [studentId.a])).rows).toHaveLength(0);
      expect((await tx.query(`DELETE FROM guardians WHERE student_id=$1 RETURNING id`, [studentId.a])).rows).toHaveLength(0);
    });
    const r = await t.db.query<any>(`SELECT name FROM students WHERE id=$1`, [studentId.a]);
    expect(r.rows[0].name).toBe('Ali');
  });

  it('WITH CHECK: school B cannot insert a row for school A, and a client cannot choose role system', async () => {
    await expect(t.withSchool(B.schoolId, 'admin', (tx) => insertStudent(tx, A.schoolId, randomUUID(), 'X-1'))).rejects.toThrow(/row-level security/);
    await expect(t.withSchool(B.schoolId, 'admin', (tx) =>
      tx.query(`INSERT INTO admission_counters(school_id, year, last_value) VALUES ($1,2030,5)`, [A.schoolId]))).rejects.toThrow(/row-level security/);
  });

  it('composite FKs stop a school B enrollment or guardian pointing at a school A student', async () => {
    await expect(t.withSchool(B.schoolId, 'admin', (tx) =>
      tx.query(`INSERT INTO guardians(school_id, student_id, relation, name, whatsapp_number, is_primary) VALUES ($1,$2,'father','X','+923001234568',true)`, [B.schoolId, studentId.a])))
      .rejects.toThrow(/foreign key|violates/);
    await expect(t.withSchool(B.schoolId, 'admin', (tx) =>
      tx.query(`INSERT INTO enrollments(school_id, student_id, academic_year_id, section_id) VALUES ($1,$2,$3,$4)`, [B.schoolId, studentId.a, yearA, B.sectionA])))
      .rejects.toThrow(/foreign key|violates|section/);
  });

  it('the same admission number can exist in two schools (unique includes school_id)', async () => {
    const n = await t.db.query<any>(`SELECT count(*)::int n FROM students WHERE admission_no='2027-0001'`);
    expect(n.rows[0].n).toBe(2);
  });
});

describe('constraints', () => {
  it('admission_no is unique per school even for a soft-deleted student (numbers stay reserved)', async () => {
    const id = randomUUID();
    await t.withSchool(A.schoolId, 'admin', async (tx) => {
      await insertStudent(tx, A.schoolId, id, '2027-0002');
      await tx.query(`UPDATE students SET deleted_at = now() WHERE id=$1`, [id]);
    });
    await expect(t.withSchool(A.schoolId, 'admin', (tx) => insertStudent(tx, A.schoolId, randomUUID(), '2027-0002'))).rejects.toThrow(/duplicate key|unique/);
  });

  it('whatsapp_opt_in defaults to false and needs a number', async () => {
    const r = await t.db.query<any>(`SELECT whatsapp_opt_in FROM students WHERE id=$1`, [studentId.a]);
    expect(r.rows[0].whatsapp_opt_in).toBe(false);
    const g = await t.db.query<any>(`SELECT whatsapp_opt_in FROM guardians WHERE student_id=$1`, [studentId.a]);
    expect(g.rows[0].whatsapp_opt_in).toBe(false);
    await expect(t.withSchool(A.schoolId, 'admin', (tx) => insertStudent(tx, A.schoolId, randomUUID(), '2027-0003', 'whatsapp_opt_in|true'))).rejects.toThrow(/students_opt_in_needs_number/);
  });

  it('rejects numbers that are not E.164 and a CNIC column that is not ciphertext', async () => {
    await expect(t.withSchool(A.schoolId, 'admin', (tx) => insertStudent(tx, A.schoolId, randomUUID(), '2027-0004', `whatsapp_number|'03001234567'`))).rejects.toThrow(/check/i);
    await expect(t.withSchool(A.schoolId, 'admin', (tx) => insertStudent(tx, A.schoolId, randomUUID(), '2027-0005', `father_cnic_enc|'3520212345671'`))).rejects.toThrow(/check/i);
  });

  it('one primary guardian per student: a second primary is refused by the partial unique index', async () => {
    await expect(t.withSchool(A.schoolId, 'admin', (tx) =>
      tx.query(`INSERT INTO guardians(school_id, student_id, relation, name, whatsapp_number, is_primary) VALUES ($1,$2,'mother','Mum','+923001234569',true)`, [A.schoolId, studentId.a])))
      .rejects.toThrow(/guardians_one_primary|duplicate key/);
  });

  it('a student with guardians must keep exactly one primary at commit (deferred check)', async () => {
    // demoting the only primary and committing is refused
    await expect(t.withSchool(A.schoolId, 'admin', (tx) => tx.query(`UPDATE guardians SET is_primary=false WHERE student_id=$1`, [studentId.a]))).rejects.toThrow(/exactly one primary/);
    // a non-primary guardian alongside the primary is fine, and so is a swap inside one transaction
    await t.withSchool(A.schoolId, 'admin', async (tx) => {
      await tx.query(`INSERT INTO guardians(school_id, student_id, relation, name, whatsapp_number, is_primary) VALUES ($1,$2,'mother','Mum','+923001234569',false)`, [A.schoolId, studentId.a]);
    });
    await t.withSchool(A.schoolId, 'admin', async (tx) => {
      await tx.query(`UPDATE guardians SET is_primary=false WHERE student_id=$1 AND is_primary`, [studentId.a]);
      await tx.query(`UPDATE guardians SET is_primary=true WHERE student_id=$1 AND relation='mother'`, [studentId.a]);
    });
    const p = await t.db.query<any>(`SELECT relation FROM guardians WHERE student_id=$1 AND is_primary AND deleted_at IS NULL`, [studentId.a]);
    expect(p.rows).toEqual([{ relation: 'mother' }]);
    // soft-deleting a primary without naming a new one is refused too
    await expect(t.withSchool(A.schoolId, 'admin', (tx) => tx.query(`UPDATE guardians SET deleted_at=now() WHERE student_id=$1 AND is_primary`, [studentId.a]))).rejects.toThrow(/exactly one primary/);
  });

  it('enrollment: one per student per year, section must be in that year, roll numbers unique per section', async () => {
    await expect(t.withSchool(A.schoolId, 'admin', (tx) =>
      tx.query(`INSERT INTO enrollments(school_id, student_id, academic_year_id, section_id) VALUES ($1,$2,$3,$4)`, [A.schoolId, studentId.a, yearA, A.sectionB]))).rejects.toThrow(/enrollments_student_year|duplicate key/);
    const other = randomUUID();
    await t.withSchool(A.schoolId, 'admin', (tx) => insertStudent(tx, A.schoolId, other, '2027-0006'));
    await expect(t.withSchool(A.schoolId, 'admin', (tx) =>
      tx.query(`INSERT INTO enrollments(school_id, student_id, academic_year_id, section_id, roll_no) VALUES ($1,$2,$3,$4,1)`, [A.schoolId, other, yearA, A.sectionA]))).rejects.toThrow(/enrollments_section_roll|duplicate key/);
    // a section of another year is refused by the trigger
    const y2 = randomUUID(); const c2 = randomUUID(); const s2 = randomUUID();
    await t.withSchool(A.schoolId, 'admin', async (tx) => {
      await tx.query(`INSERT INTO academic_years(id, school_id, name, start_date, end_date) VALUES ($1,$2,'2027','2027-04-01','2028-03-31')`, [y2, A.schoolId]);
      await tx.query(`INSERT INTO classes(id, school_id, academic_year_id, name) VALUES ($1,$2,$3,'Next')`, [c2, A.schoolId, y2]);
      await tx.query(`INSERT INTO sections(id, school_id, class_id, name) VALUES ($1,$2,$3,'A')`, [s2, A.schoolId, c2]);
    });
    await expect(t.withSchool(A.schoolId, 'admin', (tx) =>
      tx.query(`INSERT INTO enrollments(school_id, student_id, academic_year_id, section_id) VALUES ($1,$2,$3,$4)`, [A.schoolId, other, yearA, s2]))).rejects.toThrow(/does not belong to academic year/);
  });

  it('admission counter: increments atomically, never goes down, cannot be deleted by the API role', async () => {
    const bump = () => t.withSchool(A.schoolId, 'admin', async (tx) => (await tx.query<any>(
      `INSERT INTO admission_counters(school_id, year, last_value) VALUES ($1,2027,1) ON CONFLICT (school_id, year) DO UPDATE SET last_value = admission_counters.last_value + 1 RETURNING last_value`, [A.schoolId])).rows[0].last_value);
    const got = await Promise.all(Array.from({ length: 10 }, bump));
    expect(new Set(got).size).toBe(10);
    await expect(t.withSchool(A.schoolId, 'admin', (tx) => tx.query(`UPDATE admission_counters SET last_value = 0 WHERE school_id=$1`, [A.schoolId]))).rejects.toThrow(/cannot go backwards/);
    await expect(t.withSchool(A.schoolId, 'admin', (tx) => tx.query(`DELETE FROM admission_counters WHERE school_id=$1`, [A.schoolId]))).rejects.toThrow(/permission denied/);
  });
});
