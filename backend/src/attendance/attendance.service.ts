import { Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { AuditService } from '../audit/audit.service';
import { ApiError } from '../common/errors/api-error';
import { paginate, skipTake } from '../common/http/pagination';
import { loadSection } from '../exams/section-data';
import { QrService } from '../qr/qr.service';
import { timeToHHMM } from '../schools/school.mapper';
import { EnrollmentView, summaryView } from '../students/student.view';
import type { Tx } from '../tenancy/prisma-client';
import { RequestContext } from '../tenancy/request-context';
import { TeacherScopeService } from '../tenancy/teacher-scope.service';
import { TenantTx } from '../tenancy/tenant-tx';
import { ConfirmDto, ConflictQuery, CorrectDto, ManualDto, ScanDto, Status, SyncDto, SyncItemDto } from './attendance.dto';
import { CLOCK_TOLERANCE_MS, dayError, dayProblem, DayRules, scanStatus, schoolDate, toDb } from './dates';
import { EntryRow, entryViews } from './entry.view';
import { Actor, NewEntry, placeEntries } from './place';

type StudentRecord = Parameters<typeof summaryView>[0];
interface Enrolled extends EnrollmentView { studentId: string; student: StudentRecord; sessionStart: string; sessionEnd: string }
const day = (d: Date) => d.toISOString().slice(0, 10);

@Injectable()
export class AttendanceService {
  constructor(
    private readonly tx: TenantTx, private readonly ctx: RequestContext, private readonly scope: TeacherScopeService,
    private readonly qr: QrService, private readonly audit: AuditService,
  ) {}

  /** Replaced in tests. */
  now = (): Date => new Date();

  private get actor(): Actor {
    const a = this.ctx.auth!;
    return { schoolId: a.schoolId!, userId: a.userId, name: a.displayName ?? a.email };
  }
  private get isGate() { return this.ctx.auth!.role === 'gate'; }

  // ---------------------------------------------------------------- one card
  async scan(b: ScanDto) {
    const at = new Date(b.scanned_at);
    if (at.getTime() > this.now().getTime() + CLOCK_TOLERANCE_MS) throw ApiError.validation([{ field: 'scanned_at', code: 'future', message: 'The scan time is in the future. Check the clock on this phone' }]);
    if (schoolDate(at) !== b.date) throw ApiError.validation([{ field: 'date', code: 'mismatch', message: 'date must be the day of the scan' }]);
    if (b.section_id && !this.isGate) await this.scope.assertSection(b.section_id);
    return this.tx.run(async (db) => {
      const invalid = (reason: string, e?: Enrolled) => ({ result: 'invalid' as const, student: e ? this.summary(e) : null, entry: null, first_marked_at: null, reason });
      const [check] = await this.qr.check(db, [b.token]);
      if (!check.ok) return invalid(check.reason);
      const e = (await this.enrolled(db, [check.studentId])).get(check.studentId);
      if (!e) return invalid('not_enrolled');
      if (!this.isGate && !(await this.inScope(e.section_id))) return invalid('not_assigned'); // no name: not this teacher's student
      if (b.section_id && b.section_id !== e.section_id) return invalid('other_section', e);
      const s = await this.settings(db), problem = dayProblem(b.date, this.rules(s, e));
      if (problem) throw ApiError.validation([dayError(problem)]);
      const [r] = await placeEntries(db, this.actor, [{ clientUuid: b.client_uuid, enrollmentId: e.id, sectionId: e.section_id, date: b.date, status: scanStatus(at, s.cutoff), source: 'qr', markedAt: at }], { recordConflicts: true });
      if (r.kind === 'reused_id') throw ApiError.validation([{ field: 'client_uuid', code: 'reused', message: 'client_uuid was already used for another entry' }]);
      return {
        result: r.kind === 'accepted' ? ('marked' as const) : ('already_marked' as const), student: this.summary(e),
        entry: (await entryViews(db, [r.row])).get(r.row.id)!, first_marked_at: r.row.markedAt.toISOString(), reason: r.kind === 'conflict' ? 'different_status' : null,
      };
    });
  }

  // ---------------------------------------------------------------- "Save attendance"
  async manual(b: ManualDto) {
    await this.scope.assertSection(b.section_id);
    return this.tx.run((db) => this.saveDay(db, b.section_id, b.date, async (roster) => {
      this.assertInSection(b.entries, roster, 'entries');
      return b.entries.map((x) => ({ ...x, client_uuid: x.client_uuid ?? randomUUID() }));
    }, true));
  }

  /**
   * After scanning: everyone without an entry gets the status staff chose, else the one the review proposed (see `proposal`).
   */
  async confirm(b: ConfirmDto) {
    await this.scope.assertSection(b.section_id);
    return this.tx.run((db) => this.saveDay(db, b.section_id, b.date, async (roster, students) => {
      this.assertInSection(b.decisions, roster, 'decisions');
      const chosen = new Map(b.decisions.map((d) => [d.student_id, d.status]));
      const savedBefore = await this.isSaved(db, b.section_id, b.date);
      const marked = new Set((await db.attendance.findMany({ where: { enrollmentId: { in: [...roster.values()] }, date: toDb(b.date) }, select: { enrollmentId: true } })).map((r) => r.enrollmentId));
      return students.flatMap((s) => {
        const status = chosen.get(s.studentId) ?? (marked.has(s.enrollmentId) ? null : this.proposal(s, b.date, savedBefore));
        return status ? [{ student_id: s.studentId, status, client_uuid: randomUUID() }] : [];
      });
    }, false)); // A child scanned while staff were looking at the list keeps the scan; that is not a disagreement to report.
  }

  /**
   * Absent, for a child without an entry. The exception is a child who joined the section after a day that is already saved: they
   * were not there to be absent, so staff must choose (null). On a day nobody has saved yet the joining date is not used, because a
   * school may enter its students first and older attendance afterwards.
   */
  private proposal(s: { enrolledAt: Date }, date: string, saved: boolean): 'absent' | null {
    return saved && schoolDate(s.enrolledAt) > date ? null : 'absent';
  }

  private async saveDay(
    db: Tx, sectionId: string, date: string,
    pick: (roster: Map<string, string>, students: { studentId: string; enrollmentId: string; enrolledAt: Date }[]) => Promise<{ student_id: string; status: Status; client_uuid: string }[]>, recordConflicts: boolean,
  ) {
    const sec = await loadSection(db, sectionId);
    const year = (await db.academicYear.findFirst({ where: { id: sec.academicYearId } }))!;
    const problem = dayProblem(date, this.rules(await this.settings(db), { sessionStart: day(year.startDate), sessionEnd: day(year.endDate) }));
    if (problem) throw ApiError.validation([dayError(problem)]);
    const roster = new Map(sec.students.map((s) => [s.studentId, s.enrollmentId]));
    const chosen = await pick(roster, sec.students), at = this.now();
    const placed = await placeEntries(db, this.actor, chosen.map((c): NewEntry => ({ clientUuid: c.client_uuid, enrollmentId: roster.get(c.student_id)!, sectionId, date, status: c.status, source: 'manual', markedAt: at })), { recordConflicts });
    if (placed.some((p) => p.kind === 'reused_id')) throw ApiError.validation([{ field: 'entries', code: 'reused', message: 'A client_uuid was already used for another entry' }]);
    await this.markSaved(db, [{ sectionId, date }]);
    const saved = placed.filter((p) => p.kind === 'accepted').length;
    const kept = placed.flatMap((p) => (p.kind === 'duplicate' || p.kind === 'conflict' ? [p.row] : []));
    await this.audit.log('attendance.save', 'attendance_day', sectionId, { after: { date, saved, already_marked: kept.length } });
    const views = await entryViews(db, kept);
    // Children left without any entry. Reports cannot count them, so the app shows this number.
    const unmarked = roster.size - (await db.attendance.count({ where: { enrollmentId: { in: [...roster.values()] }, date: toDb(date) } }));
    return { saved, duplicates: kept.map((r) => views.get(r.id)!), unmarked };
  }

  private assertInSection(items: { student_id: string }[], roster: Map<string, string>, field: string) {
    const bad = items.flatMap((x, i) => (roster.has(x.student_id) ? [] : [{ field: `${field}.${i}.student_id`, code: 'other_section', message: 'This student is not in the section' }]));
    if (bad.length) throw ApiError.validation(bad);
  }

  /** The row is written once and stays: who saved the day first and when. */
  private async markSaved(db: Tx, days: { sectionId: string; date: string }[]) {
    const a = this.actor;
    const unique = [...new Map(days.map((d) => [`${d.sectionId}:${d.date}`, d])).entries()].sort(([x], [y]) => x.localeCompare(y)).map(([, d]) => d);
    if (unique.length) await db.attendanceDay.createMany({ data: unique.map((d) => ({ schoolId: a.schoolId, sectionId: d.sectionId, date: toDb(d.date), savedAt: this.now(), savedBy: a.userId, savedByName: a.name })), skipDuplicates: true });
  }
  private async isSaved(db: Tx, sectionId: string, date: string) { return !!(await db.attendanceDay.findFirst({ where: { sectionId, date: toDb(date) }, select: { id: true } })); }

  /** Which of the caller's sections have saved attendance on a day (today by default). Sections that had no children yet on that day are left out, unless it was saved. */
  async dayStatus(date = schoolDate(this.now())) {
    const mine = await this.scope.sectionIds();
    return this.tx.run(async (db) => {
      const inSession = { deletedAt: null, startDate: { lte: toDb(date) }, endDate: { gte: toDb(date) } };
      const [settings, all] = await Promise.all([
        this.settings(db),
        db.section.findMany({
          where: { deletedAt: null, class: { deletedAt: null, academicYear: inSession }, ...(mine ? { id: { in: mine } } : {}) },
          include: { class: { select: { name: true } } }, orderBy: [{ class: { displayOrder: 'asc' } }, { class: { name: 'asc' } }, { name: 'asc' }, { id: 'asc' }],
        }),
      ]);
      const sectionId = { in: all.map((s) => s.id) };
      const [children, days, entries] = await Promise.all([
        db.enrollment.groupBy({ by: ['sectionId'], where: { sectionId, deletedAt: null, student: { deletedAt: null } }, _min: { createdAt: true } }),
        db.attendanceDay.findMany({ where: { sectionId, date: toDb(date) }, select: { sectionId: true } }),
        db.attendance.groupBy({ by: ['sectionId', 'status'], where: { sectionId, date: toDb(date) }, _count: true }),
      ]);
      const counts = new Map(days.map((d) => [d.sectionId, { present: 0, absent: 0, late: 0, leave: 0 }]));
      for (const e of entries) { const c = counts.get(e.sectionId); if (c) c[e.status as Status] = e._count; }
      const used = new Set(children.filter((c) => schoolDate(c._min.createdAt!) <= date).map((c) => c.sectionId)); // nobody was missing before the first child joined
      return {
        date, day_off: settings.weeklyOff.includes(toDb(date).getUTCDay()),
        sections: all.filter((s) => used.has(s.id) || counts.has(s.id)).map((s) => ({ section_id: s.id, class_name: s.class.name, section_name: s.name, saved: counts.has(s.id), counts: counts.get(s.id) ?? null })),
      };
    });
  }

  async review(sectionId: string, date: string) {
    await this.scope.assertSection(sectionId);
    return this.tx.run(async (db) => {
      const sec = await loadSection(db, sectionId);
      const ids = sec.students.map((s) => s.enrollmentId);
      const rows = await db.attendance.findMany({ where: { date: toDb(date), OR: [{ sectionId }, { enrollmentId: { in: ids } }] }, orderBy: [{ markedAt: 'asc' }, { id: 'asc' }] });
      const marked = new Set(rows.map((r) => r.enrollmentId)), views = await entryViews(db, rows), saved = await this.isSaved(db, sectionId, date);
      return {
        section_id: sectionId, date, scanned: rows.map((r) => views.get(r.id)!), saved,
        unscanned: sec.students.filter((s) => !marked.has(s.enrollmentId)).map((s) => ({
          student: summaryView({ ...s, id: s.studentId }, { id: s.enrollmentId, session_id: sec.academicYearId, class_id: sec.classId, class_name: sec.className, section_id: sectionId, section_name: sec.sectionName, roll_no: s.rollNo }),
          proposed_status: this.proposal(s, date, saved),
        })),
      };
    });
  }

  // ---------------------------------------------------------------- offline phones
  /** Every item gets an answer, so the phone can clear its queue: a bad item never blocks the good ones. */
  sync(b: SyncDto) {
    return this.tx.run(async (db) => {
      const accepted: { client_uuid: string; id: string }[] = [], duplicate: { client_uuid: string; id: string; reason: string }[] = [];
      const conflict: { client_uuid: string; existing: unknown; submitted_status: Status; reason: string }[] = [];
      const refuse = (i: SyncItemDto, reason: string) => { conflict.push({ client_uuid: i.client_uuid, existing: null, submitted_status: i.status, reason }); };

      // Entries that arrived before are answered first: the card may have been replaced or the child moved since, but the entry is stored.
      const known = new Map((await db.attendance.findMany({ where: { clientUuid: { in: b.entries.map((i) => i.client_uuid) } } })).map((r) => [r.clientUuid, r]));
      const owner = new Map((await db.enrollment.findMany({ where: { id: { in: [...known.values()].map((r) => r.enrollmentId) } }, select: { id: true, studentId: true } })).map((e) => [e.id, e.studentId]));
      const fresh = b.entries.filter((i) => {
        const r = known.get(i.client_uuid);
        if (!r || owner.get(r.enrollmentId) !== i.student_id || day(r.date) !== i.date) return true;
        duplicate.push({ client_uuid: i.client_uuid, id: r.id, reason: 'same_client_uuid' });
        return false;
      });

      const withToken = fresh.filter((i) => i.token !== undefined);
      const checks = new Map((await this.qr.check(db, withToken.map((i) => i.token!))).map((c, k) => [withToken[k], c]));
      const students = await this.enrolled(db, [...new Set(fresh.map((i) => i.student_id))]);
      const s = await this.settings(db), good: { item: SyncItemDto; entry: NewEntry }[] = [];
      for (const i of fresh) {
        const at = new Date(i.recorded_at), e = students.get(i.student_id), card = checks.get(i);
        if (this.isGate && (i.source !== 'qr' || !card)) { refuse(i, 'gate_scans_only'); continue; }
        if (card && !card.ok) { refuse(i, card.reason); continue; }
        if (card?.ok && card.studentId !== i.student_id) { refuse(i, 'bad_signature'); continue; }
        if (!e) { refuse(i, 'not_enrolled'); continue; }
        if (!this.isGate && !(await this.inScope(e.section_id))) { refuse(i, 'not_assigned'); continue; }
        if (i.section_id && i.section_id !== e.section_id) { refuse(i, 'other_section'); continue; }
        if (at.getTime() > this.now().getTime() + CLOCK_TOLERANCE_MS) { refuse(i, 'future_date'); continue; }
        if (i.source === 'qr' && schoolDate(at) !== i.date) { refuse(i, 'date_mismatch'); continue; }
        const problem = dayProblem(i.date, this.rules(s, e));
        if (problem) { refuse(i, problem); continue; }
        // A scan's status is worked out here from its time, so all phones follow the school's current cut-off.
        const status = i.source === 'qr' ? scanStatus(at, s.cutoff) : i.status;
        good.push({ item: i, entry: { clientUuid: i.client_uuid, enrollmentId: e.id, sectionId: e.section_id, date: i.date, status, source: i.source, markedAt: at } });
      }
      const placed = await placeEntries(db, this.actor, good.map((g) => g.entry), { recordConflicts: true });
      // Manual entries leave a phone only when staff tapped "Save attendance" there.
      await this.markSaved(db, good.filter((g, k) => g.item.source === 'manual' && placed[k].kind !== 'reused_id').map((g) => ({ sectionId: g.entry.sectionId, date: g.entry.date })));
      const views = await entryViews(db, placed.flatMap((p) => (p.kind === 'conflict' ? [p.row] : [])));
      placed.forEach((p, k) => {
        const { item } = good[k], client_uuid = item.client_uuid;
        if (p.kind === 'accepted') accepted.push({ client_uuid, id: p.row.id });
        else if (p.kind === 'duplicate') duplicate.push({ client_uuid, id: p.row.id, reason: p.reason });
        else if (p.kind === 'conflict') conflict.push({ client_uuid, existing: views.get(p.row.id)!, submitted_status: good[k].entry.status, reason: 'different_status' });
        else refuse(item, 'client_uuid_reused');
      });
      if (accepted.length || conflict.length) await this.audit.log('attendance.sync', 'attendance', null, { after: { device_id: b.device_id, accepted: accepted.length, duplicate: duplicate.length, conflict: conflict.length } });
      return { accepted, duplicate, conflict };
    });
  }

  // ---------------------------------------------------------------- corrections
  async conflicts(q: ConflictQuery) {
    if (q.sectionId) await this.scope.assertSection(q.sectionId);
    const mine = await this.scope.sectionIds();
    return this.tx.run(async (db) => {
      const sectionId = q.sectionId ?? (mine ? { in: mine } : undefined);
      const where = { ...(sectionId ? { attendance: { sectionId } } : {}), ...(q.resolved === undefined ? {} : { resolvedAt: q.resolved ? { not: null } : null }) };
      const [total, rows] = await Promise.all([
        db.attendanceConflict.count({ where }),
        db.attendanceConflict.findMany({ where, include: { attendance: true }, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], ...skipTake(q) }),
      ]);
      const views = await entryViews(db, rows.map((r) => r.attendance));
      return paginate(rows.map((r) => {
        const kept = views.get(r.attendanceId)!;
        return {
          id: r.id, student_id: kept.student_id, student_name: kept.student_name, date: kept.date, kept, rejected_status: r.rejectedStatus, rejected_source: r.rejectedSource,
          rejected_at: r.rejectedAt.toISOString(), resolved: r.resolvedAt !== null,
        };
      }), total, q);
    });
  }

  /**
   * Changes one entry, with a reason. Teachers may correct their own sections; once an admin has corrected an entry only an admin
   * may change it again. Any open conflict on the entry is settled by this. Sending the current status back settles a conflict
   * by keeping the entry as it is.
   */
  correct(id: string, b: CorrectDto) {
    return this.tx.run(async (db) => {
      const cur = (await db.attendance.findFirst({ where: { id } })) as EntryRow | null;
      if (!cur) throw ApiError.notFound('Attendance entry not found');
      await this.scope.assertSection(cur.sectionId);
      const a = this.actor, role = this.ctx.auth!.role as 'admin' | 'teacher';
      if (role === 'teacher' && cur.correctedRole === 'admin') throw ApiError.forbidden('An admin has already corrected this entry, so only an admin can change it');
      const open = await db.attendanceConflict.count({ where: { attendanceId: id, resolvedAt: null } });
      // With base_status a phone may send the same correction again when it never saw the answer.
      if (cur.status === b.status && !open && b.base_status) return (await entryViews(db, [cur])).get(id)!;
      if (b.base_status && cur.status !== b.base_status && cur.status !== b.status) throw ApiError.conflict('This entry was changed by someone else. Open it again');
      if (cur.status === b.status && !open) throw ApiError.validation([{ field: 'status', code: 'unchanged', message: 'The entry already has this status' }]);
      // Matches only the entry as it was read, so of two people correcting at once the second is told to look again.
      const hit = await db.attendance.updateMany({ where: { id, status: cur.status, correctedRole: cur.correctedRole }, data: { status: b.status, correctedRole: role } });
      if (!hit.count) throw ApiError.conflict('This entry was changed by someone else. Open it again');
      if (cur.status !== b.status) await db.attendanceCorrection.create({ data: { schoolId: a.schoolId, attendanceId: id, oldStatus: cur.status, newStatus: b.status, reason: b.reason, changedBy: a.userId, changedByName: a.name } });
      await db.attendanceConflict.updateMany({ where: { attendanceId: id, resolvedAt: null }, data: { resolvedAt: this.now() } });
      await this.audit.log('attendance.correct', 'attendance', id, { before: { status: cur.status }, after: { status: b.status, date: day(cur.date), conflicts_settled: open }, reason: b.reason });
      return (await entryViews(db, [{ ...cur, status: b.status }])).get(id)!;
    });
  }

  // ---------------------------------------------------------------- helpers
  private async inScope(sectionId: string) {
    const ids = await this.scope.sectionIds();
    return ids === null || ids.includes(sectionId);
  }

  private async settings(db: Tx): Promise<{ cutoff: string; weeklyOff: number[] }> {
    const s = await db.schoolSettings.findFirst({ where: { schoolId: this.actor.schoolId }, select: { lateCutoff: true, weeklyOffDays: true } });
    return { cutoff: s ? timeToHHMM(s.lateCutoff) : '08:30', weeklyOff: s?.weeklyOffDays ?? [0] };
  }
  private rules(s: { weeklyOff: number[] }, session: { sessionStart: string; sessionEnd: string }): DayRules {
    return { today: schoolDate(this.now()), weeklyOff: s.weeklyOff, sessionStart: session.sessionStart, sessionEnd: session.sessionEnd };
  }

  /** Current-session enrollment of each student who has one. */
  private async enrolled(db: Tx, studentIds: string[]): Promise<Map<string, Enrolled>> {
    const year = studentIds.length ? await db.academicYear.findFirst({ where: { isCurrent: true, deletedAt: null } }) : null;
    if (!year) return new Map();
    const rows = await db.enrollment.findMany({ where: { studentId: { in: studentIds }, academicYearId: year.id, deletedAt: null, student: { deletedAt: null } }, include: { student: true } });
    const sections = new Map((await db.section.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.sectionId))] } }, include: { class: true } })).map((s) => [s.id, s]));
    return new Map(rows.map((r) => {
      const s = sections.get(r.sectionId)!;
      return [r.studentId, {
        id: r.id, session_id: year.id, class_id: s.classId, class_name: s.class.name, section_id: s.id, section_name: s.name, roll_no: r.rollNo,
        studentId: r.studentId, student: r.student, sessionStart: day(year.startDate), sessionEnd: day(year.endDate),
      }];
    }));
  }

  /** The gate phone sees who was scanned and nothing about how to reach the family. */
  private summary(e: Enrolled) {
    const v = summaryView(e.student, e);
    return this.isGate ? { ...v, whatsapp_number_masked: '', whatsapp_opt_in: false } : v;
  }
}
