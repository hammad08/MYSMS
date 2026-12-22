import { ApiError } from '../common/errors/api-error';
import type { Tx } from '../tenancy/prisma-client';
import { D, Dec } from './decimal';
import type { MissingCell } from './errors';

export interface StudentRow { enrollmentId: string; enrolledAt: Date; studentId: string; admissionNo: string; name: string; rollNo: number | null; whatsappNumber: string | null; whatsappOptIn: boolean }
export interface SubjectRow { classSubjectId: string; subjectId: string; name: string }
export interface SectionData {
  sectionId: string; sectionName: string; classId: string; className: string; academicYearId: string; yearName: string;
  students: StudentRow[]; subjects: SubjectRow[];
}
export interface MarkRow { obtained: Dec; isAbsent: boolean; updatedByName: string | null; updatedAt: Date }

export const cellKey = (enrollmentId: string, classSubjectId: string) => `${enrollmentId}:${classSubjectId}`;

/** Section with its class, session, active students (roll order) and the class's subjects. 404 when the section does not exist. */
export async function loadSection(db: Tx, sectionId: string): Promise<SectionData> {
  const sec = await db.section.findFirst({ where: { id: sectionId, deletedAt: null }, include: { class: { include: { academicYear: true } } } });
  if (!sec) throw ApiError.notFound('Section not found');
  const [enrollments, subjects] = await Promise.all([
    db.enrollment.findMany({ where: { sectionId, deletedAt: null, student: { deletedAt: null } }, include: { student: { select: { id: true, name: true, admissionNo: true, whatsappNumber: true, whatsappOptIn: true } } } }),
    db.classSubject.findMany({ where: { classId: sec.classId, deletedAt: null, subject: { deletedAt: null } }, include: { subject: { select: { name: true } } }, orderBy: [{ displayOrder: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }] }),
  ]);
  enrollments.sort((a, b) => (a.rollNo ?? Infinity) - (b.rollNo ?? Infinity) || a.student.name.localeCompare(b.student.name) || a.id.localeCompare(b.id));
  return {
    sectionId, sectionName: sec.name, classId: sec.classId, className: sec.class.name, academicYearId: sec.class.academicYearId, yearName: sec.class.academicYear.name,
    students: enrollments.map((e) => ({ enrollmentId: e.id, enrolledAt: e.createdAt, studentId: e.studentId, admissionNo: e.student.admissionNo, name: e.student.name, rollNo: e.rollNo, whatsappNumber: e.student.whatsappNumber, whatsappOptIn: e.student.whatsappOptIn })),
    subjects: subjects.map((c) => ({ classSubjectId: c.id, subjectId: c.subjectId, name: c.subject.name })),
  };
}

/** Max marks per class subject for one term (only the subjects that have one). */
export async function loadMax(db: Tx, classSubjectIds: string[], termNo: number): Promise<Map<string, Dec>> {
  const rows = classSubjectIds.length ? await db.subjectTermMax.findMany({ where: { classSubjectId: { in: classSubjectIds }, termNo, deletedAt: null } }) : [];
  return new Map(rows.map((r) => [r.classSubjectId, new D(String(r.maxMarks))]));
}

/** Live marks of the given enrollments for one term, keyed by cellKey. */
export async function loadMarks(db: Tx, enrollmentIds: string[], termNo: number, classSubjectIds?: string[]): Promise<Map<string, MarkRow>> {
  if (!enrollmentIds.length) return new Map();
  const rows = await db.mark.findMany({ where: { enrollmentId: { in: enrollmentIds }, termNo, deletedAt: null, ...(classSubjectIds ? { classSubjectId: { in: classSubjectIds } } : {}) } });
  return new Map(rows.map((r) => [cellKey(r.enrollmentId, r.classSubjectId), { obtained: new D(String(r.obtained)), isAbsent: r.isAbsent, updatedByName: r.updatedByName, updatedAt: r.updatedAt }]));
}

/** Cells without a mark or ABS, plus subjects with no max marks set. Empty section or class with no subjects is reported as `empty`. */
export function missingCells(sec: SectionData, marks: Map<string, MarkRow>, max: Map<string, Dec>): { missing: MissingCell[]; noMax: SubjectRow[]; total: number; entered: number; empty: boolean } {
  const missing: MissingCell[] = [];
  let entered = 0;
  for (const st of sec.students) for (const sub of sec.subjects) {
    if (marks.has(cellKey(st.enrollmentId, sub.classSubjectId))) entered += 1;
    else missing.push({ enrollment_id: st.enrollmentId, student_id: st.studentId, student_name: st.name, class_subject_id: sub.classSubjectId, subject_name: sub.name });
  }
  return { missing, noMax: sec.subjects.filter((s) => !max.has(s.classSubjectId)), total: sec.students.length * sec.subjects.length, entered, empty: sec.students.length === 0 || sec.subjects.length === 0 };
}
