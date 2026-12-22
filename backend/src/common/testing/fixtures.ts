import { randomUUID } from 'crypto';
import { TestDb } from '../../../test/db/harness';

export interface SeededSchool {
  schoolId: string; name: string; classId: string; sectionA: string; sectionB: string; subjectId: string;
  adminUserId: string; teacherUserId: string; teacherStaffId: string;
}

/** One school with an admin, a teacher assigned to sectionA (whole section), a class with two sections and a subject. */
export async function seedSchool(t: TestDb, name: string): Promise<SeededSchool> {
  const schoolId = await t.createSchool(name);
  const adminUserId = randomUUID(); const teacherUserId = randomUUID();
  const ids = { year: randomUUID(), cls: randomUUID(), a: randomUUID(), b: randomUUID(), subj: randomUUID(), staff: randomUUID(), adminStaff: randomUUID() };
  await t.withSchool(schoolId, 'admin', async (tx) => {
    await tx.query(`INSERT INTO academic_years(id, school_id, name, start_date, end_date, is_current) VALUES ($1,$2,'2026','2026-04-01','2027-03-31',true)`, [ids.year, schoolId]);
    await tx.query(`INSERT INTO classes(id, school_id, academic_year_id, name) VALUES ($1,$2,$3,$4)`, [ids.cls, schoolId, ids.year, `Class of ${name}`]);
    await tx.query(`INSERT INTO sections(id, school_id, class_id, name) VALUES ($1,$2,$3,'A'), ($4,$2,$3,'B')`, [ids.a, schoolId, ids.cls, ids.b]);
    await tx.query(`INSERT INTO subjects(id, school_id, name) VALUES ($1,$2,'Maths')`, [ids.subj, schoolId]);
    await tx.query(`INSERT INTO staff_profiles(id, school_id, auth_user_id, role, name, email) VALUES ($1,$2,$3,'admin',$4,$5), ($6,$2,$7,'teacher',$8,$9)`,
      [ids.adminStaff, schoolId, adminUserId, `${name} Admin`, `admin@${name.toLowerCase()}.test`, ids.staff, teacherUserId, `${name} Teacher`, `teacher@${name.toLowerCase()}.test`]);
    await tx.query(`INSERT INTO teacher_assignments(school_id, staff_id, section_id) VALUES ($1,$2,$3)`, [schoolId, ids.staff, ids.a]);
  });
  return { schoolId, name, classId: ids.cls, sectionA: ids.a, sectionB: ids.b, subjectId: ids.subj, adminUserId, teacherUserId, teacherStaffId: ids.staff };
}
