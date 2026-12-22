import { Injectable } from '@nestjs/common';
import { PrismaService } from '../auth/prisma.service';
import { forbidden, notFound, validation } from '../auth/errors';
import { TeacherScopeService } from '../auth/teacher-scope.service';
import type { AuthUser } from '../auth/auth.types';
import { GradingService } from '../grading/grading.service';
import { parseBands, ParsedBand } from '../grading/bands';
import {
  buildSnapshotPayload, calculateCumulative, calculateTerm, CumulativeCalc, rankStudents, SubjectInput, TermCalc, TermWeights, validateWeights,
} from './results.calc';
import { ClassResultQuery } from './results.dto';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface Ctx {
  term: { id: string; session_id: string; number: number; name: string };
  /** terms 1..3 of the session (only term 3 needs all of them) */
  termsByNumber: Map<number, { id: string; number: number }>;
  scale: { id: string; name: string; bands: { grade: string; min_percent: string; max_percent: string; remark: string | null; is_fail: boolean }[] };
  bands: ParsedBand[];
}

interface Enr { student: { id: string; admission_no: string; full_name: string }; roll_no: string | null; class_id: string; section_id: string; class: { name: string }; section: { name: string } }

@Injectable()
export class ResultsService {
  constructor(private readonly prisma: PrismaService, private readonly scope: TeacherScopeService, private readonly grading: GradingService) {}

  // ---------- context ----------
  private async context(termId: string): Promise<Ctx> {
    if (!UUID.test(termId)) throw validation('Validation failed', [{ field: 'term', message: 'term must be a UUID' }]);
    const term = await this.prisma.term.findUnique({ where: { id: termId } });
    if (!term) throw notFound('Term not found');
    const scale = await this.grading.activeScale(term.session_id);
    if (!scale) throw validation('No active grading scale for this session', [{ field: 'session', message: 'activate a grading scale first' }]);
    const terms = term.number === 3 ? await this.prisma.term.findMany({ where: { session_id: term.session_id } }) : [term];
    return {
      term, scale, bands: parseBands(scale.bands),
      termsByNumber: new Map(terms.map((t: { id: string; number: number }) => [t.number, t])),
    };
  }

  /** Subject inputs for every student for one term (config rows x marks). Missing mark row = not entered. */
  private async subjectInputs(sessionId: string, classId: string, termId: string, studentIds: string[]): Promise<Map<string, SubjectInput[]>> {
    const configs = await this.prisma.examSubjectConfig.findMany({
      where: { session_id: sessionId, class_id: classId, term_id: termId }, include: { subject: true }, orderBy: { subject: { name: 'asc' } },
    });
    const marks = configs.length && studentIds.length
      ? await this.prisma.mark.findMany({ where: { student_id: { in: studentIds }, exam_subject_config_id: { in: configs.map((c: any) => c.id) } } })
      : [];
    const byKey = new Map<string, any>(marks.map((m: any) => [`${m.student_id}|${m.exam_subject_config_id}`, m]));
    const out = new Map<string, SubjectInput[]>();
    for (const sid of studentIds) {
      out.set(sid, configs.map((c: any) => {
        const m = byKey.get(`${sid}|${c.id}`);
        return {
          subject_id: c.subject_id, subject_name: c.subject.name, max_marks: c.max_marks.toString(), pass_marks: c.pass_marks.toString(),
          obtained_marks: m && m.obtained_marks !== null && m.obtained_marks !== undefined ? m.obtained_marks.toString() : null,
          is_absent: m ? m.is_absent : false,
        } as SubjectInput;
      }));
    }
    return out;
  }

  /** Weights for the class, or null for the simple-sum default. Present-but-invalid weights are an error, never silently ignored. */
  private async weights(sessionId: string, classId: string): Promise<TermWeights | null> {
    const rows = await this.prisma.termWeight.findMany({ where: { session_id: sessionId, class_id: classId }, include: { term: true } });
    if (!rows.length) return null;
    const w: Partial<Record<1 | 2 | 3, unknown>> = {};
    for (const r of rows as any[]) w[r.term.number as 1 | 2 | 3] = r.weight.toString();
    const issues = validateWeights(w);
    if (issues.length) throw validation('Term weights for this class are invalid: ' + issues[0].message, [{ field: 'term_weights', message: issues[0].message }]);
    return w as TermWeights;
  }

  private async compute(ctx: Ctx, classId: string, studentIds: string[]) {
    const sessionId = ctx.term.session_id;
    const cur = await this.subjectInputs(sessionId, classId, ctx.term.id, studentIds);
    let t1: Map<string, SubjectInput[]> | null = null;
    let t2: Map<string, SubjectInput[]> | null = null;
    let weights: TermWeights | null = null;
    if (ctx.term.number === 3) {
      const id1 = ctx.termsByNumber.get(1)?.id;
      const id2 = ctx.termsByNumber.get(2)?.id;
      t1 = id1 ? await this.subjectInputs(sessionId, classId, id1, studentIds) : new Map();
      t2 = id2 ? await this.subjectInputs(sessionId, classId, id2, studentIds) : new Map();
      weights = await this.weights(sessionId, classId);
    }
    const out = new Map<string, { term: TermCalc; cumulative: CumulativeCalc | null }>();
    for (const sid of studentIds) {
      const term = calculateTerm(cur.get(sid) ?? [], ctx.bands);
      let cumulative: CumulativeCalc | null = null;
      if (ctx.term.number === 3) {
        const c1 = calculateTerm(t1!.get(sid) ?? [], ctx.bands);
        const c2 = calculateTerm(t2!.get(sid) ?? [], ctx.bands);
        cumulative = calculateCumulative([c1, c2, term], ctx.bands, weights);
      }
      out.set(sid, { term, cumulative });
    }
    return out;
  }

  private view(ctx: Ctx, enr: Enr, r: { term: TermCalc; cumulative: CumulativeCalc | null }, rank: number | null) {
    return {
      student: { id: enr.student.id, admission_no: enr.student.admission_no, full_name: enr.student.full_name, roll_no: enr.roll_no },
      term: { id: ctx.term.id, number: ctx.term.number, name: ctx.term.name },
      class_name: enr.class.name,
      section_name: enr.section.name,
      subjects: r.term.subjects.map((s) => ({ ...s, subject: { id: s.subject_id, name: s.subject_name } })),
      total_obtained: r.term.total_obtained,
      total_max: r.term.total_max,
      percentage: r.term.percentage,
      grade: r.term.grade,
      remark: r.term.remark,
      is_pass: r.term.is_pass,
      rank,
      cumulative: r.cumulative ?? undefined,
      is_complete: r.term.is_complete,
      missing_subjects: r.term.missing_subjects,
    };
  }

  /** Rank score: term percentage for Terms 1-2, cumulative percentage for Term 3. null = not rankable. */
  private rankScore(ctx: Ctx, r: { term: TermCalc; cumulative: CumulativeCalc | null }): string | null {
    if (!r.term.is_complete) return null;
    return ctx.term.number === 3 ? (r.cumulative?.cumulative_percentage ?? null) : r.term.percentage;
  }

  // ---------- endpoints ----------
  async studentResult(studentId: string, termId: string, user: AuthUser) {
    if (!UUID.test(studentId)) throw validation('Validation failed', [{ field: 'id', message: 'id must be a UUID' }]);
    const ctx = await this.context(termId);
    const enr = await this.prisma.enrollment.findFirst({
      where: { student_id: studentId, session_id: ctx.term.session_id },
      include: { student: true, class: true, section: true },
    });
    if (!enr) throw notFound('Student is not enrolled in the session of this term');
    await this.scope.assertAccess(user, { sessionId: ctx.term.session_id, classId: enr.class_id, sectionId: enr.section_id });
    const res = (await this.compute(ctx, enr.class_id, [studentId])).get(studentId)!;
    return this.view(ctx, enr as Enr, res, null);
  }

  async classResult(q: ClassResultQuery, user: AuthUser) {
    const ctx = await this.context(q.term);
    let sectionFilter: any = q.section ? { section_id: q.section } : {};
    if (user.role === 'teacher') {
      if (q.section) await this.scope.assertAccess(user, { sessionId: ctx.term.session_id, classId: q.class, sectionId: q.section });
      else {
        const allowed = ((await this.scope.allowedSections(user, ctx.term.session_id)) ?? []).filter((a) => a.class_id === q.class);
        if (!allowed.length) throw forbidden('You are not assigned to this class');
        sectionFilter = { section_id: { in: [...new Set(allowed.map((a) => a.section_id))] } };
      }
    } else if (user.role !== 'admin') throw forbidden();

    const enrolments = (await this.prisma.enrollment.findMany({
      where: { session_id: ctx.term.session_id, class_id: q.class, ...sectionFilter, student: { is_active: true } },
      include: { student: true, class: true, section: true },
    })) as Enr[];
    const ids = enrolments.map((e) => e.student.id);
    const computed = await this.compute(ctx, q.class, ids);
    const ranks = rankStudents(enrolments.map((e) => ({ id: e.student.id, score: this.rankScore(ctx, computed.get(e.student.id)!) })));
    const rows = enrolments
      .map((e) => this.view(ctx, e, computed.get(e.student.id)!, ranks.get(e.student.id) ?? null))
      .sort((a, b) => (a.rank ?? Infinity) - (b.rank ?? Infinity) || a.student.full_name.localeCompare(b.student.full_name) || a.student.admission_no.localeCompare(b.student.admission_no));
    const subjects = new Map<string, { id: string; name?: string }>();
    rows.forEach((r) => r.subjects.forEach((s) => subjects.set(s.subject_id, { id: s.subject_id, name: s.subject_name })));
    return { term: { id: ctx.term.id, number: ctx.term.number, name: ctx.term.name }, subjects: [...subjects.values()], rows };
  }

  /**
   * For the send task: validated, complete snapshot payload for one student/term (caller writes result_snapshots).
   * No scope check here: the caller (send task) is responsible for authorising the audience.
   */
  async buildSnapshotForStudent(studentId: string, termId: string, now: Date = new Date()) {
    const ctx = await this.context(termId);
    const enr = await this.prisma.enrollment.findFirst({ where: { student_id: studentId, session_id: ctx.term.session_id }, include: { student: true, class: true, section: true } });
    if (!enr) throw notFound('Student is not enrolled in the session of this term');
    const res = (await this.compute(ctx, enr.class_id, [studentId])).get(studentId)!;
    return buildSnapshotPayload({
      student: { id: enr.student.id, admission_no: enr.student.admission_no, full_name: enr.student.full_name, roll_no: enr.roll_no },
      session_id: ctx.term.session_id, term: { id: ctx.term.id, number: ctx.term.number, name: ctx.term.name },
      class_name: enr.class.name, section_name: enr.section.name, result: res.term, cumulative: res.cumulative, grading_scale: ctx.scale, generated_at: now.toISOString(),
    });
  }
}
