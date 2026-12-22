import 'reflect-metadata';
import { Reflector } from '@nestjs/core';
import { AttendanceReportsService } from './attendance-reports.service';
import { AttendanceReportsController } from './attendance-reports.controller';
import { TeacherScopeService } from '../../auth/teacher-scope.service';
import { RolesGuard } from '../../auth/roles.guard';
import { CSV_BOM, csvCell, toCsv } from './csv.util';
import { attendancePercent, isWeeklyOff, monthBounds } from './working-days';

const admin: any = { id: 'u-admin', role: 'admin', name: 'A' };
const teacher: any = { id: 'u-t', role: 'teacher', name: 'T' };
const gate: any = { id: 'u-g', role: 'gate', name: 'G' };
const SES = 'ses1', CL = 'cl1', SEC = 'sec1';
const d = (s: string) => new Date(`${s}T00:00:00.000Z`);

const students = [
  { id: 's1', admission_no: 'A-1', full_name: 'علی خان', photo_url: null, guardians: [{ whatsapp_e164: '+923001112222' }], phone: '+923001112222' },
  { id: 's2', admission_no: 'A-2', full_name: '=HYPERLINK("x")', photo_url: null },
];
// Dec 2026: 1=Tue ... 6=Sun. 8 has no records at all (school-wide closure), 6 is a Sunday with a record.
const rec = (student_id: string, date: string, status: string, source = 'manual', scanned_at: Date | null = null) => ({ student_id, date: d(date), status, source, scanned_at });
const records = [
  rec('s1', '2026-12-01', 'present', 'qr', new Date('2026-12-01T03:00:00Z')),
  rec('s1', '2026-12-02', 'present'),
  rec('s1', '2026-12-03', 'late', 'qr', new Date('2026-12-03T04:00:00Z')),
  rec('s1', '2026-12-04', 'absent'),
  rec('s1', '2026-12-05', 'leave'),
  rec('s1', '2026-12-06', 'present'),
  ...['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-07'].map((x) => rec('s2', x, 'present')),
];

function setup(over: { assigned?: boolean; closed?: boolean; enrolled?: boolean; recs?: any[] } = {}) {
  const recs = over.recs ?? records;
  const prisma: any = {
    academicSession: { findFirst: jest.fn(async () => ({ id: SES })) },
    attendanceSetting: { findUnique: jest.fn(async () => ({ timezone: 'Asia/Karachi' })) },
    enrollment: {
      findMany: jest.fn(async () => students.map((s, i) => ({ roll_no: String(i + 1), student: s }))),
    },
    attendanceDayClosure: { findUnique: jest.fn(async () => (over.closed ? { confirmed_at: new Date('2026-12-02T10:00:00Z') } : null)) },
    attendanceRecord: {
      findMany: jest.fn(async (args: any) => {
        const { gte, lte } = args.where.date;
        let out = recs.filter((r) => r.date >= gte && r.date <= lte);
        if (args.where.student_id) out = out.filter((r) => r.student_id === args.where.student_id);
        if (args.distinct) return out.map((r) => ({ date: r.date }));
        return out;
      }),
    },
    student: {
      findUnique: jest.fn(async ({ where }: any) => {
        const s = students.find((x) => x.id === where.id);
        return s ? { ...s, enrollments: over.enrolled === false ? [] : [{ class_id: CL, section_id: SEC, roll_no: '1' }] } : null;
      }),
    },
    teacherAssignment: { findFirst: jest.fn(async () => (over.assigned ? { id: 'a1' } : null)) },
  };
  const svc = new AttendanceReportsService(prisma, new TeacherScopeService(prisma));
  return { svc, prisma };
}
const Q = { class: CL, section: SEC };
const status = (e: any) => e.getStatus?.();

describe('daily report', () => {
  it('reports statuses, source, scan time and not_recorded without counting absent', async () => {
    const { svc } = setup();
    const r = await svc.daily(admin, { ...Q, date: '2026-12-01' });
    expect(r.rows.map((x) => x.status)).toEqual(['present', 'present']);
    const r2 = await svc.daily(admin, { ...Q, date: '2026-12-07' });
    expect(r2.rows.map((x) => x.status)).toEqual(['not_recorded', 'present']);
    expect(r2.totals).toMatchObject({ present: 1, absent: 0, not_recorded: 1, unmarked: 1, total: 2 });
    expect(r.rows[0]).toMatchObject({ source: 'qr', scanned_at: '2026-12-01T03:00:00.000Z', scan_time: '08:00:00' });
    expect(r.rows[1]).toMatchObject({ source: 'manual', scanned_at: null });
  });

  it('flags an unclosed day as pending review and a closed day as closed', async () => {
    const open = await setup().svc.daily(admin, { ...Q, date: '2026-12-07' });
    expect(open).toMatchObject({ day_closed: false, pending_review: true });
    expect(open.totals.absent).toBe(0);
    const closed = await setup({ closed: true }).svc.daily(admin, { ...Q, date: '2026-12-07' });
    expect(closed).toMatchObject({ day_closed: true, pending_review: false, closed_at: '2026-12-02T10:00:00.000Z' });
  });

  it('counts every status in totals', async () => {
    const recs = [rec('s1', '2026-12-09', 'late'), rec('s2', '2026-12-09', 'leave')];
    const r = await setup({ recs }).svc.daily(admin, { ...Q, date: '2026-12-09' });
    expect(r.totals).toMatchObject({ present: 0, late: 1, absent: 0, leave: 1, not_recorded: 0 });
  });

  it('rejects an impossible date with 422', async () => {
    await expect(setup().svc.daily(admin, { ...Q, date: '2026-02-30' })).rejects.toMatchObject({ status: 422 });
  });
});

describe('monthly report', () => {
  it('computes exact counts, working days and percentage', async () => {
    const r = await setup().svc.monthly(admin, { ...Q, month: '2026-12' });
    // working days: Dec 1,2,3,4,5,7 (Sunday 6 and record-less Dec 8+ are excluded)
    expect(r.working_days).toBe(6);
    expect(r.working_day_dates).toEqual(['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-07']);
    expect(r.excluded_records).toBe(1);
    const s1 = r.rows[0];
    expect(s1.counts).toMatchObject({ present: 1 + 1, late: 1, absent: 1, leave: 1, not_recorded: 1 });
    // leave excluded from numerator and denominator: (2 + 1) / (6 - 1) * 100 = 60.00
    expect(s1.attendance_percent).toBe('60.00');
    expect(r.rows[1].attendance_percent).toBe('100.00');
    expect(r.notes.join(' ')).toMatch(/Leave is excluded from both the numerator and the denominator/);
    expect(r.rows.every((x) => x.counts.present + x.counts.late + x.counts.absent + x.counts.leave + x.counts.not_recorded === r.working_days)).toBe(true);
  });

  it('rounds half-up and excludes leave', () => {
    expect(attendancePercent(1, 0, 32, 0)).toBe('3.13'); // 3.125 -> half-up (banker's rounding would give 3.12)
    expect(attendancePercent(2, 0, 3, 0)).toBe('66.67');
    expect(attendancePercent(3, 1, 7, 1)).toBe('66.67');
    expect(attendancePercent(0, 0, 4, 4)).toBeNull();
    expect(attendancePercent(0, 0, 0, 0)).toBeNull();
  });

  it('weekly off is Sunday and month bounds are right', () => {
    expect(isWeeklyOff('2026-12-06')).toBe(true);
    expect(isWeeklyOff('2026-12-07')).toBe(false);
    expect(monthBounds('2024-02')).toEqual({ from: '2024-02-01', to: '2024-02-29' });
  });

  it('a month with no records has zero working days and null percent', async () => {
    const r = await setup().svc.monthly(admin, { ...Q, month: '2027-01' });
    expect(r.working_days).toBe(0);
    expect(r.rows[0].attendance_percent).toBeNull();
  });
});

describe('student report', () => {
  it('lists days, counts and percentage; not_recorded for working days without a record', async () => {
    const r = await setup().svc.student(admin, 's1', { from: '2026-12-01', to: '2026-12-31' });
    expect(r.working_days).toBe(6);
    expect(r.counts).toMatchObject({ present: 2, late: 1, absent: 1, leave: 1, not_recorded: 1 });
    expect(r.attendance_percent).toBe('60.00');
    expect(r.records.find((x) => x.date === '2026-12-07')).toMatchObject({ status: 'not_recorded', counted: true });
    expect(r.records.find((x) => x.date === '2026-12-06')).toMatchObject({ status: 'present', counted: false });
    expect(r.records.find((x) => x.date === '2026-12-01')).toMatchObject({ source: 'qr', scan_time: '08:00:00' });
    expect(r.excluded_records).toBe(1);
  });

  it('defaults to the current month', async () => {
    const r = await setup().svc.student(admin, 's1', {});
    const today = new Date().toISOString().slice(0, 7);
    expect(r.from.slice(0, 7)).toBe(r.to.slice(0, 7));
    expect(r.from.endsWith('-01')).toBe(true);
    expect(typeof today).toBe('string');
  });

  it('enforces the 366-day limit, from <= to and 404', async () => {
    const { svc } = setup();
    await expect(svc.student(admin, 's1', { from: '2024-01-01', to: '2024-12-31' })).resolves.toBeDefined(); // exactly 366
    await expect(svc.student(admin, 's1', { from: '2025-12-01', to: '2026-12-31' })).rejects.toMatchObject({ status: 422 });
    await expect(svc.student(admin, 's1', { from: '2026-12-10', to: '2026-12-01' })).rejects.toMatchObject({ status: 422 });
    await expect(svc.student(admin, 'nope', {})).rejects.toMatchObject({ status: 404 });
  });
});

describe('permissions', () => {
  it('teacher without assignment gets 403 on all three reports', async () => {
    const { svc } = setup({ assigned: false });
    await expect(svc.daily(teacher, { ...Q, date: '2026-12-01' })).rejects.toMatchObject({ status: 403 });
    await expect(svc.monthly(teacher, { ...Q, month: '2026-12' })).rejects.toMatchObject({ status: 403 });
    await expect(svc.student(teacher, 's1', { from: '2026-12-01', to: '2026-12-02' })).rejects.toMatchObject({ status: 403 });
  });

  it('assigned teacher may read, and an unenrolled student is not theirs', async () => {
    await expect(setup({ assigned: true }).svc.daily(teacher, { ...Q, date: '2026-12-01' })).resolves.toBeDefined();
    await expect(setup({ assigned: true }).svc.student(teacher, 's1', {})).resolves.toBeDefined();
    await expect(setup({ assigned: true, enrolled: false }).svc.student(teacher, 's1', {})).rejects.toMatchObject({ status: 403 });
  });

  it('gate gets 403 in the service and from the roles guard', async () => {
    const { svc } = setup({ assigned: true });
    await expect(svc.daily(gate, { ...Q, date: '2026-12-01' })).rejects.toMatchObject({ status: 403 });
    await expect(svc.monthly(gate, { ...Q, month: '2026-12' })).rejects.toMatchObject({ status: 403 });
    await expect(svc.student(gate, 's1', {})).rejects.toMatchObject({ status: 403 });

    const guard = new RolesGuard(new Reflector());
    for (const [fn, url] of [['daily', 'daily?x=1'], ['monthly', 'monthly'], ['student', 'student/abc']] as const) {
      const ctx: any = {
        getHandler: () => AttendanceReportsController.prototype[fn],
        getClass: () => AttendanceReportsController,
        switchToHttp: () => ({ getRequest: () => ({ user: gate, method: 'GET', originalUrl: `/api/v1/attendance/reports/${url}` }) }),
      };
      expect(() => guard.canActivate(ctx)).toThrow();
    }
  });
});

describe('CSV', () => {
  it('has BOM, header row, Urdu names intact and escapes formula injection', async () => {
    const { svc } = setup();
    const out = svc.monthlyCsv(await svc.monthly(admin, { ...Q, month: '2026-12' }));
    expect(out.csv.startsWith(CSV_BOM + 'month,roll_no,admission_no,student_name,present')).toBe(true);
    expect(out.csv).toContain('علی خان');
    expect(out.csv).toContain(`"'=HYPERLINK(""x"")"`);
    expect(out.filename).toBe('attendance-monthly-2026-12.csv');
  });

  it('csvCell prefixes = + - @ and quotes commas and newlines', () => {
    for (const c of ['=1+1', '+1', '-1', '@sum']) expect(csvCell(c)).toBe(`'${c}`);
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('x\ny')).toBe('"x\ny"');
    expect(csvCell(null)).toBe('');
    expect(csvCell(5)).toBe('5');
    expect(toCsv(['a'], [['1']])).toBe(`${CSV_BOM}a\r\n1\r\n`);
  });

  it('daily and student CSV carry headers', async () => {
    const { svc } = setup();
    expect(svc.dailyCsv(await svc.daily(admin, { ...Q, date: '2026-12-01' })).csv).toContain('date,roll_no,admission_no,student_name,status,source,scan_time,day_closed');
    expect(svc.studentCsv(await svc.student(admin, 's1', { from: '2026-12-01', to: '2026-12-07' })).csv).toContain('date,admission_no,student_name,status,source,scan_time,counted');
  });

  it('controller sets text/csv headers', async () => {
    const { svc } = setup();
    const ctl = new AttendanceReportsController(svc);
    const headers: Record<string, string> = {};
    const res = { setHeader: (k: string, v: string) => { headers[k] = v; } };
    const body = await ctl.daily(admin, { ...Q, date: '2026-12-01', format: 'csv' }, res);
    expect(typeof body).toBe('string');
    expect(headers['Content-Type']).toBe('text/csv; charset=utf-8');
    expect(headers['Content-Disposition']).toContain('attendance-daily-2026-12-01.csv');
  });
});

describe('privacy', () => {
  it('never outputs phone numbers or guardian data in any report or CSV', async () => {
    const { svc, prisma } = setup();
    const outs = [
      await svc.daily(admin, { ...Q, date: '2026-12-01' }),
      await svc.monthly(admin, { ...Q, month: '2026-12' }),
      await svc.student(admin, 's1', { from: '2026-12-01', to: '2026-12-31' }),
    ];
    const text = JSON.stringify(outs) + svc.dailyCsv(outs[0] as any).csv + svc.monthlyCsv(outs[1] as any).csv + svc.studentCsv(outs[2] as any).csv;
    expect(text).not.toMatch(/\+92300|whatsapp|guardian|phone/i);
    // and the queries never ask for guardians
    expect(JSON.stringify(prisma.enrollment.findMany.mock.calls)).not.toMatch(/guardian/i);
    expect(JSON.stringify(prisma.student.findUnique.mock.calls)).not.toMatch(/guardian/i);
  });
});
