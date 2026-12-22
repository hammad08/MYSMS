import 'reflect-metadata';
import { HttpException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AttendanceService, hashQrValue } from './attendance.service';
import { AttendanceController } from './attendance.controller';
import { RolesGuard } from '../auth/roles.guard';
import { TeacherScopeService } from '../auth/teacher-scope.service';
import { addDays, classifyScan, dateToDb, localDateString, localParts, teacherDateViolation } from './date.util';

const admin: any = { id: 'u-admin', role: 'admin', name: 'A' };
const gate: any = { id: 'u-gate', role: 'gate', name: 'G' };
const teacher: any = { id: 'u-t', role: 'teacher', name: 'T' };
const SES = 'ses1', CL = 'cl1', SEC = 'sec1', ST = 's1';
const TOKEN = 'SMS1.abcdef';
const EV = '11111111-1111-4111-8111-111111111111';
const p2002 = () => Object.assign(new Error('unique'), { code: 'P2002' });
// 08:00 Karachi (UTC+5) = 03:00Z on 2026-12-22
const at = (hhmmss: string) => `2026-12-22T${hhmmss}+05:00`;

function setup(over: { cardActive?: boolean; enrolled?: boolean; cutoff?: string; assigned?: boolean } = {}) {
  const records: any[] = [];
  const student = { id: ST, admission_no: 'A-1', full_name: 'Ali Khan', photo_url: 'https://x/p.jpg', is_active: true, guardians: [{ whatsapp_e164: '+923001' }] };
  const key = (w: any) => w.student_id_date;
  const prisma: any = {
    records,
    corrections: [] as any[],
    closures: [] as any[],
    academicSession: { findFirst: jest.fn(async () => ({ id: SES })) },
    attendanceSetting: { findUnique: jest.fn(async () => (over.cutoff ? { late_after_time: over.cutoff, timezone: 'Asia/Karachi' } : null)) },
    device: { findFirst: jest.fn(async () => null) },
    qrCard: {
      findFirst: jest.fn(async ({ where }: any) =>
        over.cardActive !== false && where.status === 'active' && where.token_hash === hashQrValue(TOKEN) ? { student_id: ST, student } : null),
    },
    enrollment: {
      findUnique: jest.fn(async () => (over.enrolled === false ? null : { student_id: ST, session_id: SES, class_id: CL, section_id: SEC, roll_no: '1', class: { name: 'Five' }, section: { name: 'A' } })),
      findMany: jest.fn(async ({ where }: any) => {
        const date = where && prisma._rosterDate;
        return [{ roll_no: '1', student: { ...student, attendance_records: records.filter((r) => r.student_id === ST) } },
                { roll_no: '2', student: { id: 's2', admission_no: 'A-2', full_name: 'Sara', is_active: true, attendance_records: records.filter((r) => r.student_id === 's2') } }];
      }),
    },
    teacherAssignment: { findFirst: jest.fn(async () => (over.assigned ? { id: 'a1' } : null)), findMany: jest.fn(async () => []) },
    attendanceRecord: {
      findUnique: jest.fn(async ({ where }: any) => {
        if (where.client_event_id) { const r = records.find((x) => x.client_event_id === where.client_event_id); return r ? { ...r, student } : null; }
        if (where.id) { const r = records.find((x) => x.id === where.id); return r ? { ...r, student } : null; }
        const k = key(where);
        return records.find((x) => x.student_id === k.student_id && x.date.getTime() === k.date.getTime()) ?? null;
      }),
      create: jest.fn(async ({ data }: any) => { const r = { id: `r${records.length + 1}`, created_at: new Date(), ...data }; records.push(r); return r; }),
      createMany: jest.fn(async ({ data }: any) => { data.forEach((d: any) => records.push({ id: `r${records.length + 1}`, created_at: new Date(), ...d })); return { count: data.length }; }),
      findMany: jest.fn(async () => records),
      update: jest.fn(async ({ where, data }: any) => { const r = records.find((x) => x.id === where.id); Object.assign(r, data); return { ...r, student }; }),
    },
    attendanceDayClosure: {
      findUnique: jest.fn(async () => prisma.closures[0] ?? null),
      create: jest.fn(async ({ data }: any) => { if (prisma.closures.length) throw p2002(); const c = { confirmed_at: new Date(), ...data }; prisma.closures.push(c); return c; }),
    },
    attendanceCorrection: { create: jest.fn(async ({ data }: any) => { prisma.corrections.push(data); return data; }) },
  };
  prisma.$transaction = async (fn: any) => fn(prisma);
  const audit: any = { record: jest.fn(async () => undefined) };
  const svc = new AttendanceService(prisma, new TeacherScopeService(prisma), audit);
  return { svc, prisma, audit };
}
const scanDto = (when: string, ev = EV) => ({ token: TOKEN, client_event_id: ev, scanned_at: at(when) });
const rejects = async (p: Promise<unknown>) => { try { await p; } catch (e) { return e as HttpException; } throw new Error('expected rejection'); };
const codeOf = (e: HttpException) => (e.getResponse() as any).code;

describe('date helpers', () => {
  it('computes the Karachi local date across the UTC boundary', () => {
    expect(localDateString(new Date('2026-12-21T20:30:00Z'), 'Asia/Karachi')).toBe('2026-12-22');
    expect(localParts(new Date('2026-12-22T00:00:00Z'), 'UTC').hour).toBe(0);
  });
  it('cut-off boundary is inclusive', () => {
    expect(classifyScan(new Date(at('08:30:00')), '08:30', 'Asia/Karachi')).toBe('present');
    expect(classifyScan(new Date('2026-12-22T03:30:00.001Z'), '08:30', 'Asia/Karachi')).toBe('late');
    expect(classifyScan(new Date(at('08:30:01')), '08:30', 'Asia/Karachi')).toBe('late');
  });
  it('teacher window: today ok, 7 days back ok, 8 days old and future rejected', () => {
    expect(teacherDateViolation('2026-12-22', '2026-12-22')).toBeNull();
    expect(teacherDateViolation(addDays('2026-12-22', -7), '2026-12-22')).toBeNull();
    expect(teacherDateViolation(addDays('2026-12-22', -8), '2026-12-22')).toBe('too_old');
    expect(teacherDateViolation('2026-12-23', '2026-12-22')).toBe('future');
  });
});

describe('POST /attendance/scan', () => {
  it('on-time scan is present', async () => {
    const { svc, prisma } = setup();
    const r = await svc.scan(gate, scanDto('08:10:00'));
    expect(r.result).toBe('marked'); expect(r.status).toBe('present');
    expect(prisma.records[0]).toMatchObject({ source: 'qr', status: 'present', client_event_id: EV });
    expect(prisma.records[0].date).toEqual(dateToDb('2026-12-22'));
  });
  it('scan after cut-off is late', async () => {
    const { svc } = setup();
    expect((await svc.scan(gate, scanDto('08:31:00'))).status).toBe('late');
  });
  it('scan exactly at cut-off is present, and the cut-off setting is honoured', async () => {
    const a = setup();
    expect((await a.svc.scan(gate, scanDto('08:30:00'))).status).toBe('present');
    const b = setup({ cutoff: '09:00' });
    expect((await b.svc.scan(gate, scanDto('08:45:00'))).status).toBe('present');
  });
  it('duplicate returns ALREADY_MARKED with the original time and changes nothing', async () => {
    const { svc, prisma } = setup();
    await svc.scan(gate, scanDto('08:10:00'));
    const dup = await svc.scan(gate, scanDto('09:15:00', '22222222-2222-4222-8222-222222222222'));
    expect(dup).toMatchObject({ result: 'already_marked', code: 'ALREADY_MARKED', status: 'present' });
    expect(dup.marked_at).toBe(new Date(at('08:10:00')).toISOString());
    expect(prisma.records).toHaveLength(1);
    expect(prisma.records[0].status).toBe('present');
  });
  it('revoked or unknown card is 404 CARD_INVALID', async () => {
    const { svc } = setup({ cardActive: false });
    const e = await rejects(svc.scan(gate, scanDto('08:00:00')));
    expect(e.getStatus()).toBe(404); expect(codeOf(e)).toBe('CARD_INVALID');
    const e2 = await rejects(setup().svc.scan(gate, { ...scanDto('08:00:00'), token: 'SMS1.other' }));
    expect(codeOf(e2)).toBe('CARD_INVALID');
  });
  it('card lookup only asks for active cards, by SHA-256 of the scanned value', async () => {
    const { svc, prisma } = setup();
    await svc.scan(gate, scanDto('08:00:00'));
    const where = prisma.qrCard.findFirst.mock.calls[0][0].where;
    expect(where.status).toBe('active');
    expect(where.token_hash).toMatch(/^[0-9a-f]{64}$/);
  });
  it('student not enrolled in the current session is 409 NOT_ENROLLED', async () => {
    const { svc, prisma } = setup({ enrolled: false });
    const e = await rejects(svc.scan(gate, scanDto('08:00:00')));
    expect(e.getStatus()).toBe(409); expect(codeOf(e)).toBe('NOT_ENROLLED');
    expect(prisma.records).toHaveLength(0);
  });
  it('replayed client_event_id is idempotent and returns the first result', async () => {
    const { svc, prisma } = setup();
    const first = await svc.scan(gate, scanDto('08:10:00'));
    const again = await svc.scan(gate, scanDto('10:00:00'));
    expect(again.result).toBe('marked');
    expect(again.status).toBe(first.status);
    expect(again.marked_at).toBe(first.marked_at);
    expect(prisma.records).toHaveLength(1);
  });
  it('replay survives the card being revoked afterwards', async () => {
    const { svc, prisma } = setup();
    await svc.scan(gate, scanDto('08:10:00'));
    prisma.qrCard.findFirst.mockResolvedValue(null);
    expect((await svc.scan(gate, scanDto('08:10:00'))).result).toBe('marked');
  });
  it('response leaks no guardian or identifying data', async () => {
    const { svc } = setup();
    const r: any = await svc.scan(gate, scanDto('08:10:00'));
    expect(Object.keys(r).sort()).toEqual(['class_name', 'marked_at', 'result', 'section_name', 'server_time', 'status', 'student']);
    expect(Object.keys(r.student).sort()).toEqual(['full_name', 'photo_url']);
    const json = JSON.stringify(r);
    for (const bad of ['guardian', 'whatsapp', '+923001', 'A-1', 'admission', ST]) expect(json).not.toContain(bad);
  });
});

describe('POST /attendance/scan/batch', () => {
  it('classifies by device scan time, processes items independently', async () => {
    const { svc, prisma } = setup();
    const out = await svc.scanBatch(gate, { scans: [
      { ...scanDto('08:10:00', '11111111-1111-4111-8111-111111111111') },
      { token: 'SMS1.bogus', client_event_id: '33333333-3333-4333-8333-333333333333', scanned_at: at('08:00:00') },
      { ...scanDto('08:20:00', '44444444-4444-4444-8444-444444444444') },
    ] });
    expect(out.results.map((r: any) => r.result)).toEqual(['marked', 'error', 'already_marked']);
    expect((out.results[1] as any).error.code).toBe('CARD_INVALID');
    expect(prisma.records).toHaveLength(1);
  });
  it('late offline scan uploaded much later is still classified by scan time', async () => {
    const early = setup();
    const r1 = await early.svc.scanBatch(gate, { scans: [scanDto('08:05:00')] });
    expect((r1.results[0] as any).status).toBe('present'); // uploaded "now" (after cut-off) but scanned on time
    const late = setup();
    const r2 = await late.svc.scanBatch(gate, { scans: [scanDto('08:45:00')] });
    expect((r2.results[0] as any).status).toBe('late');
  });
});

describe('manual, unscanned, close-day', () => {
  const today = () => localDateString(new Date(), 'Asia/Karachi');

  it('teacher cannot mark a section they are not assigned to', async () => {
    const { svc, prisma } = setup({ assigned: false });
    const e = await rejects(svc.manual(teacher, { date: today(), class_id: CL, section_id: SEC, entries: [{ student_id: ST, status: 'present' }] }));
    expect(e.getStatus()).toBe(403);
    expect(prisma.records).toHaveLength(0);
  });
  it('assigned teacher marks; existing record is not overwritten', async () => {
    const { svc, prisma } = setup({ assigned: true });
    await svc.scan(gate, scanDto('08:00:00')); // creates record for s1 on 2026-12-22 (not necessarily today)
    prisma.records[0].date = dateToDb(today());
    const r = await svc.manual(teacher, { date: today(), class_id: CL, section_id: SEC, entries: [{ student_id: ST, status: 'absent' }, { student_id: 's2', status: 'leave' }] });
    expect(r).toEqual({ saved: 1, skipped_existing: [ST] });
    expect(prisma.records.find((x: any) => x.student_id === ST).status).toBe('present');
  });
  it('teacher cannot mark future or >7-day-old dates; admin can', async () => {
    const { svc } = setup({ assigned: true });
    const mk = (u: any, d: string) => svc.manual(u, { date: d, class_id: CL, section_id: SEC, entries: [{ student_id: 's2', status: 'present' }] });
    expect((await rejects(mk(teacher, addDays(today(), 1)))).getStatus()).toBe(422);
    expect((await rejects(mk(teacher, addDays(today(), -8)))).getStatus()).toBe(422);
    await expect(mk(admin, addDays(today(), -30))).resolves.toBeDefined();
  });
  it('unscanned lists only students without a record', async () => {
    const { svc } = setup({ assigned: true });
    await svc.scan(gate, scanDto('08:00:00'));
    const list: any[] = await svc.unscanned(teacher, CL, SEC, '2026-12-22');
    expect(list.map((s) => s.id)).toEqual(['s2']);
  });
  it('close-day marks remaining students absent by default, honours choices, and a second close is 409', async () => {
    const { svc, prisma } = setup({ assigned: true });
    await svc.scan(gate, scanDto('08:00:00'));
    prisma.records[0].date = dateToDb(today());
    const res: any = await svc.closeDay(teacher, { date: today(), class_id: CL, section_id: SEC });
    expect(res.absent_marked).toBe(1);
    expect(prisma.records.find((r: any) => r.student_id === 's2')).toMatchObject({ status: 'absent', source: 'manual', marked_by: teacher.id });
    expect(prisma.closures).toHaveLength(1);
    const e = await rejects(svc.closeDay(teacher, { date: today(), class_id: CL, section_id: SEC }));
    expect(e.getStatus()).toBe(409);
  });
  it('close-day uses the status the teacher chose', async () => {
    const { svc, prisma } = setup({ assigned: true });
    await svc.closeDay(teacher, { date: today(), class_id: CL, section_id: SEC, entries: [{ student_id: 's2', status: 'leave' }] });
    expect(prisma.records.find((r: any) => r.student_id === 's2').status).toBe('leave');
  });
  it('concurrent second close (unique violation) is 409', async () => {
    const { svc, prisma } = setup({ assigned: true });
    prisma.attendanceDayClosure.create.mockRejectedValue(p2002());
    expect((await rejects(svc.closeDay(teacher, { date: today(), class_id: CL, section_id: SEC }))).getStatus()).toBe(409);
  });
  it('absent is never automatic: scanning alone creates no absent rows', async () => {
    const { svc, prisma } = setup();
    await svc.scan(gate, scanDto('08:00:00'));
    expect(prisma.records.some((r: any) => r.status === 'absent')).toBe(false);
  });
});

describe('PATCH /attendance/{id}', () => {
  const todayDb = () => dateToDb(localDateString(new Date(), 'Asia/Karachi'));
  async function withRecord(over = {}) {
    const ctx = setup({ assigned: true, ...over });
    await ctx.svc.scan(gate, scanDto('08:00:00'));
    ctx.prisma.records[0].date = todayDb();
    return ctx;
  }
  it('requires a reason', async () => {
    const { svc, prisma } = await withRecord();
    const e = await rejects(svc.correct(teacher, 'r1', { status: 'leave', reason: '  ' }));
    expect(e.getStatus()).toBe(422);
    expect(prisma.corrections).toHaveLength(0);
  });
  it('writes attendance_corrections and an audit log', async () => {
    const { svc, prisma, audit } = await withRecord();
    const out: any = await svc.correct(teacher, 'r1', { status: 'leave', reason: 'Medical note received' });
    expect(out.status).toBe('leave');
    expect(prisma.corrections[0]).toMatchObject({ record_id: 'r1', old_status: 'present', new_status: 'leave', reason: 'Medical note received', changed_by: teacher.id });
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'attendance.correct', entityId: 'r1', before: expect.objectContaining({ status: 'present' }), after: expect.objectContaining({ status: 'leave', reason: 'Medical note received' }) }));
  });
  it('unassigned teacher is forbidden; unknown id is 404', async () => {
    const a = await withRecord({ assigned: false });
    expect((await rejects(a.svc.correct(teacher, 'r1', { status: 'leave', reason: 'because' }))).getStatus()).toBe(403);
    expect((await rejects(a.svc.correct(admin, 'nope', { status: 'leave', reason: 'because' }))).getStatus()).toBe(404);
  });
});

describe('role access', () => {
  const guard = new RolesGuard(new Reflector());
  const run = (user: any, method: string, url: string, handler: Function) => {
    const ctx: any = {
      getHandler: () => handler,
      getClass: () => AttendanceController,
      switchToHttp: () => ({ getRequest: () => ({ user, method, originalUrl: `/api/v1${url}` }) }),
    };
    return () => guard.canActivate(ctx);
  };
  const P = AttendanceController.prototype;
  it('gate can scan, batch and read today', () => {
    expect(run(gate, 'POST', '/attendance/scan', P.scan)()).toBe(true);
    expect(run(gate, 'POST', '/attendance/scan/batch', P.scanBatch)()).toBe(true);
    expect(run(gate, 'GET', '/attendance/today?class=x', P.today)()).toBe(true);
  });
  it('gate cannot reach manual, unscanned, close-day or corrections', () => {
    expect(run(gate, 'PUT', '/attendance/manual', P.manual)).toThrow();
    expect(run(gate, 'GET', '/attendance/unscanned', P.unscanned)).toThrow();
    expect(run(gate, 'POST', '/attendance/close-day', P.closeDay)).toThrow();
    expect(run(gate, 'PATCH', '/attendance/abc', P.correct)).toThrow();
  });
  it('teacher cannot scan; teacher and admin can mark manually', () => {
    expect(run(teacher, 'POST', '/attendance/scan', P.scan)).toThrow();
    expect(run(teacher, 'PUT', '/attendance/manual', P.manual)()).toBe(true);
    expect(run(admin, 'PATCH', '/attendance/abc', P.correct)()).toBe(true);
  });
});
