import { Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { ApiError } from '../common/errors/api-error';
import { D, Dec, parseDecimal2 } from '../exams/decimal';
import { locked } from '../exams/errors';
import { PublicationService } from '../exams/publication.service';
import { cellKey, loadMarks, loadMax, loadSection, MarkRow, SectionData } from '../exams/section-data';
import { GradingService } from '../grading/grading.service';
import type { Tx } from '../tenancy/prisma-client';
import { RequestContext } from '../tenancy/request-context';
import { TeacherScopeService } from '../tenancy/teacher-scope.service';
import { TenantTx } from '../tenancy/tenant-tx';
import { MarkAutosaveDto, MarkEntryDto, MarksBulkDto } from './marks.dto';

/** The mark that stands in the cell now. */
export interface CurrentMark { obtained: string | null; is_absent: boolean; updated_by_name: string | null }
/** `current` comes with `stale`, so that a person can compare the two marks. */
export interface Rejected { enrollment_id: string; class_subject_id: string; code: string; message: string; current?: CurrentMark }
export interface MarksSaveResult { saved: number; rejected: Rejected[]; remaining: number }

const f2 = (d: Dec) => d.toFixed(2);
const snap = (e: { enrollmentId: string; classSubjectId: string; termNo: number; obtained?: unknown; isAbsent?: boolean }) =>
  ({ enrollment_id: e.enrollmentId, class_subject_id: e.classSubjectId, term_no: e.termNo, ...(e.obtained === undefined ? {} : { obtained: f2(new D(String(e.obtained))), is_absent: !!e.isAbsent }) });

/**
 * Marks entry. One live row per enrollment, subject and term; clearing a cell soft-deletes it. Saves are idempotent (the same value
 * again changes nothing and writes no audit row). A teacher may only write the subjects they are assigned in the section (a
 * section-wide assignment covers all subjects). A published term is locked (409), by this service and by a database trigger.
 */
@Injectable()
export class MarksService {
  constructor(
    private readonly tx: TenantTx, private readonly ctx: RequestContext, private readonly audit: AuditService,
    private readonly scope: TeacherScopeService, private readonly publications: PublicationService,
    private readonly grading: GradingService,
  ) {}

  private get auth() { return this.ctx.auth!; }

  /** null = every subject; otherwise the subject ids the caller may use in this section. 403 when the section is not theirs at all. */
  private async allowedSubjects(sectionId: string): Promise<Set<string> | null> {
    await this.scope.assertSection(sectionId);
    const s = await this.scope.resolve();
    if (s.unrestricted) return null;
    const mine = s.assignments.filter((a) => a.sectionId === sectionId);
    if (mine.some((a) => a.subjectId === null)) return null;
    return new Set(mine.map((a) => a.subjectId!));
  }

  // ---------------------------------------------------------------- GET /exams/marks
  async sheet(sectionId: string, termNo: 1 | 2 | 3, subjectId?: string) {
    const allowed = await this.allowedSubjects(sectionId);
    if (subjectId && allowed && !allowed.has(subjectId)) throw ApiError.forbidden('You are not assigned to this subject');
    return this.tx.run(async (db) => {
      const sec = await loadSection(db, sectionId);
      const subjects = sec.subjects.filter((s) => (!subjectId || s.subjectId === subjectId) && (!allowed || allowed.has(s.subjectId)));
      if (subjectId && subjects.length === 0) throw ApiError.notFound('Subject is not taught in this class');
      const csIds = subjects.map((s) => s.classSubjectId);
      const [max, marks, current] = await Promise.all([
        loadMax(db, csIds, termNo), loadMarks(db, sec.students.map((s) => s.enrollmentId), termNo, csIds), this.publications.current(db, sectionId, termNo),
      ]);
      const isLocked = current?.status === 'published';
      const scheme = isLocked && current.schemeId ? await this.grading.load(db, current.schemeId) : await this.grading.loadActive(db, this.auth.schoolId!);
      const entries = [];
      let remaining = 0;
      for (const st of sec.students) for (const sub of subjects) {
        const m = marks.get(cellKey(st.enrollmentId, sub.classSubjectId));
        if (!m) { remaining += 1; continue; }
        entries.push({ enrollment_id: st.enrollmentId, class_subject_id: sub.classSubjectId, obtained: f2(m.obtained), is_absent: m.isAbsent, updated_by_name: m.updatedByName, updated_at: m.updatedAt.toISOString() });
      }
      return {
        section_id: sectionId, term_no: termNo, locked: isLocked,
        students: sec.students.map((s) => ({ enrollment_id: s.enrollmentId, student_id: s.studentId, name: s.name, roll_no: s.rollNo })),
        subjects: subjects.map((s) => ({ class_subject_id: s.classSubjectId, name: s.name, max_marks: max.has(s.classSubjectId) ? f2(max.get(s.classSubjectId)!) : null })),
        entries, remaining, pass_mark: scheme.passMark,
      };
    });
  }

  // ---------------------------------------------------------------- PUT /exams/marks and PATCH /exams/marks
  async saveBulk(dto: MarksBulkDto): Promise<MarksSaveResult> {
    return this.save(dto.section_id, dto.term_no, dto.entries);
  }

  async saveCell(dto: MarkAutosaveDto): Promise<MarksSaveResult> {
    return this.save(dto.section_id, dto.term_no, [dto.entry], dto.client_updated_at ? new Date(dto.client_updated_at) : undefined);
  }

  private async save(sectionId: string, termNo: 1 | 2 | 3, entries: MarkEntryDto[], clientUpdatedAt?: Date): Promise<MarksSaveResult> {
    const allowed = await this.allowedSubjects(sectionId);
    return this.tx.run(async (db) => {
      await this.publications.lockSection(db, sectionId, 'shared');
      const sec = await loadSection(db, sectionId);
      if (await this.publications.isPublished(db, sectionId, termNo)) throw locked(`Term ${termNo} results are published, so marks are locked. An admin must unpublish them first.`);
      const subjectOf = new Map(sec.subjects.map((s) => [s.classSubjectId, s]));
      if (allowed) {
        const bad = entries.find((e) => { const s = subjectOf.get(e.class_subject_id); return s && !allowed.has(s.subjectId); });
        if (bad) throw ApiError.forbidden('You are not assigned to one of these subjects');
      }
      const enrolled = new Set(sec.students.map((s) => s.enrollmentId));
      const csIds = sec.subjects.map((s) => s.classSubjectId);
      const max = await loadMax(db, csIds, termNo);
      const existing = await db.mark.findMany({ where: { enrollmentId: { in: entries.map((e) => e.enrollment_id) }, termNo, deletedAt: null } });
      const live = new Map(existing.map((m) => [cellKey(m.enrollmentId, m.classSubjectId), m]));
      const rejected: Rejected[] = [];
      let saved = 0;
      const label = `${sec.className} ${sec.sectionName}`; // for the people who read the activity log; the child is not named there
      const noted = (m: Parameters<typeof snap>[0]) => ({ ...snap(m), section_label: label, subject_name: subjectOf.get(m.classSubjectId)?.name });
      const reject = (e: MarkEntryDto, code: string, message: string, current?: CurrentMark) => rejected.push({ enrollment_id: e.enrollment_id, class_subject_id: e.class_subject_id, code, message, ...(current ? { current } : {}) });
      const rejectStale = (e: MarkEntryDto, message: string, cur?: (typeof existing)[number]) =>
        reject(e, 'stale', message, { obtained: cur ? f2(new D(String(cur.obtained))) : null, is_absent: cur?.isAbsent ?? false, updated_by_name: cur?.updatedByName ?? null });

      for (const e of entries) {
        if (!enrolled.has(e.enrollment_id)) { reject(e, 'not_in_section', 'This student is not enrolled in the section'); continue; }
        if (!subjectOf.has(e.class_subject_id)) { reject(e, 'unknown_subject', 'This subject is not taught in the section\'s class'); continue; }
        const key = cellKey(e.enrollment_id, e.class_subject_id);
        const cur = live.get(key);

        // clear a cell
        if (!e.is_absent && e.obtained === null) {
          if (cur) {
            const stale = this.stale(cur, e, clientUpdatedAt);
            if (stale) { rejectStale(e, stale, cur); continue; }
            await db.mark.update({ where: { id: cur.id }, data: { deletedAt: new Date(), updatedBy: this.auth.userId, updatedByName: this.name() } });
            live.delete(key);
            await this.audit.log('marks.clear', 'mark', cur.id, { before: noted(cur) });
          }
          saved += 1; continue;
        }

        let value: Dec;
        if (e.is_absent) {
          if (e.obtained !== null && !new D(e.obtained).eq(0)) { reject(e, 'invalid_value', 'An absent student has no marks: leave the value empty or 0'); continue; }
          value = new D(0);
        } else {
          const p = parseDecimal2(e.obtained);
          if (!p.ok) { reject(e, 'invalid_value', `Marks ${p.message}`); continue; }
          value = p.value;
          const mx = max.get(e.class_subject_id);
          if (!mx) { reject(e, 'max_not_set', 'Max marks are not set for this subject and term'); continue; }
          if (value.gt(mx)) { reject(e, 'above_max', `Marks cannot be above ${f2(mx)}`); continue; }
        }
        if (!max.has(e.class_subject_id)) { reject(e, 'max_not_set', 'Max marks are not set for this subject and term'); continue; }

        if (cur && new D(String(cur.obtained)).eq(value) && cur.isAbsent === e.is_absent) { saved += 1; continue; } // idempotent: nothing to write
        if (cur) {
          const stale = this.stale(cur, e, clientUpdatedAt);
          if (stale) { rejectStale(e, stale, cur); continue; }
          const row = await db.mark.update({ where: { id: cur.id }, data: { obtained: f2(value), isAbsent: e.is_absent, updatedBy: this.auth.userId, updatedByName: this.name() } });
          live.set(key, row);
          await this.audit.log('marks.update', 'mark', cur.id, { before: noted(cur), after: noted(row) });
        } else {
          if (e.base && e.base.obtained !== null) { rejectStale(e, 'Someone else cleared this mark. Reload to see it.'); continue; }
          const row = await db.mark.create({ data: { schoolId: this.auth.schoolId!, enrollmentId: e.enrollment_id, classSubjectId: e.class_subject_id, termNo, obtained: f2(value), isAbsent: e.is_absent,
            enteredBy: this.auth.userId, enteredByName: this.name(), updatedBy: this.auth.userId, updatedByName: this.name() } });
          live.set(key, row);
          await this.audit.log('marks.set', 'mark', row.id, { after: noted(row) });
        }
        saved += 1;
      }
      return { saved, rejected, remaining: await this.remaining(db, sec, termNo, allowed) };
    });
  }

  private name() { return (this.auth.displayName ?? this.auth.email ?? null)?.slice(0, 120) ?? null; }

  /**
   * This cell was changed after the phone last read it: refuse instead of silently overwriting. A phone that keeps marks offline sends
   * what the cell held then (`base`); an older app sends the time.
   */
  private stale(cur: { obtained: unknown; isAbsent: boolean; updatedAt: Date; updatedBy: string | null; updatedByName: string | null }, e: MarkEntryDto, clientUpdatedAt?: Date): string | null {
    if (e.base) {
      if (e.base.obtained !== null && new D(e.base.obtained).eq(String(cur.obtained)) && e.base.is_absent === cur.isAbsent) return null;
    } else if (!clientUpdatedAt || cur.updatedBy === this.auth.userId || cur.updatedAt.getTime() <= clientUpdatedAt.getTime()) return null;
    return `${cur.updatedByName ?? 'Someone else'} changed this mark at ${cur.updatedAt.toISOString()}. Reload to see it.`;
  }

  private async remaining(db: Tx, sec: SectionData, termNo: number, allowed: Set<string> | null): Promise<number> {
    const subjects = sec.subjects.filter((s) => !allowed || allowed.has(s.subjectId));
    const marks: Map<string, MarkRow> = await loadMarks(db, sec.students.map((s) => s.enrollmentId), termNo, subjects.map((s) => s.classSubjectId));
    return sec.students.length * subjects.length - marks.size;
  }
}
