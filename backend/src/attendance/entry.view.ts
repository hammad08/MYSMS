import type { Tx } from '../tenancy/prisma-client';
import { fromDb } from './dates';

/** What every endpoint needs to show an entry: the student through the enrollment, and the latest correction. */
export async function entryViews(db: Tx, rows: EntryRow[]): Promise<Map<string, EntryView>> {
  if (!rows.length) return new Map();
  const [enrollments, corrections] = await Promise.all([
    db.enrollment.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.enrollmentId))] } }, select: { id: true, studentId: true, rollNo: true, student: { select: { name: true } } } }),
    db.attendanceCorrection.findMany({ where: { attendanceId: { in: rows.map((r) => r.id) } }, orderBy: { createdAt: 'asc' }, select: { attendanceId: true, reason: true, createdAt: true } }),
  ]);
  const students = new Map(enrollments.map((e) => [e.id, e]));
  const latest = new Map(corrections.map((c) => [c.attendanceId, c])); // ascending, so the latest stays
  return new Map(rows.map((r) => {
    const e = students.get(r.enrollmentId)!;
    return [r.id, {
      id: r.id, enrollment_id: r.enrollmentId, student_id: e.studentId, student_name: e.student.name, roll_no: e.rollNo, date: fromDb(r.date), status: r.status, source: r.source,
      marked_at: r.markedAt.toISOString(), marked_by: r.markedBy, marked_by_name: r.markedByName, client_uuid: r.clientUuid, corrected: latest.has(r.id),
      corrected_at: latest.get(r.id)?.createdAt.toISOString() ?? null, correction_reason: latest.get(r.id)?.reason ?? null,
    }];
  }));
}

export interface EntryRow {
  id: string; enrollmentId: string; sectionId: string; date: Date; status: string; source: string; markedAt: Date; markedBy: string; markedByName: string | null; clientUuid: string | null; correctedRole: string | null;
}
export interface EntryView {
  id: string; enrollment_id: string; student_id: string; student_name: string; roll_no: number | null; date: string; status: string; source: string;
  marked_at: string; marked_by: string; marked_by_name: string | null; client_uuid: string | null; corrected: boolean; corrected_at: string | null; correction_reason: string | null;
}
