import { Injectable } from '@nestjs/common';
import { PrismaService } from '../auth/prisma.service';
import { TeacherScopeService } from '../auth/teacher-scope.service';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { forbidden, notFound, validation } from '../auth/errors';
import { addDays, dateToDb, dbToDate, isValidDateString, localDateString } from '../attendance/date.util';
import { DiaryCreateDto, DiaryListQuery, DiaryPublishDto, DiaryUpdateDto } from './diary.dto';
import { cleanLine, HOMEWORK_MAX, NOTES_MAX, stripControl, TITLE_MAX, textLength } from './diary.text';

export const DIARY_TIMEZONE = 'Asia/Karachi';
export const TEACHER_EDIT_WINDOW_DAYS = 30;

const SUBJECT_SELECT = { select: { id: true, name: true, code: true } };

/**
 * NOTE: schema.prisma currently lacks `DiaryStatus.archived` and `DiaryEntry.title`; the generated client
 * types therefore do not know them. Access goes through an untyped handle until the schema is migrated.
 */
@Injectable()
export class DiaryService {
  /** Overridable clock (tests). */
  now: () => Date = () => new Date();

  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: TeacherScopeService,
    private readonly audit: AuditService,
  ) {}

  private get entries(): any { return (this.prisma as any).diaryEntry; }

  // ---------- helpers ----------
  private today(): string { return localDateString(this.now(), DIARY_TIMEZONE); }

  private checkDate(field: string, v: string): void {
    if (!isValidDateString(v)) throw validation('Invalid date', [{ field, message: `${field} must be a real YYYY-MM-DD date` }]);
  }

  private text(field: string, v: string, max: number, required: boolean): string | null {
    const s = stripControl(v);
    if (s.trim() === '') {
      if (required) throw validation(`${field} is required`, [{ field, message: `${field} must not be empty` }]);
      return null;
    }
    if (textLength(s) > max) throw validation(`${field} too long`, [{ field, message: `${field} must be at most ${max} characters` }]);
    return s;
  }

  private title(v: string | null | undefined): string | null | undefined {
    if (v === undefined) return undefined;
    if (v === null) return null;
    const s = cleanLine(v);
    if (s === '') return null;
    if (textLength(s) > TITLE_MAX) throw validation('title too long', [{ field: 'title', message: `title must be at most ${TITLE_MAX} characters` }]);
    return s;
  }

  private checkDue(entryDate: string, due: string | null | undefined): void {
    if (due == null) return;
    this.checkDate('due_date', due);
    if (due < entryDate) throw validation('due_date is before the entry date', [{ field: 'due_date', message: 'due_date must not be before the entry date' }]);
  }

  private async currentSessionId(): Promise<string> {
    const s = await this.prisma.academicSession.findFirst({ where: { is_current: true }, select: { id: true } });
    if (!s) throw validation('No current academic session is set');
    return s.id;
  }

  private async assertSectionBelongsToClass(classId: string, sectionId: string): Promise<void> {
    const sec = await this.prisma.section.findFirst({ where: { id: sectionId, class_id: classId }, select: { id: true } });
    if (!sec) throw validation('Section does not belong to the class', [{ field: 'section_id', message: 'section does not belong to class' }]);
  }

  private async assertSubjectInClass(sessionId: string, classId: string, subjectId: string): Promise<void> {
    const cs = await this.prisma.classSubject.findFirst({ where: { session_id: sessionId, class_id: classId, subject_id: subjectId }, select: { subject_id: true } });
    if (!cs) throw validation('Subject is not taught in this class', [{ field: 'subject_id', message: 'subject is not part of this class' }]);
  }

  private view(e: any) {
    return {
      id: e.id,
      session_id: e.session_id,
      class_id: e.class_id,
      section_id: e.section_id,
      date: dbToDate(e.date),
      subject: e.subject,
      title: e.title ?? null,
      homework: e.homework,
      notes: e.notes ?? null,
      due_date: e.due_date ? dbToDate(e.due_date) : null,
      status: e.status,
      created_by: e.created_by,
      updated_by: e.updated_by ?? null,
      created_at: e.created_at,
      updated_at: e.updated_at,
    };
  }

  private snapshot(e: any) {
    return {
      subject_id: e.subject_id,
      title: e.title ?? null,
      homework: e.homework,
      notes: e.notes ?? null,
      due_date: e.due_date ? dbToDate(e.due_date) : null,
      status: e.status,
    };
  }

  /** Loads an entry the caller may act on. Archived entries are invisible (404) to non-admins. */
  private async load(user: AuthUser, id: string): Promise<any> {
    const e = await this.entries.findUnique({ where: { id }, include: { subject: SUBJECT_SELECT } });
    if (!e || (e.status === 'archived' && user.role !== 'admin')) throw notFound('Diary entry not found');
    return e;
  }

  private assertEditWindow(user: AuthUser, entryDate: Date): void {
    if (user.role === 'admin') return;
    if (dbToDate(entryDate) < addDays(this.today(), -TEACHER_EDIT_WINDOW_DAYS)) {
      throw forbidden(`Entries older than ${TEACHER_EDIT_WINDOW_DAYS} days can only be changed by an admin`);
    }
  }

  // ---------- read ----------
  /** One section's entries for a date, grouped by subject. Never returns another section's entries. */
  async list(user: AuthUser, q: DiaryListQuery) {
    this.checkDate('date', q.date);
    await this.scope.assertAccess(user, { classId: q.class, sectionId: q.section });
    const includeArchived = user.role === 'admin' && q.include_archived === 'true';
    const rows: any[] = await this.entries.findMany({
      where: {
        class_id: q.class,
        section_id: q.section,
        date: dateToDb(q.date),
        ...(includeArchived ? {} : { status: { in: ['draft', 'published'] } }),
      },
      include: { subject: SUBJECT_SELECT },
      orderBy: [{ created_at: 'asc' }, { id: 'asc' }],
    });
    const groups = new Map<string, { subject: any; entries: any[] }>();
    for (const r of rows) {
      const g = groups.get(r.subject_id) ?? { subject: r.subject, entries: [] };
      g.entries.push(this.view(r));
      groups.set(r.subject_id, g);
    }
    const subjects = [...groups.values()].sort((a: any, b: any) => String(a.subject?.name ?? '').localeCompare(String(b.subject?.name ?? '')));
    return { class_id: q.class, section_id: q.section, date: q.date, subjects };
  }

  // ---------- create ----------
  async create(user: AuthUser, b: DiaryCreateDto) {
    this.checkDate('date', b.date);
    const sessionId = await this.currentSessionId();
    await this.scope.assertAccess(user, { sessionId, classId: b.class_id, sectionId: b.section_id, subjectId: b.subject_id });
    await this.assertSectionBelongsToClass(b.class_id, b.section_id);
    await this.assertSubjectInClass(sessionId, b.class_id, b.subject_id);
    const homework = this.text('homework', b.homework, HOMEWORK_MAX, true) as string;
    const notes = b.notes === undefined ? null : this.text('notes', b.notes, NOTES_MAX, false);
    const title = this.title(b.title) ?? null;
    this.checkDue(b.date, b.due_date);

    // Several entries per class/section/date/subject are allowed (distinguished by title).
    const created = await this.entries.create({
      data: {
        session_id: sessionId,
        class_id: b.class_id,
        section_id: b.section_id,
        date: dateToDb(b.date),
        subject_id: b.subject_id,
        title,
        homework,
        notes,
        due_date: b.due_date ? dateToDb(b.due_date) : null,
        status: b.status ?? 'draft',
        created_by: user.id,
      },
      include: { subject: SUBJECT_SELECT },
    });
    await this.audit.record({
      actor: user,
      action: 'diary.create',
      entityType: 'diary_entry',
      entityId: created.id,
      after: { class_id: b.class_id, section_id: b.section_id, date: b.date, ...this.snapshot(created) },
    });
    return this.view(created);
  }

  // ---------- edit ----------
  async update(user: AuthUser, id: string, b: DiaryUpdateDto) {
    const e = await this.load(user, id);
    await this.scope.assertAccess(user, { sessionId: e.session_id, classId: e.class_id, sectionId: e.section_id, subjectId: e.subject_id });
    this.assertEditWindow(user, e.date);

    const next: Record<string, unknown> = {};
    if (b.subject_id !== undefined && b.subject_id !== e.subject_id) {
      await this.scope.assertAccess(user, { sessionId: e.session_id, classId: e.class_id, sectionId: e.section_id, subjectId: b.subject_id });
      await this.assertSubjectInClass(e.session_id, e.class_id, b.subject_id);
      next.subject_id = b.subject_id;
    }
    if (b.homework !== undefined) next.homework = this.text('homework', b.homework, HOMEWORK_MAX, true);
    if (b.notes !== undefined) next.notes = b.notes === null ? null : this.text('notes', b.notes, NOTES_MAX, false);
    if (b.title !== undefined) next.title = this.title(b.title);
    if (b.due_date !== undefined) {
      this.checkDue(dbToDate(e.date), b.due_date);
      next.due_date = b.due_date === null ? null : b.due_date;
    }
    // Validate the due date that will be in force even when only the entry's existing due date remains.
    this.checkDue(dbToDate(e.date), 'due_date' in next ? (next.due_date as string | null) : e.due_date ? dbToDate(e.due_date) : null);

    const before = this.snapshot(e);
    const changed = Object.keys(next).filter((k) => (next[k] ?? null) !== ((before as any)[k] ?? null));
    if (changed.length === 0) return this.view(e); // nothing to change: keep updated_at/updated_by untouched

    const data: Record<string, unknown> = { updated_by: user.id };
    for (const k of changed) data[k] = k === 'due_date' && next[k] ? dateToDb(next[k] as string) : next[k];
    const updated = await this.entries.update({ where: { id }, data, include: { subject: SUBJECT_SELECT } });

    const pick = (src: any) => Object.fromEntries(changed.map((k) => [k, src[k] ?? null]));
    const ctx = { class_id: e.class_id, section_id: e.section_id, date: dbToDate(e.date) };
    await this.audit.record({
      actor: user,
      action: 'diary.update',
      entityType: 'diary_entry',
      entityId: id,
      before: { ...ctx, ...pick(before) },
      after: { ...ctx, ...pick(this.snapshot(updated)) },
    });
    return this.view(updated);
  }

  // ---------- soft delete ----------
  /** Sets status = archived. Never removes the row. Archiving twice is a no-op for admins. */
  async archive(user: AuthUser, id: string): Promise<void> {
    const e = await this.load(user, id);
    await this.scope.assertAccess(user, { sessionId: e.session_id, classId: e.class_id, sectionId: e.section_id, subjectId: e.subject_id });
    this.assertEditWindow(user, e.date);
    if (e.status === 'archived') return;
    await this.entries.update({ where: { id }, data: { status: 'archived', updated_by: user.id } });
    await this.audit.record({
      actor: user,
      action: 'diary.archive',
      entityType: 'diary_entry',
      entityId: id,
      before: { class_id: e.class_id, section_id: e.section_id, date: dbToDate(e.date), ...this.snapshot(e) },
      after: { status: 'archived' },
    });
  }

  // ---------- publish ----------
  /**
   * Publishes every draft of the section/date. Teachers publish only drafts of subjects they are assigned
   * (a section-level assignment covers all subjects); the rest stay draft and are counted in skipped.
   * Idempotent: a second call finds no drafts and reports published = 0.
   */
  async publish(user: AuthUser, b: DiaryPublishDto) {
    this.checkDate('date', b.date);
    await this.scope.assertAccess(user, { classId: b.class_id, sectionId: b.section_id });
    const drafts: any[] = await this.entries.findMany({
      where: { class_id: b.class_id, section_id: b.section_id, date: dateToDb(b.date), status: 'draft' },
      select: { id: true, subject_id: true },
    });
    let allowed = drafts;
    if (user.role === 'teacher') {
      const rows = (await this.scope.allowedSections(user)) ?? [];
      const mine = rows.filter((r) => r.class_id === b.class_id && r.section_id === b.section_id);
      const all = mine.some((r) => r.subject_id === null);
      const subjects = new Set(mine.map((r) => r.subject_id));
      allowed = drafts.filter((d) => all || subjects.has(d.subject_id));
    }
    let published = 0;
    if (allowed.length > 0) {
      // Status guard in the WHERE makes concurrent/repeated calls safe.
      const res = await this.entries.updateMany({
        where: { id: { in: allowed.map((d) => d.id) }, status: 'draft' },
        data: { status: 'published', updated_by: user.id },
      });
      published = res.count;
    }
    if (published > 0) {
      await this.audit.record({
        actor: user,
        action: 'diary.publish',
        entityType: 'diary_entry',
        entityId: null,
        before: { status: 'draft' },
        after: { status: 'published', class_id: b.class_id, section_id: b.section_id, date: b.date, count: published, entry_ids: allowed.map((d) => d.id) },
      });
    }
    return { published, skipped_not_permitted: drafts.length - allowed.length };
  }
}
