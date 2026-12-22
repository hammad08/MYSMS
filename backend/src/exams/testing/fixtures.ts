import { randomUUID } from 'crypto';
import type { SeededSchool } from '../../common/testing/fixtures';
import type { TestDb } from '../../../test/db/harness';

export interface ExamFixture {
  yearId: string;
  csMaths: string; csEnglish: string; subjMaths: string; subjEnglish: string;
  students: { studentId: string; enrollmentId: string; name: string }[];
  /** A teacher assigned to section A for English only (subject-level assignment). */
  englishTeacherUserId: string;
}

/** Adds to a seeded school: English, class subjects (Maths, English), `n` students enrolled in section A, and an English-only teacher. */
export async function seedExam(t: TestDb, s: SeededSchool, n = 4, opts: { maxAll?: string } = {}): Promise<ExamFixture> {
  const q = (sql: string, p: unknown[]) => t.db.query(sql, p);
  const yearId = (await t.db.query<{ academic_year_id: string }>(`SELECT academic_year_id FROM classes WHERE id=$1`, [s.classId])).rows[0].academic_year_id;
  const subjEnglish = randomUUID(); const csMaths = randomUUID(); const csEnglish = randomUUID();
  await q(`INSERT INTO subjects(id, school_id, name) VALUES ($1,$2,'English')`, [subjEnglish, s.schoolId]);
  await q(`INSERT INTO class_subjects(id, school_id, class_id, subject_id, display_order) VALUES ($1,$2,$3,$4,1), ($5,$2,$3,$6,2)`, [csMaths, s.schoolId, s.classId, s.subjectId, csEnglish, subjEnglish]);
  const students: ExamFixture['students'] = [];
  for (let i = 1; i <= n; i++) {
    const studentId = randomUUID(); const enrollmentId = randomUUID(); const name = `Student ${i}`;
    await q(`INSERT INTO students(id, school_id, admission_no, name, gender, date_of_birth, father_name, whatsapp_number, whatsapp_opt_in) VALUES ($1,$2,$3,$4,'M','2015-01-01','Dad',$5,true)`,
      [studentId, s.schoolId, `${s.name}-${i}`, name, `+92300${String(1000000 + i)}`]);
    await q(`INSERT INTO enrollments(id, school_id, student_id, academic_year_id, section_id, roll_no) VALUES ($1,$2,$3,$4,$5,$6)`, [enrollmentId, s.schoolId, studentId, yearId, s.sectionA, i]);
    students.push({ studentId, enrollmentId, name });
  }
  if (opts.maxAll) for (const cs of [csMaths, csEnglish]) for (const term of [1, 2, 3]) await q(`INSERT INTO subject_term_max(school_id, class_subject_id, term_no, max_marks) VALUES ($1,$2,$3,$4)`, [s.schoolId, cs, term, opts.maxAll]);
  const englishTeacherUserId = randomUUID(); const staff = randomUUID();
  await q(`INSERT INTO staff_profiles(id, school_id, auth_user_id, role, name, email) VALUES ($1,$2,$3,'teacher','English Teacher',$4)`, [staff, s.schoolId, englishTeacherUserId, `eng@${s.name.toLowerCase()}.test`]);
  await q(`INSERT INTO teacher_assignments(school_id, staff_id, section_id, subject_id) VALUES ($1,$2,$3,$4)`, [s.schoolId, staff, s.sectionA, subjEnglish]);
  return { yearId, csMaths, csEnglish, subjMaths: s.subjectId, subjEnglish, students, englishTeacherUserId };
}
