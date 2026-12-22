import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { createHash } from 'crypto';
import { PrismaService } from '../auth/prisma.service';
import { TeacherScopeService } from '../auth/teacher-scope.service';
import { conflict, forbidden, notFound, validation } from '../auth/errors';
import type { AuthUser } from '../auth/auth.types';
import { AuditService } from '../audit/audit.service';
import { DEFAULT_LATE_AFTER, DEFAULT_TIMEZONE } from '../settings/settings.service';
import { CloseDayDto, CorrectionDto, ManualAttendanceDto, ScanBatchDto, ScanDto, Status } from './attendance.dto';
import { classifyScan, dateToDb, dbToDate, isValidDateString, localDateString, teacherDateViolation } from './date.util';

/** Errors with scan-specific machine codes (CARD_INVALID, NOT_ENROLLED) from the OpenAPI contract. */
export class AttendanceError extends HttpException {
  constructor(status: HttpStatus, public readonly code: 'CARD_INVALID' | 'NOT_ENROLLED', message: string) {
    super({ code, message }, status);
  }
}
const cardInvalid = () => new AttendanceError(HttpStatus.NOT_FOUND, 'CARD_INVALID', 'This card is not valid');
const notEnrolled = () => new AttendanceError(HttpStatus.CONFLICT, 'NOT_ENROLLED', 'Student is not enrolled in the current session');

/** SHA-256 hex of the scanned QR content, exactly as scanned (`SMS1.<token>`). Card issuance must hash the same string. */
export const hashQrValue = (qr: string): string => createHash('sha256').update(qr, 'utf8').digest('hex');

const isUnique = (e: unknown) => (e as { code?: string })?.code === 'P2002';

interface Ctx { sessionId: string; cutoff: string; tz: string; devices: Map<string, string | null> }

@Injectable()
export class AttendanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: TeacherScopeService,
    private readonly audit: AuditService,
  ) {}

  // ---------- context ----------
  private async loadCtx(): Promise<Ctx> {
    const session = await this.prisma.academicSession.findFirst({ where: { is_current: true }, select: { id: true } });
    if (!session) throw notEnrolled();
    const s = await this.prisma.attendanceSetting.findUnique({ where: { session_id: session.id } });
    return { sessionId: session.id, cutoff: s?.late_after_time ?? DEFAULT_LATE_AFTER, tz: s?.timezone ?? DEFAULT_TIMEZONE, devices: new Map() };
  }

  /** device_id is an FK to devices; only keep it when it belongs to the caller, otherwise store null. */
  private async resolveDevice(ctx: Ctx, user: AuthUser, id?: string): Promise<string | null> {
    if (!id) return null;
    if (!ctx.devices.has(id)) {
      const d = await this.prisma.device.findFirst({ where: { id, user_id: user.id }, select: { id: true } });
      ctx.devices.set(id, d ? d.id : null);
    }
    return ctx.devices.get(id) ?? null;
  }

  private async assertSection(user: AuthUser, classId: string, sectionId: string, sessionId?: string) {
    await this.scope.assertAccess(user, { classId, sectionId, sessionId });
  }

  private assertDateAllowed(user: AuthUser, date: string, ctx: Ctx) {
    if (!isValidDateString(date)) throw validation('Invalid date', [{ field: 'date', message: 'date must be a real YYYY-MM-DD date' }]);
    if (user.role === 'admin') return;
    const v = teacherDateViolation(date, localDateString(new Date(), ctx.tz));
    if (v === 'future') throw validation('Cannot mark a future date', [{ field: 'date', message: 'date cannot be in the future' }]);
    if (v === 'too_old') throw validation('Date too old', [{ field: 'date', message: 'teachers can only mark the last 7 days' }]);
  }

  // ---------- scan ----------
  /** Response exposes only name, photo, class-section and status. No admission number, ids or guardian data. */
  private scanResponse(result: 'marked' | 'already_marked', rec: { status: string; scanned_at: Date | null; created_at?: Date }, student: { full_name: string; photo_url?: string | null }, enr: { class: { name: string }; section: { name: string } }) {
    return {
      result,
      ...(result === 'already_marked' ? { code: 'ALREADY_MARKED' as const } : {}),
      status: rec.status,
      marked_at: (rec.scanned_at ?? rec.created_at ?? new Date()).toISOString(),
      student: { full_name: student.full_name, ...(student.photo_url ? { photo_url: student.photo_url } : {}) },
      class_name: enr.class.name,
      section_name: enr.section.name,
      server_time: new Date().toISOString(),
    };
  }

  async scan(user: AuthUser, dto: ScanDto, ctx?: Ctx) {
    ctx ??= await this.loadCtx();
    const scannedAt = new Date(dto.scanned_at);
    if (Number.isNaN(scannedAt.getTime())) throw validation('Invalid scanned_at', [{ field: 'scanned_at', message: 'must be an ISO-8601 timestamp' }]);

    // Replay of an already-stored event: return the first result unchanged, even if the card was revoked since.
    const replay = await this.prisma.attendanceRecord.findUnique({ where: { client_event_id: dto.client_event_id }, include: { student: true } });
    if (replay) return this.fromRecord('marked', replay, ctx);

    const card = await this.prisma.qrCard.findFirst({ where: { token_hash: hashQrValue(dto.token), status: 'active' }, include: { student: true } });
    if (!card) throw cardInvalid();
    const student = card.student;
    const enr = await this.prisma.enrollment.findUnique({
      where: { student_id_session_id: { student_id: card.student_id, session_id: ctx.sessionId } },
      include: { class: true, section: true },
    });
    if (!enr || !student?.is_active) throw notEnrolled();

    const localDate = localDateString(scannedAt, ctx.tz);
    const date = dateToDb(localDate);
    const existing = await this.prisma.attendanceRecord.findUnique({ where: { student_id_date: { student_id: card.student_id, date } } });
    if (existing) return this.scanResponse('already_marked', existing, student, enr);

    const status = classifyScan(scannedAt, ctx.cutoff, ctx.tz);
    const deviceId = await this.resolveDevice(ctx, user, dto.device_id);
    try {
      const rec = await this.prisma.attendanceRecord.create({
        data: { student_id: card.student_id, session_id: ctx.sessionId, date, status, source: 'qr', scanned_at: scannedAt, device_id: deviceId, marked_by: user.id, client_event_id: dto.client_event_id },
      });
      return this.scanResponse('marked', rec, student, enr);
    } catch (e) {
      if (!isUnique(e)) throw e;
      // Lost a race: same event replayed concurrently, or another scan of the same student/date.
      const again = await this.prisma.attendanceRecord.findUnique({ where: { client_event_id: dto.client_event_id } });
      if (again) return this.scanResponse('marked', again, student, enr);
      const dup = await this.prisma.attendanceRecord.findUnique({ where: { student_id_date: { student_id: card.student_id, date } } });
      if (dup) return this.scanResponse('already_marked', dup, student, enr);
      throw e;
    }
  }

  private async fromRecord(result: 'marked' | 'already_marked', rec: any, ctx: Ctx) {
    const enr = await this.prisma.enrollment.findUnique({
      where: { student_id_session_id: { student_id: rec.student_id, session_id: rec.session_id ?? ctx.sessionId } },
      include: { class: true, section: true },
    });
    if (!enr) throw notEnrolled();
    return this.scanResponse(result, rec, rec.student, enr);
  }

  async scanBatch(user: AuthUser, dto: ScanBatchDto) {
    const ctx = await this.loadCtx();
    const results: Record<string, unknown>[] = [];
    for (const item of dto.scans) {
      try {
        const r = await this.scan(user, item, ctx);
        results.push({ client_event_id: item.client_event_id, result: r.result, status: r.status, ...(r.code ? { code: r.code } : {}), marked_at: r.marked_at });
      } catch (e) {
        if (!(e instanceof HttpException)) throw e;
        const body = e.getResponse() as { code?: string; message?: string };
        results.push({
          client_event_id: item.client_event_id,
          result: 'error',
          error: { code: body.code ?? 'VALIDATION_ERROR', message: body.message ?? e.message, status: e.getStatus() },
        });
      }
    }
    return { results, server_time: new Date().toISOString() };
  }

  // ---------- reads ----------
  private studentRef(s: any, roll?: string | null) {
    return { id: s.id, admission_no: s.admission_no, full_name: s.full_name, ...(roll ? { roll_no: roll } : {}), ...(s.photo_url ? { photo_url: s.photo_url } : {}) };
  }
  private recordOut(r: any, roll?: string | null) {
    return {
      id: r.id,
      student: this.studentRef(r.student, roll),
      date: dbToDate(r.date),
      status: r.status,
      source: r.source,
      ...(r.scanned_at ? { scanned_at: r.scanned_at.toISOString() } : {}),
      ...(r.marked_by ? { marked_by: r.marked_by } : {}),
      ...(r.note ? { note: r.note } : {}),
    };
  }

  async today(user: AuthUser, classId?: string, sectionId?: string) {
    const ctx = await this.loadCtx();
    const date = dateToDb(localDateString(new Date(), ctx.tz));
    if (user.role === 'gate') {
      // Read-only list of today's scans, limited to what the scan screen itself shows.
      const rows = await this.prisma.attendanceRecord.findMany({
        where: { session_id: ctx.sessionId, date, source: 'qr' },
        include: { student: true },
        orderBy: { scanned_at: 'desc' },
        take: 200,
      });
      return rows.map((r: any) => ({
        id: r.id,
        student: { full_name: r.student.full_name, ...(r.student.photo_url ? { photo_url: r.student.photo_url } : {}) },
        date: dbToDate(r.date),
        status: r.status,
        source: r.source,
        ...(r.scanned_at ? { scanned_at: r.scanned_at.toISOString() } : {}),
      }));
    }
    if (user.role === 'teacher' && (!classId || !sectionId)) throw validation('class and section are required', [{ field: 'class', message: 'required' }, { field: 'section', message: 'required' }]);
    if (classId && sectionId) await this.assertSection(user, classId, sectionId, ctx.sessionId);
    const rows = await this.prisma.attendanceRecord.findMany({
      where: {
        session_id: ctx.sessionId,
        date,
        ...(classId && sectionId ? { student: { enrollments: { some: { session_id: ctx.sessionId, class_id: classId, section_id: sectionId } } } } : {}),
      },
      include: { student: true },
      orderBy: { created_at: 'asc' },
    });
    return rows.map((r: any) => this.recordOut(r));
  }

  private async roster(ctx: Ctx, classId: string, sectionId: string, date: Date) {
    const rows: any[] = await this.prisma.enrollment.findMany({
      where: { session_id: ctx.sessionId, class_id: classId, section_id: sectionId, student: { is_active: true } },
      include: { student: { include: { attendance_records: { where: { date }, select: { id: true } } } } },
      orderBy: [{ roll_no: 'asc' }],
    });
    return rows.map((e) => ({ student: e.student, roll_no: e.roll_no as string | null, marked: (e.student.attendance_records?.length ?? 0) > 0 }));
  }

  async unscanned(user: AuthUser, classId?: string, sectionId?: string, date?: string) {
    if (!classId || !sectionId) throw validation('class and section are required', [{ field: 'class', message: 'required' }, { field: 'section', message: 'required' }]);
    const ctx = await this.loadCtx();
    const day = date ?? localDateString(new Date(), ctx.tz);
    if (!isValidDateString(day)) throw validation('Invalid date', [{ field: 'date', message: 'date must be a real YYYY-MM-DD date' }]);
    await this.assertSection(user, classId, sectionId, ctx.sessionId);
    const roster = await this.roster(ctx, classId, sectionId, dateToDb(day));
    return roster.filter((r) => !r.marked).map((r) => this.studentRef(r.student, r.roll_no));
  }

  // ---------- manual ----------
  async manual(user: AuthUser, dto: ManualAttendanceDto) {
    const ctx = await this.loadCtx();
    await this.assertSection(user, dto.class_id, dto.section_id, ctx.sessionId);
    this.assertDateAllowed(user, dto.date, ctx);
    const date = dateToDb(dto.date);
    const roster = await this.roster(ctx, dto.class_id, dto.section_id, date);
    const byId = new Map(roster.map((r) => [r.student.id, r]));

    const seen = new Set<string>();
    const errs: { field: string; message: string }[] = [];
    dto.entries.forEach((e, i) => {
      if (!byId.has(e.student_id)) errs.push({ field: `entries.${i}.student_id`, message: 'student is not enrolled in this class/section' });
      else if (seen.has(e.student_id)) errs.push({ field: `entries.${i}.student_id`, message: 'duplicate student in request' });
      seen.add(e.student_id);
    });
    if (errs.length) throw validation('Validation failed', errs);

    const skipped = dto.entries.filter((e) => byId.get(e.student_id)!.marked).map((e) => e.student_id);
    const fresh = dto.entries.filter((e) => !byId.get(e.student_id)!.marked);
    let saved = 0;
    if (fresh.length) {
      const r = await this.prisma.attendanceRecord.createMany({
        data: fresh.map((e) => ({ student_id: e.student_id, session_id: ctx.sessionId, date, status: e.status, source: 'manual' as const, marked_by: user.id, note: e.note ?? null })),
        skipDuplicates: true, // a concurrent scan wins; it is never overwritten
      });
      saved = r.count;
      if (saved < fresh.length) {
        // Rows lost to a race are reported as skipped, not silently dropped.
        const now = new Set((await this.prisma.attendanceRecord.findMany({ where: { date, student_id: { in: fresh.map((e) => e.student_id) }, source: 'manual', marked_by: user.id }, select: { student_id: true } })).map((x: any) => x.student_id));
        for (const e of fresh) if (!now.has(e.student_id)) skipped.push(e.student_id);
      }
    }
    return { saved, skipped_existing: skipped };
  }

  // ---------- close day ----------
  async closeDay(user: AuthUser, dto: CloseDayDto) {
    const ctx = await this.loadCtx();
    await this.assertSection(user, dto.class_id, dto.section_id, ctx.sessionId);
    this.assertDateAllowed(user, dto.date, ctx);
    const date = dateToDb(dto.date);
    const key = { session_id_class_id_section_id_date: { session_id: ctx.sessionId, class_id: dto.class_id, section_id: dto.section_id, date } };
    if (await this.prisma.attendanceDayClosure.findUnique({ where: key })) throw conflict('Attendance for this section and date is already closed');

    const roster = await this.roster(ctx, dto.class_id, dto.section_id, date);
    const byId = new Map(roster.map((r) => [r.student.id, r]));
    const chosen = new Map<string, { status: Status; note?: string }>();
    const errs: { field: string; message: string }[] = [];
    (dto.entries ?? []).forEach((e, i) => {
      if (!byId.has(e.student_id)) errs.push({ field: `entries.${i}.student_id`, message: 'student is not enrolled in this class/section' });
      else if (chosen.has(e.student_id)) errs.push({ field: `entries.${i}.student_id`, message: 'duplicate student in request' });
      chosen.set(e.student_id, { status: e.status, note: e.note });
    });
    if (errs.length) throw validation('Validation failed', errs);

    const pending = roster.filter((r) => !r.marked);
    const rows = pending.map((r) => {
      const c = chosen.get(r.student.id);
      return { student_id: r.student.id, session_id: ctx.sessionId, date, status: (c?.status ?? 'absent') as Status, source: 'manual' as const, marked_by: user.id, note: c?.note ?? null };
    });
    try {
      const closure = await this.prisma.$transaction(async (tx: any) => {
        // Closure row first: its primary key makes a concurrent second close fail before any record is written.
        const c = await tx.attendanceDayClosure.create({ data: { session_id: ctx.sessionId, class_id: dto.class_id, section_id: dto.section_id, date, confirmed_by: user.id } });
        if (rows.length) await tx.attendanceRecord.createMany({ data: rows, skipDuplicates: true });
        return c;
      });
      return {
        session_id: ctx.sessionId,
        class_id: dto.class_id,
        section_id: dto.section_id,
        date: dto.date,
        confirmed_by: user.id,
        confirmed_at: (closure.confirmed_at ?? new Date()).toISOString(),
        absent_marked: rows.filter((r) => r.status === 'absent').length,
        marked_total: rows.length,
      };
    } catch (e) {
      if (isUnique(e)) throw conflict('Attendance for this section and date is already closed');
      throw e;
    }
  }

  // ---------- correction ----------
  async correct(user: AuthUser, id: string, dto: CorrectionDto) {
    const reason = dto.reason?.trim();
    if (!reason || reason.length < 3) throw validation('A reason is required', [{ field: 'reason', message: 'reason must be at least 3 characters' }]);
    const rec: any = await this.prisma.attendanceRecord.findUnique({ where: { id }, include: { student: true } });
    if (!rec) throw notFound('Attendance record not found');
    const ctx = await this.loadCtx();
    const enr = await this.prisma.enrollment.findUnique({ where: { student_id_session_id: { student_id: rec.student_id, session_id: rec.session_id } } });
    if (user.role === 'teacher') {
      if (!enr) throw forbidden('You are not assigned to this class/section');
      await this.assertSection(user, enr.class_id, enr.section_id, rec.session_id);
      this.assertDateAllowed(user, dbToDate(rec.date), ctx);
    }
    if (rec.status === dto.status) throw validation('Status is unchanged', [{ field: 'status', message: 'new status equals the current status' }]);

    const updated = await this.prisma.$transaction(async (tx: any) => {
      await tx.attendanceCorrection.create({ data: { record_id: id, old_status: rec.status, new_status: dto.status, reason, changed_by: user.id } });
      return tx.attendanceRecord.update({ where: { id }, data: { status: dto.status }, include: { student: true } });
    });
    await this.audit.record({
      actor: user.id,
      action: 'attendance.correct',
      entityType: 'attendance_record',
      entityId: id,
      before: { status: rec.status, source: rec.source },
      after: { status: dto.status, reason },
    });
    return this.recordOut(updated ?? { ...rec, status: dto.status }, enr?.roll_no);
  }
}
