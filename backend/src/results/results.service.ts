import { Injectable } from '@nestjs/common';
import { ApiError } from '../common/errors/api-error';
import { Dec } from '../exams/decimal';
import { incompleteResults, TermNo } from '../exams/errors';
import { PublicationService, PublicationStatusView } from '../exams/publication.service';
import { cellKey, loadMarks, loadMax, loadSection, MarkRow, SectionData, StudentRow } from '../exams/section-data';
import { GradingService, LoadedScheme } from '../grading/grading.service';
import { maskPhone } from '../students/phone';
import type { Tx } from '../tenancy/prisma-client';
import { TeacherScopeService } from '../tenancy/teacher-scope.service';
import { TenantTx } from '../tenancy/tenant-tx';
import { CumulativeCalc, CumulativeSubjectInput, SubjectInput, calculateCumulative, calculateTerm, rankStudents, TermCalc } from './results.calc';

export interface StudentSummaryView {
  id: string; admission_no: string; name: string; class_name: string; section_name: string; section_id: string; roll_no: number | null;
  whatsapp_opt_in: boolean; whatsapp_number_masked: string;
}
export interface SubjectResultView { subject: string; max: string; obtained: string | null; is_absent: boolean; percentage: string | null; grade: string | null; passed: boolean | null; display: string | null }
export interface CumulativeSubjectView { subject: string; max_total: string | null; obtained_total: string | null; percentage: string | null; grade: string | null; passed: boolean | null; term_max: string[]; term_obtained: (string | null)[]; term_absent: boolean[] }

/**
 * Contract StudentResult plus three additive fields the contract has no place for: `complete` (every subject has a mark or ABS, and
 * for Term 3 every cumulative input too), `missing_subjects`, and per subject `display` ("ABS" or the marks). While incomplete the
 * numbers that cannot be known yet are null and `outcome` is null.
 */
export interface StudentResultView {
  student: StudentSummaryView; term_no: TermNo; session_name: string; publication: PublicationStatusView;
  subjects: SubjectResultView[]; total_max: string; total_obtained: string; percentage: string | null; outcome: 'PASS' | 'FAIL' | null; overall_grade: string | null;
  rank: number | null; cumulative: CumulativeSubjectView[] | null; cumulative_percentage: string | null; cumulative_grade: string | null; cumulative_outcome: 'PASS' | 'FAIL' | null;
  complete: boolean; missing_subjects: string[];
}
/** What later tasks (send, PDF) may use: only ever built for a complete result. */
export type FinalResult = StudentResultView & { complete: true; percentage: string; outcome: 'PASS' | 'FAIL'; scheme: { id: string; pass_mark: number; bands: { grade: string; min_pct: string; max_pct: string; is_fail: boolean }[] }; class_id: string; enrollment_id: string };

export interface SectionComputation { sectionId: string; termNo: TermNo; publication: PublicationStatusView; complete: boolean; scheme: LoadedScheme; sec: SectionData; students: StudentResultView[] }

const summary = (sec: SectionData, s: StudentRow): StudentSummaryView => ({
  id: s.studentId, admission_no: s.admissionNo, name: s.name, class_name: sec.className, section_name: sec.sectionName, section_id: sec.sectionId, roll_no: s.rollNo,
  whatsapp_opt_in: s.whatsappOptIn, whatsapp_number_masked: s.whatsappNumber ? maskPhone(s.whatsappNumber) : '',
});

@Injectable()
export class ResultsService {
  constructor(private readonly tx: TenantTx, private readonly scope: TeacherScopeService, private readonly grading: GradingService, private readonly publications: PublicationService) {}

  // ---------------------------------------------------------------- engine
  /**
   * All students of a section for one term. A published term uses the scheme frozen with it, otherwise the school's live scheme.
   * Term 3 also loads Terms 1 and 2 (same enrollment) for the per-subject cumulative columns, graded with Term 3's scheme.
   */
  async computeSection(db: Tx, sectionId: string, termNo: TermNo, schoolId: string): Promise<SectionComputation> {
    const sec = await loadSection(db, sectionId);
    const cur = await this.publications.current(db, sectionId, termNo);
    const scheme = cur?.status === 'published' && cur.schemeId ? await this.grading.load(db, cur.schemeId) : await this.grading.loadActive(db, schoolId);
    const terms: TermNo[] = termNo === 3 ? [1, 2, 3] : [termNo];
    const csIds = sec.subjects.map((s) => s.classSubjectId);
    const enrIds = sec.students.map((s) => s.enrollmentId);
    const max = new Map<number, Map<string, Dec>>(); const marks = new Map<number, Map<string, MarkRow>>();
    for (const t of terms) { max.set(t, await loadMax(db, csIds, t)); marks.set(t, await loadMarks(db, enrIds, t)); }

    const input = (t: number, st: StudentRow, sub: SectionData['subjects'][number]): SubjectInput => {
      const mx = max.get(t)!.get(sub.classSubjectId);
      const m = marks.get(t)!.get(cellKey(st.enrollmentId, sub.classSubjectId));
      // No max marks set: the subject cannot be calculated, so it counts as missing.
      if (!mx) return { subject_id: sub.classSubjectId, subject_name: sub.name, max: '0', obtained: null, is_absent: false };
      return { subject_id: sub.classSubjectId, subject_name: sub.name, max: mx, obtained: m ? m.obtained.toFixed(2) : null, is_absent: m?.isAbsent ?? false };
    };

    const calcs = sec.students.map((st) => {
      const term = calculateTerm(sec.subjects.map((sub) => input(termNo, st, sub)), scheme);
      let cum: CumulativeCalc | null = null;
      if (termNo === 3) {
        const subs: CumulativeSubjectInput[] = sec.subjects.map((sub) => ({ subject_id: sub.classSubjectId, subject_name: sub.name, terms: [input(1, st, sub), input(2, st, sub), input(3, st, sub)] }));
        cum = calculateCumulative(subs, scheme);
      }
      return { st, term, cum };
    });
    const ranks = rankStudents(calcs.map((c) => ({ id: c.st.enrollmentId, score: c.term.complete ? c.term.percentage : null })));
    const complete = calcs.length > 0 && calcs.every((c) => c.term.complete);
    const publication = await this.publications.statusOf(db, sectionId, termNo, complete);
    const students = calcs.map(({ st, term, cum }) => this.view(sec, st, termNo, publication, term, cum, ranks.get(st.enrollmentId) ?? null));
    return { sectionId, termNo, publication, complete, scheme, sec, students };
  }

  private view(sec: SectionData, st: StudentRow, termNo: TermNo, publication: PublicationStatusView, t: TermCalc, cum: CumulativeCalc | null, rank: number | null): StudentResultView {
    const cumulativeComplete = cum === null || cum.complete;
    return {
      student: summary(sec, st), term_no: termNo, session_name: sec.yearName, publication,
      subjects: t.subjects.map((s) => ({ subject: s.subject_name, max: s.max, obtained: s.obtained, is_absent: s.is_absent, percentage: s.percentage, grade: s.grade, passed: s.passed, display: s.display })),
      total_max: t.total_max, total_obtained: t.total_obtained, percentage: t.percentage, outcome: t.outcome, overall_grade: t.overall_grade, rank,
      cumulative: cum ? cum.subjects.map((c) => ({ subject: c.subject, max_total: c.max_total, obtained_total: c.obtained_total, percentage: c.percentage, grade: c.grade, passed: c.passed, term_max: c.term_max, term_obtained: c.term_obtained, term_absent: c.term_absent })) : null,
      cumulative_percentage: cum?.percentage ?? null, cumulative_grade: cum?.grade ?? null, cumulative_outcome: cum?.outcome ?? null,
      complete: t.complete && cumulativeComplete,
      missing_subjects: [...new Set([...t.missing_subjects.map((m) => m.subject_name), ...(cum ? cum.subjects.filter((c) => !c.complete).map((c) => c.subject) : [])])],
    };
  }

  /** The enrollment a student's result belongs to: the given session, else the current one, else the latest. */
  async enrollmentOf(db: Tx, studentId: string, academicYearId?: string) {
    const rows = await db.enrollment.findMany({ where: { studentId, deletedAt: null, student: { deletedAt: null }, ...(academicYearId ? { academicYearId } : {}) } });
    if (!rows.length) throw ApiError.notFound('Student has no enrollment');
    if (rows.length === 1) return rows[0];
    const years = await db.academicYear.findMany({ where: { id: { in: rows.map((r) => r.academicYearId) } } });
    const rank = (id: string) => { const y = years.find((x) => x.id === id); return [y?.isCurrent ? 1 : 0, y?.startDate.getTime() ?? 0]; };
    return [...rows].sort((a, b) => { const [ac, as] = rank(a.academicYearId); const [bc, bs] = rank(b.academicYearId); return bc - ac || bs - as; })[0];
  }

  /**
   * The only door for anything that sends or prints a result. Throws 422 `incomplete_results` unless every subject of the term has a
   * mark or ABS (and, for Term 3, every cumulative input exists). Callable under TenantTx or SystemTx (pass schoolId there).
   */
  async getFinalResult(db: Tx, studentId: string, termNo: TermNo, opts: { schoolId: string; academicYearId?: string }): Promise<FinalResult> {
    const r = await this.getResult(db, studentId, termNo, opts);
    if (!r.result.complete || r.result.percentage === null || r.result.outcome === null) {
      throw incompleteResults(`${r.result.student.name} has no result for term ${termNo} yet: ${r.result.missing_subjects.join(', ') || 'marks are missing'}`,
        r.result.missing_subjects.map((s) => ({ enrollment_id: r.enrollmentId, student_id: studentId, student_name: r.result.student.name, class_subject_id: '', subject_name: s })));
    }
    return this.final(r.result, r.result.percentage, r.result.outcome, r.scheme, r.classId, r.enrollmentId);
  }

  private final(r: StudentResultView, percentage: string, outcome: 'PASS' | 'FAIL', s: LoadedScheme, classId: string, enrollmentId: string): FinalResult {
    const scheme = { id: s.id, pass_mark: s.passMark, bands: s.bands.map((b) => ({ grade: b.grade, min_pct: b.min.toFixed(2), max_pct: b.max.toFixed(2), is_fail: b.is_fail })) };
    return { ...r, complete: true, percentage, outcome, scheme, class_id: classId, enrollment_id: enrollmentId };
  }

  /** The complete results of a computed section, for sending a whole section without computing it once per child. Incomplete ones are left out. */
  finalsOf(c: SectionComputation): FinalResult[] {
    const enrollments = new Map(c.sec.students.map((s) => [s.studentId, s.enrollmentId]));
    return c.students.flatMap((r) => (r.complete && r.percentage !== null && r.outcome !== null ? [this.final(r, r.percentage, r.outcome, c.scheme, c.sec.classId, enrollments.get(r.student.id)!)] : []));
  }

  /** Same without the guard: `result.complete` says whether it is final. Do not send or print a result whose `complete` is false. */
  async getResult(db: Tx, studentId: string, termNo: TermNo, opts: { schoolId: string; academicYearId?: string }) {
    const enr = await this.enrollmentOf(db, studentId, opts.academicYearId);
    const comp = await this.computeSection(db, enr.sectionId, termNo, opts.schoolId);
    const result = comp.students.find((s) => s.student.id === studentId);
    if (!result) throw ApiError.notFound('Student not found in this section');
    return { result, scheme: comp.scheme, classId: comp.sec.classId, enrollmentId: enr.id };
  }

  // ---------------------------------------------------------------- HTTP
  async student(studentId: string, termNo: TermNo, schoolId: string): Promise<StudentResultView> {
    return this.tx.run(async (db) => {
      const enr = await this.enrollmentOf(db, studentId);
      await this.scope.assertSection(enr.sectionId);
      const comp = await this.computeSection(db, enr.sectionId, termNo, schoolId);
      return comp.students.find((s) => s.student.id === studentId)!;
    });
  }

  /** Class sheet data: every student with the same fields as the individual result, ranked. */
  async section(sectionId: string, termNo: TermNo, schoolId: string) {
    await this.scope.assertSection(sectionId);
    return this.tx.run(async (db) => {
      const c = await this.computeSection(db, sectionId, termNo, schoolId);
      // The scheme lets a phone work the result out again with marks that it has not uploaded yet.
      const grading = { pass_mark: c.scheme.passMark, bands: c.scheme.bands.map((b) => ({ grade: b.grade, min_pct: b.min.toFixed(2), max_pct: b.max.toFixed(2), is_fail: b.is_fail })) };
      return { section_id: sectionId, term_no: termNo, publication: c.publication, complete: c.complete, students: c.students, grading };
    });
  }
}
