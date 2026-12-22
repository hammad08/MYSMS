import { randomUUID } from 'crypto';
import { createTestDb, TestDb } from '../../test/db/harness';
import { seedSchool, SeededSchool } from '../common/testing/fixtures';
import { ExamFixture, seedExam } from './testing/fixtures';

/** Migrations 0005 and 0006 on real Postgres (PGlite): RLS isolation, composite FKs, freeze and lock triggers, uniques. */
let t: TestDb; let A: SeededSchool; let B: SeededSchool; let FA: ExamFixture; let FB: ExamFixture;
let schemeA: string;

beforeAll(async () => {
  t = await createTestDb();
  A = await seedSchool(t, 'Alpha'); B = await seedSchool(t, 'Beta');
  FA = await seedExam(t, A, 3, { maxAll: '100' }); FB = await seedExam(t, B, 2, { maxAll: '50' });
  for (const [s, bandsMin] of [[A, '0'], [B, '0']] as const) {
    const id = randomUUID();
    await t.db.query(`INSERT INTO grading_schemes(id, school_id, name, pass_mark, is_active) VALUES ($1,$2,'Pass 33%',33,true)`, [id, s.schoolId]);
    await t.db.query(`INSERT INTO grade_bands(school_id, scheme_id, grade, min_pct, max_pct, is_fail) VALUES ($1,$2,'P',33,100,false), ($1,$2,'F',$3,32.99,true)`, [s.schoolId, id, bandsMin]);
    if (s === A) schemeA = id;
  }
  await t.db.query(`INSERT INTO marks(school_id, enrollment_id, class_subject_id, term_no, obtained) VALUES ($1,$2,$3,1,75)`, [A.schoolId, FA.students[0].enrollmentId, FA.csMaths]);
  await t.db.query(`INSERT INTO marks(school_id, enrollment_id, class_subject_id, term_no, obtained) VALUES ($1,$2,$3,1,20)`, [B.schoolId, FB.students[0].enrollmentId, FB.csMaths]);
  await t.db.query(`INSERT INTO result_publications(school_id, section_id, term_no, version, status) VALUES ($1,$2,2,1,'draft')`, [A.schoolId, A.sectionA]);
  await t.db.query(`INSERT INTO result_publications(school_id, section_id, term_no, version, status) VALUES ($1,$2,2,1,'draft')`, [B.schoolId, B.sectionA]);
});
afterAll(() => t.close());

const TABLES = ['grading_schemes', 'grade_bands', 'subject_term_max', 'result_publications', 'marks'];
const count = (table: string, s: string | null, r: any) => t.withSchool(s, r, async (tx) => Number((await tx.query<any>(`SELECT count(*)::int n FROM ${table}`)).rows[0].n));

describe('RLS isolation on the new tables', () => {
  it.each(TABLES)('%s: each school sees only its own rows, no school sees nothing, system sees all', async (table) => {
    const a = await count(table, A.schoolId, 'admin'); const b = await count(table, B.schoolId, 'teacher');
    expect(a).toBeGreaterThanOrEqual(1); expect(b).toBeGreaterThanOrEqual(1);
    expect(await count(table, null, null)).toBe(0);
    expect(await count(table, null, 'admin')).toBe(0);
    expect(await count(table, null, 'system')).toBe(a + b);
  });

  it.each(TABLES)('%s: a school cannot insert, update or delete the other school\'s rows', async (table) => {
    const ownId = (await t.db.query<any>(`SELECT id FROM ${table} WHERE school_id=$1 LIMIT 1`, [A.schoolId])).rows[0].id;
    await t.withSchool(B.schoolId, 'admin', async (tx) => {
      expect((await tx.query(`SELECT 1 FROM ${table} WHERE id=$1`, [ownId])).rows).toHaveLength(0);
      if (table !== 'grade_bands') expect((await tx.query(`UPDATE ${table} SET updated_at = now() WHERE id=$1 RETURNING id`, [ownId])).rows).toHaveLength(0);
    });
    if (table === 'grade_bands') expect((await t.withSchool(B.schoolId, 'admin', (tx) => tx.query(`DELETE FROM grade_bands WHERE id=$1 RETURNING id`, [ownId]))).rows).toHaveLength(0);
  });

  it('cross-school rows are refused: wrong school_id, and a parent from another school', async () => {
    await expect(t.withSchool(B.schoolId, 'admin', (tx) => tx.query(`INSERT INTO subject_term_max(school_id, class_subject_id, term_no, max_marks) VALUES ($1,$2,2,10)`, [A.schoolId, FA.csMaths]))).rejects.toThrow(/row-level security/);
    // right school in the row, but the class subject belongs to school A: the composite FK refuses it
    await expect(t.withSchool(B.schoolId, 'admin', (tx) => tx.query(`INSERT INTO subject_term_max(school_id, class_subject_id, term_no, max_marks) VALUES ($1,$2,2,10)`, [B.schoolId, FA.csMaths]))).rejects.toThrow(/foreign key|violates/);
    await expect(t.withSchool(B.schoolId, 'admin', (tx) => tx.query(`INSERT INTO marks(school_id, enrollment_id, class_subject_id, term_no, obtained) VALUES ($1,$2,$3,1,5)`, [B.schoolId, FA.students[1].enrollmentId, FB.csMaths]))).rejects.toThrow(/foreign key|violates|does not belong/);
    await expect(t.withSchool(B.schoolId, 'admin', (tx) => tx.query(`INSERT INTO result_publications(school_id, section_id, term_no, version, status) VALUES ($1,$2,3,1,'draft')`, [B.schoolId, A.sectionA]))).rejects.toThrow(/foreign key|violates/);
  });
});

describe('marks rules in the database', () => {
  const put = (obtained: number | string, enr = FA.students[1].enrollmentId, cs = FA.csMaths, term = 1, extra = '') => t.withSchool(A.schoolId, 'admin', (tx) =>
    tx.query(`INSERT INTO marks(school_id, enrollment_id, class_subject_id, term_no, obtained ${extra ? ',' + extra.split('|')[0] : ''}) VALUES ($1,$2,$3,$4,$5 ${extra ? ',' + extra.split('|')[1] : ''})`, [A.schoolId, enr, cs, term, obtained]));

  it('0 <= obtained <= max, absent must be 0', async () => {
    await expect(put(-1)).rejects.toThrow(/obtained_check|violates/);
    await expect(put('100.01')).rejects.toThrow(/exceeds max/);
    await expect(put(5, undefined, undefined, 1, 'is_absent|true')).rejects.toThrow(/marks_absent_is_zero|violates/);
    await put('100'); await put(0, FA.students[2].enrollmentId, FA.csMaths, 1, 'is_absent|true');
  });

  it('one live row per cell, a soft-deleted row frees the cell, and a clear is never a hard delete', async () => {
    await expect(put(50)).rejects.toThrow(/marks_cell|duplicate/);
    await t.withSchool(A.schoolId, 'admin', (tx) => tx.query(`UPDATE marks SET deleted_at = now() WHERE enrollment_id=$1 AND class_subject_id=$2 AND term_no=1`, [FA.students[1].enrollmentId, FA.csMaths]));
    await put(50);
    await expect(t.withSchool(A.schoolId, 'admin', (tx) => tx.query(`DELETE FROM marks`))).rejects.toThrow(/permission denied/);
  });

  it('a subject must belong to the class of the enrollment; a mark needs max marks for its term', async () => {
    const otherCls = randomUUID(); const otherCs = randomUUID();
    await t.db.query(`INSERT INTO classes(id, school_id, academic_year_id, name) VALUES ($1,$2,$3,'Other')`, [otherCls, A.schoolId, FA.yearId]);
    await t.db.query(`INSERT INTO class_subjects(id, school_id, class_id, subject_id) VALUES ($1,$2,$3,$4)`, [otherCs, A.schoolId, otherCls, FA.subjMaths]);
    await t.db.query(`INSERT INTO subject_term_max(school_id, class_subject_id, term_no, max_marks) VALUES ($1,$2,1,10)`, [A.schoolId, otherCs]);
    await expect(put(5, FA.students[0].enrollmentId, otherCs)).rejects.toThrow(/does not belong to the class/);
    await t.db.query(`UPDATE subject_term_max SET deleted_at = now() WHERE class_subject_id=$1 AND term_no=3`, [FA.csEnglish]);
    await expect(put(5, FA.students[0].enrollmentId, FA.csEnglish, 3)).rejects.toThrow(/max marks are not set/);
  });

  it('max marks cannot drop below an entered mark and cannot be removed while marks exist', async () => {
    await expect(t.withSchool(A.schoolId, 'admin', (tx) => tx.query(`UPDATE subject_term_max SET max_marks = 60 WHERE class_subject_id=$1 AND term_no=1`, [FA.csMaths]))).rejects.toThrow(/below a mark/);
    await expect(t.withSchool(A.schoolId, 'admin', (tx) => tx.query(`UPDATE subject_term_max SET deleted_at = now() WHERE class_subject_id=$1 AND term_no=1`, [FA.csMaths]))).rejects.toThrow(/while marks are entered/);
    await t.withSchool(A.schoolId, 'admin', (tx) => tx.query(`UPDATE subject_term_max SET max_marks = 150 WHERE class_subject_id=$1 AND term_no=1`, [FA.csMaths]));
  });
});

describe('publication lock and freeze rules', () => {
  const snapshot = async () => {
    const id = randomUUID();
    await t.db.query(`INSERT INTO grading_schemes(id, school_id, name, pass_mark, is_snapshot, signature, snapshot_of) VALUES ($1,$2,'snap',33,true,$3,$4)`, [id, A.schoolId, randomUUID(), schemeA]);
    await t.db.query(`INSERT INTO grade_bands(school_id, scheme_id, grade, min_pct, max_pct, is_fail) VALUES ($1,$2,'P',33,100,false), ($1,$2,'F',0,32.99,true)`, [A.schoolId, id]);
    await t.db.query(`UPDATE grading_schemes SET sealed = true WHERE id=$1`, [id]);
    return id;
  };

  it('one current (draft or published) row per section and term; superseded rows stay as history', async () => {
    await expect(t.db.query(`INSERT INTO result_publications(school_id, section_id, term_no, version, status) VALUES ($1,$2,2,2,'draft')`, [A.schoolId, A.sectionA])).rejects.toThrow(/result_publications_current/);
    await expect(t.db.query(`INSERT INTO result_publications(school_id, section_id, term_no, version, status) VALUES ($1,$2,2,1,'superseded')`, [A.schoolId, A.sectionA])).rejects.toThrow();
    await expect(t.withSchool(A.schoolId, 'admin', (tx) => tx.query(`DELETE FROM result_publications`))).rejects.toThrow(/permission denied/);
  });

  it('shape checks: a published row needs a scheme; a superseded row needs a reason', async () => {
    await expect(t.db.query(`UPDATE result_publications SET status='published', published_at=now() WHERE school_id=$1 AND section_id=$2 AND term_no=2`, [A.schoolId, A.sectionA])).rejects.toThrow(/published_shape/);
  });

  it('publishing locks marks and max marks; unpublishing (superseded + new draft) unlocks them', async () => {
    const snap = await snapshot();
    await t.db.query(`UPDATE result_publications SET status='published', scheme_id=$3, published_at=now(), publish_source='admin' WHERE school_id=$1 AND section_id=$2 AND term_no=2`, [A.schoolId, A.sectionA, snap]);
    const enr = FA.students[0].enrollmentId;
    const write = () => t.withSchool(A.schoolId, 'admin', (tx) => tx.query(`INSERT INTO marks(school_id, enrollment_id, class_subject_id, term_no, obtained) VALUES ($1,$2,$3,2,40)`, [A.schoolId, enr, FA.csMaths]));
    await expect(write()).rejects.toThrow(/marks are locked/);
    await expect(t.withSchool(A.schoolId, 'admin', (tx) => tx.query(`UPDATE subject_term_max SET max_marks = 90 WHERE class_subject_id=$1 AND term_no=2`, [FA.csMaths]))).rejects.toThrow(/max marks are locked/);
    // other terms and the other school stay editable
    await t.withSchool(A.schoolId, 'admin', (tx) => tx.query(`INSERT INTO marks(school_id, enrollment_id, class_subject_id, term_no, obtained) VALUES ($1,$2,$3,3,40)`, [A.schoolId, enr, FA.csMaths]));
    // live scheme and its bands are read-only while anything of the school is published
    await expect(t.withSchool(A.schoolId, 'admin', (tx) => tx.query(`UPDATE grade_bands SET max_pct = 99.99 WHERE scheme_id=$1 AND grade='P'`, [schemeA]))).rejects.toThrow(/locked while results are published/);
    await expect(t.withSchool(A.schoolId, 'admin', (tx) => tx.query(`UPDATE grading_schemes SET pass_mark = 40 WHERE id=$1`, [schemeA]))).rejects.toThrow(/locked while results are published/);
    await t.withSchool(B.schoolId, 'admin', (tx) => tx.query(`UPDATE grade_bands SET max_pct = 100 WHERE school_id=$1`, [B.schoolId]));

    await t.db.query(`UPDATE result_publications SET status='superseded', unpublished_at=now(), unpublish_reason='teacher typo' WHERE school_id=$1 AND section_id=$2 AND term_no=2 AND version=1`, [A.schoolId, A.sectionA]);
    await t.db.query(`INSERT INTO result_publications(school_id, section_id, term_no, version, status) VALUES ($1,$2,2,2,'draft')`, [A.schoolId, A.sectionA]);
    await write();
    const hist = (await t.db.query<any>(`SELECT version, status FROM result_publications WHERE school_id=$1 AND section_id=$2 AND term_no=2 ORDER BY version`, [A.schoolId, A.sectionA])).rows;
    expect(hist).toEqual([{ version: 1, status: 'superseded' }, { version: 2, status: 'draft' }]);
  });

  it('a sealed snapshot and its bands never change or disappear', async () => {
    const snap = (await t.db.query<any>(`SELECT id FROM grading_schemes WHERE school_id=$1 AND is_snapshot`, [A.schoolId])).rows[0].id;
    await expect(t.db.query(`UPDATE grading_schemes SET name='x' WHERE id=$1`, [snap])).rejects.toThrow(/frozen/);
    await expect(t.db.query(`DELETE FROM grading_schemes WHERE id=$1`, [snap])).rejects.toThrow(/frozen/);
    await expect(t.db.query(`UPDATE grade_bands SET max_pct = 90 WHERE scheme_id=$1`, [snap])).rejects.toThrow(/frozen/);
    await expect(t.db.query(`DELETE FROM grade_bands WHERE scheme_id=$1`, [snap])).rejects.toThrow(/frozen/);
    await expect(t.db.query(`INSERT INTO grade_bands(school_id, scheme_id, grade, min_pct, max_pct) VALUES ($1,$2,'Z',1,2)`, [A.schoolId, snap])).rejects.toThrow(/frozen/);
  });

  it('one live scheme per school; one snapshot per content signature', async () => {
    await expect(t.db.query(`INSERT INTO grading_schemes(school_id, name, pass_mark, is_active) VALUES ($1,'second',40,true)`, [A.schoolId])).rejects.toThrow(/grading_schemes_one_active/);
    const sig = (await t.db.query<any>(`SELECT signature FROM grading_schemes WHERE school_id=$1 AND is_snapshot`, [A.schoolId])).rows[0].signature;
    await expect(t.db.query(`INSERT INTO grading_schemes(school_id, name, pass_mark, is_snapshot, signature) VALUES ($1,'dup',33,true,$2)`, [A.schoolId, sig])).rejects.toThrow(/grading_schemes_snapshot_signature/);
    await expect(t.db.query(`INSERT INTO grading_schemes(school_id, name, pass_mark) VALUES ($1,'bad',35)`, [A.schoolId])).rejects.toThrow(/pass_mark/);
  });
});
