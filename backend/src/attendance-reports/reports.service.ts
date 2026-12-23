import { Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import { fromDb, monthBounds, schoolDate, toDb } from '../attendance/dates';
import { EntryRow, entryViews } from '../attendance/entry.view';
import { ApiError } from '../common/errors/api-error';
import { loadSection } from '../exams/section-data';
import { StudentAccessService } from '../students/student-access.service';
import type { Tx } from '../tenancy/prisma-client';
import { TeacherScopeService } from '../tenancy/teacher-scope.service';
import { TenantTx } from '../tenancy/tenant-tx';
import { toCsv } from './csv';

type Counts = { present: number; absent: number; late: number; leave: number };
const MAX_RANGE_DAYS = 400;
const LABEL: Record<string, string> = { present: 'Present', absent: 'Absent', late: 'Late', leave: 'Leave' };

export function countOf(rows: { status: string }[]): Counts {
  const c: Counts = { present: 0, absent: 0, late: 0, leave: 0 };
  for (const r of rows) c[r.status as keyof Counts] += 1;
  return c;
}
/**
 * (present + late) / days that count for this child, as "93.33". Leave days are left out, and so are days without an entry for
 * the child (admitted later in the month). Null when nothing is left to measure.
 */
export function percentage(c: Counts): string | null {
  const days = c.present + c.late + c.absent;
  return days ? new Decimal(c.present + c.late).times(100).div(days).toFixed(2, Decimal.ROUND_HALF_UP) : null;
}

/** Reports look only at saved days: scans on a day nobody saved are not counted. */
@Injectable()
export class AttendanceReportsService {
  constructor(private readonly tx: TenantTx, private readonly scope: TeacherScopeService, private readonly access: StudentAccessService) {}

  async daily(sectionId: string, date: string) { return (await this.loadDaily(sectionId, date)).report; }

  private async loadDaily(sectionId: string, date: string) {
    await this.scope.assertSection(sectionId);
    return this.tx.run(async (db) => {
      const sec = await loadSection(db, sectionId);
      const taken = !!(await db.attendanceDay.findFirst({ where: { sectionId, date: toDb(date) } }));
      const all = await db.attendance.findMany({ where: { date: toDb(date), OR: [{ sectionId }, { enrollmentId: { in: sec.students.map((s) => s.enrollmentId) } }] } });
      const rows = taken ? all.filter((r) => r.sectionId === sectionId) : [];
      const marked = new Set((taken ? all : []).map((r) => r.enrollmentId)); // a child who was in another section that day is not "unmarked" here
      const rolls = await this.rolls(db, rows, sec.students);
      rows.sort((a, b) => (rolls.get(a.enrollmentId)?.roll ?? Infinity) - (rolls.get(b.enrollmentId)?.roll ?? Infinity) || (rolls.get(a.enrollmentId)?.name ?? '').localeCompare(rolls.get(b.enrollmentId)?.name ?? ''));
      const views = await entryViews(db, rows), unmarked = sec.students.filter((s) => !marked.has(s.enrollmentId) && schoolDate(s.enrolledAt) <= date); // who joined later was not missing
      return {
        rolls, unmarked,
        report: { section_id: sectionId, date, taken, counts: { ...countOf(rows), unmarked: unmarked.length }, entries: rows.map((r) => views.get(r.id)!) },
      };
    });
  }

  async dailyCsv(sectionId: string, date: string) {
    const { report, rolls, unmarked } = await this.loadDaily(sectionId, date);
    return toCsv(['Roll no', 'Admission no', 'Name', 'Date', 'Status', 'Marked by', 'Correction reason'], [
      ...report.entries.map((e) => [rolls.get(e.enrollment_id)?.roll, rolls.get(e.enrollment_id)?.admissionNo, e.student_name, date, LABEL[e.status], e.source === 'qr' ? 'QR scan' : 'Manual', e.correction_reason]),
      ...unmarked.map((s) => [s.rollNo, s.admissionNo, s.name, date, 'Not marked', '', '']),
    ]);
  }

  async monthly(sectionId: string, month: string) {
    const { report } = await this.loadMonthly(sectionId, month);
    return report;
  }

  private async loadMonthly(sectionId: string, month: string) {
    await this.scope.assertSection(sectionId);
    return this.tx.run(async (db) => {
      const sec = await loadSection(db, sectionId), { from, to } = monthBounds(month), date = { gte: toDb(from), lte: toDb(to) };
      const days = (await db.attendanceDay.findMany({ where: { sectionId, date }, select: { date: true }, orderBy: { date: 'asc' } })).map((d) => d.date), dates = days.map(fromDb);
      const rows = days.length ? await db.attendance.findMany({ where: { sectionId, date: { in: days } }, select: { enrollmentId: true, status: true, date: true } }) : [];
      const rolls = await this.rolls(db, rows, sec.students), byChild = new Map<string, { status: string; date: Date }[]>();
      for (const r of rows) byChild.set(r.enrollmentId, [...(byChild.get(r.enrollmentId) ?? []), r]);
      const joined = new Map(sec.students.map((s) => [s.enrollmentId, schoolDate(s.enrolledAt)]));
      // A day the child was marked in another section, before moving here, is not missing.
      const elsewhere = new Map<string, number>();
      if (days.length) {
        const others = await db.attendance.findMany({ where: { sectionId: { not: sectionId }, enrollmentId: { in: [...joined.keys()] }, date: { in: days } }, select: { enrollmentId: true, date: true } });
        for (const o of others) if (fromDb(o.date) >= joined.get(o.enrollmentId)!) elsewhere.set(o.enrollmentId, (elsewhere.get(o.enrollmentId) ?? 0) + 1);
      }
      // Saved days since the child joined that have no entry for them. They are not in the percentage, so they are shown.
      const unmarked = (id: string) => (joined.has(id) ? Math.max(0, days.filter((d) => fromDb(d) >= joined.get(id)!).length - (byChild.get(id) ?? []).filter((r) => fromDb(r.date) >= joined.get(id)!).length - (elsewhere.get(id) ?? 0)) : 0);
      const list = [...rolls].map(([id, s]) => {
        const mine = byChild.get(id) ?? [], c = countOf(mine), on = new Map(mine.map((r) => [fromDb(r.date), r.status]));
        return { student_id: s.studentId, name: s.name, roll_no: s.roll, ...c, unmarked: unmarked(id), marks: dates.map((d) => on.get(d) ?? null), percentage: percentage(c) };
      });
      list.sort((a, b) => (a.roll_no ?? Infinity) - (b.roll_no ?? Infinity) || a.name.localeCompare(b.name));
      return { admissionNos: new Map([...rolls.values()].map((s) => [s.studentId, s.admissionNo])), report: { section_id: sectionId, month, days_taken: days.length, dates, rows: list } };
    });
  }

  async monthlyCsv(sectionId: string, month: string) {
    const { report: r, admissionNos } = await this.loadMonthly(sectionId, month);
    return toCsv(['Roll no', 'Admission no', 'Name', 'Month', 'Days taken', 'Present', 'Absent', 'Late', 'Leave', 'Not marked', 'Attendance %', ...r.dates.map((d) => String(Number(d.slice(8))))], // the day alone: Excel shows a whole date as ##### in a narrow column
      r.rows.map((s) => [s.roll_no, admissionNos.get(s.student_id), s.name, month, r.days_taken, s.present, s.absent, s.late, s.leave, s.unmarked, s.percentage, ...s.marks.map((m) => (m ? LABEL[m] : ''))]));
  }

  /** From the start of the current session to today unless asked otherwise. */
  student(id: string, q: { from?: string; to?: string }) {
    return this.tx.run(async (db) => {
      await this.access.load(db, id);
      const to = q.to ?? schoolDate(new Date());
      const year = q.from ? null : await db.academicYear.findFirst({ where: { isCurrent: true, deletedAt: null }, select: { startDate: true } });
      const start = year ? fromDb(year.startDate) : `${to.slice(0, 4)}-01-01`;
      const from = q.from ?? (start > to ? to : start);
      if (from > to) throw ApiError.validation([{ field: 'from', code: 'range', message: 'from must not be after to' }]);
      if ((toDb(to).getTime() - toDb(from).getTime()) / 86_400_000 > MAX_RANGE_DAYS) throw ApiError.validation([{ field: 'from', code: 'range', message: `Choose at most ${MAX_RANGE_DAYS} days` }]);
      const enrollments = (await db.enrollment.findMany({ where: { studentId: id }, select: { id: true } })).map((e) => e.id), date = { gte: toDb(from), lte: toDb(to) };
      const all = await db.attendance.findMany({ where: { enrollmentId: { in: enrollments }, date }, orderBy: { date: 'asc' } });
      const saved = new Set((await db.attendanceDay.findMany({ where: { date, sectionId: { in: [...new Set(all.map((r) => r.sectionId))] } }, select: { sectionId: true, date: true } })).map((d) => `${d.sectionId}:${fromDb(d.date)}`));
      const rows: EntryRow[] = all.filter((r) => saved.has(`${r.sectionId}:${fromDb(r.date)}`));
      const views = await entryViews(db, rows), c = countOf(rows);
      return { student_id: id, from, to, days_taken: rows.length, ...c, percentage: percentage(c), entries: rows.map((r) => views.get(r.id)!) };
    });
  }

  async studentCsv(id: string, q: { from?: string; to?: string }) {
    const r = await this.student(id, q);
    return toCsv(['Date', 'Name', 'Status', 'Marked by', 'Correction reason'], r.entries.map((e) => [e.date, e.student_name, LABEL[e.status], e.source === 'qr' ? 'QR scan' : 'Manual', e.correction_reason]));
  }

  /** The section's children now, plus any who have entries here and have since moved or left. */
  private async rolls(db: Tx, rows: { enrollmentId: string }[], now: { enrollmentId: string; studentId: string; name: string; rollNo: number | null; admissionNo: string }[]) {
    const out = new Map(now.map((s) => [s.enrollmentId, { studentId: s.studentId, name: s.name, roll: s.rollNo, admissionNo: s.admissionNo }]));
    const gone = [...new Set(rows.map((r) => r.enrollmentId))].filter((id) => !out.has(id));
    if (gone.length) for (const e of await db.enrollment.findMany({ where: { id: { in: gone } }, include: { student: { select: { name: true, admissionNo: true } } } })) out.set(e.id, { studentId: e.studentId, name: e.student.name, roll: null, admissionNo: e.student.admissionNo });
    return out;
  }
}
