import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../auth/prisma.service';
import { TeacherScopeService } from '../../auth/teacher-scope.service';
import { forbidden, notFound, validation } from '../../auth/errors';
import type { AuthUser } from '../../auth/auth.types';
import { DEFAULT_TIMEZONE } from '../../settings/settings.service';
import { addDays, dateToDb, dbToDate, isValidDateString, localDateString, localParts } from '../date.util';
import { toCsv } from './csv.util';
import { DEFAULT_WEEKLY_OFF_DAYS, REPORT_NOTES, attendancePercent, daysBetweenInclusive, isWeeklyOff, monthBounds } from './working-days';

export const MAX_STUDENT_RANGE_DAYS = 366;
type Status = 'present' | 'late' | 'absent' | 'leave';
type Counts = Record<Status | 'not_recorded', number>;
const emptyCounts = (): Counts => ({ present: 0, late: 0, absent: 0, leave: 0, not_recorded: 0 });
const withAlias = (c: Counts) => ({ ...c, unmarked: c.not_recorded });

interface Ctx { sessionId: string; tz: string }
export interface CsvResult { filename: string; csv: string }

/** Only these student fields are ever selected: no guardians, phones, address or dob. */
const STUDENT_SELECT = { id: true, admission_no: true, full_name: true, photo_url: true } as const;

const ref = (s: any, roll?: string | null) => ({
  id: s.id, admission_no: s.admission_no, full_name: s.full_name, ...(roll ? { roll_no: roll } : {}), ...(s.photo_url ? { photo_url: s.photo_url } : {}),
});
const byRoll = (a: { roll_no?: string | null; student: any }, b: { roll_no?: string | null; student: any }) =>
  (a.roll_no ?? '').localeCompare(b.roll_no ?? '', undefined, { numeric: true }) || a.student.full_name.localeCompare(b.student.full_name);

@Injectable()
export class AttendanceReportsService {
  constructor(private readonly prisma: PrismaService, private readonly scope: TeacherScopeService) {}

  private async ctx(): Promise<Ctx> {
    const session = await this.prisma.academicSession.findFirst({ where: { is_current: true }, select: { id: true } });
    if (!session) throw notFound('No current academic session');
    const s = await this.prisma.attendanceSetting.findUnique({ where: { session_id: session.id } });
    return { sessionId: session.id, tz: s?.timezone ?? DEFAULT_TIMEZONE };
  }

  private requireStaff(user: AuthUser) {
    if (user.role !== 'admin' && user.role !== 'teacher') throw forbidden();
  }

  private async roster(c: Ctx, classId: string, sectionId: string) {
    const rows: any[] = await this.prisma.enrollment.findMany({
      where: { session_id: c.sessionId, class_id: classId, section_id: sectionId, student: { is_active: true } },
      select: { roll_no: true, student: { select: STUDENT_SELECT } },
    });
    return rows.sort(byRoll);
  }

  private sectionRecords(c: Ctx, classId: string, sectionId: string, gte: Date, lte: Date): Promise<any[]> {
    return this.prisma.attendanceRecord.findMany({
      where: { session_id: c.sessionId, date: { gte, lte }, student: { enrollments: { some: { session_id: c.sessionId, class_id: classId, section_id: sectionId } } } },
      select: { student_id: true, date: true, status: true, source: true, scanned_at: true },
    });
  }

  // ---------- daily ----------
  async daily(user: AuthUser, q: { date: string; class: string; section: string }) {
    this.requireStaff(user);
    if (!isValidDateString(q.date)) throw validation('Invalid date', [{ field: 'date', message: 'date must be a real YYYY-MM-DD date' }]);
    const c = await this.ctx();
    await this.scope.assertAccess(user, { classId: q.class, sectionId: q.section, sessionId: c.sessionId });

    const day = dateToDb(q.date);
    const [roster, records, closure] = await Promise.all([
      this.roster(c, q.class, q.section),
      this.sectionRecords(c, q.class, q.section, day, day),
      this.prisma.attendanceDayClosure.findUnique({ where: { session_id_class_id_section_id_date: { session_id: c.sessionId, class_id: q.class, section_id: q.section, date: day } } }),
    ]);
    const byStudent = new Map<string, any>(records.map((r) => [r.student_id, r]));
    const totals = emptyCounts();
    const rows = roster.map((e) => {
      const r = byStudent.get(e.student.id);
      const status: Status | 'not_recorded' = r ? r.status : 'not_recorded';
      totals[status]++;
      return {
        student: ref(e.student, e.roll_no),
        date: q.date,
        status,
        source: r ? (r.source as 'qr' | 'manual') : null,
        scanned_at: r?.scanned_at ? new Date(r.scanned_at).toISOString() : null,
        scan_time: r?.scanned_at ? this.localTime(new Date(r.scanned_at), c.tz) : null,
      };
    });
    return {
      date: q.date,
      class_id: q.class,
      section_id: q.section,
      day_closed: !!closure,
      closed_at: closure?.confirmed_at ? new Date(closure.confirmed_at).toISOString() : null,
      weekly_off: isWeeklyOff(q.date),
      // Unscanned students on an open day are pending teacher review, never absent.
      pending_review: !closure && totals.not_recorded > 0,
      totals: { ...withAlias(totals), total: rows.length },
      rows,
      notes: ['not_recorded means no record exists. It is pending review and is never counted as absent; absent only appears after a teacher marks it or closes the day.'],
    };
  }

  private localTime(d: Date, tz: string): string {
    const p = localParts(d, tz);
    const t = (n: number) => String(n).padStart(2, '0');
    return `${t(p.hour)}:${t(p.minute)}:${t(p.second)}`;
  }

  dailyCsv(rep: Awaited<ReturnType<AttendanceReportsService['daily']>>): CsvResult {
    return {
      filename: `attendance-daily-${rep.date}.csv`,
      csv: toCsv(
        ['date', 'roll_no', 'admission_no', 'student_name', 'status', 'source', 'scan_time', 'day_closed'],
        rep.rows.map((r) => [rep.date, r.student.roll_no ?? '', r.student.admission_no, r.student.full_name, r.status, r.source ?? '', r.scan_time ?? '', rep.day_closed ? 'yes' : 'no']),
      ),
    };
  }

  // ---------- monthly ----------
  async monthly(user: AuthUser, q: { month: string; class: string; section: string }) {
    this.requireStaff(user);
    const c = await this.ctx();
    await this.scope.assertAccess(user, { classId: q.class, sectionId: q.section, sessionId: c.sessionId });

    const { from, to } = monthBounds(q.month);
    const [roster, records] = await Promise.all([this.roster(c, q.class, q.section), this.sectionRecords(c, q.class, q.section, dateToDb(from), dateToDb(to))]);

    const workDays = new Set<string>();
    const perStudent = new Map<string, Map<string, any>>();
    let excluded = 0;
    for (const r of records) {
      const d = dbToDate(r.date);
      if (isWeeklyOff(d)) { excluded++; continue; }
      workDays.add(d);
      if (!perStudent.has(r.student_id)) perStudent.set(r.student_id, new Map());
      perStudent.get(r.student_id)!.set(d, r);
    }
    const workingDays = workDays.size;
    const rows = roster.map((e) => {
      const counts = emptyCounts();
      for (const r of perStudent.get(e.student.id)?.values() ?? []) counts[r.status as Status]++;
      counts.not_recorded = workingDays - (counts.present + counts.late + counts.absent + counts.leave);
      return { student: ref(e.student, e.roll_no), counts: withAlias(counts), working_days: workingDays, attendance_percent: attendancePercent(counts.present, counts.late, workingDays, counts.leave) };
    });
    return {
      month: q.month, from, to, class_id: q.class, section_id: q.section,
      working_days: workingDays,
      working_day_dates: [...workDays].sort(),
      weekly_off_days: [...DEFAULT_WEEKLY_OFF_DAYS],
      excluded_records: excluded,
      rows,
      notes: [...REPORT_NOTES],
    };
  }

  monthlyCsv(rep: Awaited<ReturnType<AttendanceReportsService['monthly']>>): CsvResult {
    return {
      filename: `attendance-monthly-${rep.month}.csv`,
      csv: toCsv(
        ['month', 'roll_no', 'admission_no', 'student_name', 'present', 'late', 'absent', 'leave', 'not_recorded', 'working_days', 'attendance_percent'],
        rep.rows.map((r) => [rep.month, r.student.roll_no ?? '', r.student.admission_no, r.student.full_name, r.counts.present, r.counts.late, r.counts.absent, r.counts.leave, r.counts.not_recorded, r.working_days, r.attendance_percent ?? '']),
      ),
    };
  }

  // ---------- student-wise ----------
  /** Default: current month. Only `from` -> that month's end; only `to` -> that month's start. Max 366 days. */
  private resolveRange(from: string | undefined, to: string | undefined, today: string) {
    for (const [f, v] of [['from', from], ['to', to]] as const) {
      if (v !== undefined && !isValidDateString(v)) throw validation('Invalid date', [{ field: f, message: `${f} must be a real YYYY-MM-DD date` }]);
    }
    let a = from, b = to;
    if (!a && !b) ({ from: a, to: b } = monthBounds(today.slice(0, 7)));
    else if (a && !b) b = monthBounds(a.slice(0, 7)).to;
    else if (!a && b) a = `${b.slice(0, 7)}-01`;
    if (a! > b!) throw validation('Invalid range', [{ field: 'from', message: 'from must not be after to' }]);
    if (daysBetweenInclusive(a!, b!) > MAX_STUDENT_RANGE_DAYS) throw validation('Range too long', [{ field: 'to', message: `range cannot exceed ${MAX_STUDENT_RANGE_DAYS} days` }]);
    return { from: a!, to: b! };
  }

  async student(user: AuthUser, studentId: string, q: { from?: string; to?: string }) {
    this.requireStaff(user);
    const c = await this.ctx();
    const { from, to } = this.resolveRange(q.from, q.to, localDateString(new Date(), c.tz));

    const st: any = await this.prisma.student.findUnique({
      where: { id: studentId },
      select: { ...STUDENT_SELECT, enrollments: { where: { session_id: c.sessionId }, select: { class_id: true, section_id: true, roll_no: true } } },
    });
    if (!st) throw notFound('Student not found');
    const enr = st.enrollments?.[0];
    if (user.role === 'teacher') {
      // A teacher may only see students of a section they are assigned to; an unenrolled student is not theirs.
      if (!enr) throw forbidden('You are not assigned to this student\'s section');
      await this.scope.assertAccess(user, { classId: enr.class_id, sectionId: enr.section_id, sessionId: c.sessionId });
    }

    const gte = dateToDb(from), lte = dateToDb(to);
    const own: any[] = await this.prisma.attendanceRecord.findMany({
      where: { student_id: studentId, date: { gte, lte } },
      select: { date: true, status: true, source: true, scanned_at: true },
    });
    const sectionDays: any[] = enr
      ? await this.prisma.attendanceRecord.findMany({
          where: { session_id: c.sessionId, date: { gte, lte }, student: { enrollments: { some: { session_id: c.sessionId, class_id: enr.class_id, section_id: enr.section_id } } } },
          select: { date: true }, distinct: ['date'],
        })
      : own;
    const workDays = new Set(sectionDays.map((r) => dbToDate(r.date)).filter((d) => !isWeeklyOff(d)));
    const ownByDate = new Map(own.map((r) => [dbToDate(r.date), r]));

    const counts = emptyCounts();
    const records: any[] = [];
    let excluded = 0;
    for (let d = from; d <= to; d = addDays(d, 1)) {
      const r = ownByDate.get(d);
      if (workDays.has(d)) {
        const status: Status | 'not_recorded' = r ? r.status : 'not_recorded';
        counts[status]++;
        records.push(this.dayRow(d, status, r, c.tz, true));
      } else if (r) {
        excluded++;
        records.push(this.dayRow(d, r.status, r, c.tz, false));
      }
    }
    return {
      student: ref(st, enr?.roll_no),
      from, to,
      working_days: workDays.size,
      counts: withAlias(counts),
      attendance_percent: attendancePercent(counts.present, counts.late, workDays.size, counts.leave),
      excluded_records: excluded,
      records,
      notes: [...REPORT_NOTES],
    };
  }

  private dayRow(date: string, status: string, r: any, tz: string, counted: boolean) {
    return {
      date, status,
      source: r ? (r.source as 'qr' | 'manual') : null,
      scanned_at: r?.scanned_at ? new Date(r.scanned_at).toISOString() : null,
      scan_time: r?.scanned_at ? this.localTime(new Date(r.scanned_at), tz) : null,
      counted,
    };
  }

  studentCsv(rep: Awaited<ReturnType<AttendanceReportsService['student']>>): CsvResult {
    return {
      filename: `attendance-student-${rep.student.admission_no}-${rep.from}_${rep.to}.csv`.replace(/[^A-Za-z0-9._-]/g, '_'),
      csv: toCsv(
        ['date', 'admission_no', 'student_name', 'status', 'source', 'scan_time', 'counted'],
        rep.records.map((r) => [r.date, rep.student.admission_no, rep.student.full_name, r.status, r.source ?? '', r.scan_time ?? '', r.counted ? 'yes' : 'no']),
      ),
    };
  }
}
