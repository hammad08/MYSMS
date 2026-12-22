import { HttpStatus, Injectable } from '@nestjs/common';
import { PrismaService } from '../auth/prisma.service';
import { AuditService } from '../audit/audit.service';
import { ApiError, conflict, forbidden, notFound, validation } from '../auth/errors';
import type { AuthUser } from '../auth/auth.types';
import { D, Dec, fmt, MAX_COLUMN, parseDecimal2 } from './decimal';
import { ConfigQuery, ConfigUpdateDto, MarksBulkDto, MarksQuery } from './exams.dto';

type Field = { field: string; message: string; code?: string };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Injectable()
export class ExamsService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  // ---------- helpers ----------
  private async loadTerm(termId: string, sessionId?: string) {
    const term = await this.prisma.term.findUnique({ where: { id: termId } });
    if (!term || (sessionId && term.session_id !== sessionId)) throw notFound('Term not found for this session');
    if (![1, 2, 3].includes(term.number)) throw validation('Term number must be 1, 2 or 3');
    return term;
  }

  /**
   * Teacher write/read scope. Admin unrestricted. If the teacher has any subject-level assignment for
   * this class+section in the session, only those subjects count; otherwise a section-level assignment applies.
   */
  private async assertTeacherScope(user: AuthUser, t: { sessionId: string; classId: string; sectionId: string; subjectId: string }) {
    if (user.role === 'admin') return;
    if (user.role !== 'teacher') throw forbidden();
    const rows = await this.prisma.teacherAssignment.findMany({
      where: { teacher: { user_id: user.id }, session_id: t.sessionId, class_id: t.classId, section_id: t.sectionId },
      select: { subject_id: true },
    });
    const subjectLevel = rows.filter((r: { subject_id: string | null }) => r.subject_id);
    const ok = subjectLevel.length > 0 ? subjectLevel.some((r: { subject_id: string | null }) => r.subject_id === t.subjectId) : rows.length > 0;
    if (!ok) throw forbidden('You are not assigned to this class/section/subject');
  }

  private pct33(max: Dec): Dec { return max.mul('0.33').toDecimalPlaces(2, D.ROUND_HALF_UP); }

  // ---------- config ----------
  async getConfig(q: ConfigQuery) {
    const term = await this.loadTerm(q.term, q.session);
    const rows = await this.prisma.examSubjectConfig.findMany({
      where: { session_id: q.session, class_id: q.class, term_id: term.id },
      orderBy: { subject: { name: 'asc' } },
    });
    return this.configView(q, term, rows);
  }

  private configView(q: ConfigQuery, term: { id: string; number: number; name: string }, rows: any[]) {
    return {
      session_id: q.session,
      class_id: q.class,
      term: { id: term.id, number: term.number, name: term.name },
      subjects: rows.map((r) => ({ subject_id: r.subject_id, max_marks: fmt(r.max_marks), pass_marks: fmt(r.pass_marks) })),
    };
  }

  async putConfig(q: ConfigQuery, b: ConfigUpdateDto) {
    const confirm = b.confirm === true || b.confirm_marks_exist === true;
    const term = await this.loadTerm(q.term, q.session);
    const errors: Field[] = [];
    const parsed: { subject_id: string; max: Dec; pass: Dec }[] = [];
    const seen = new Set<string>();

    b.subjects.forEach((s, i) => {
      const p = `subjects[${i}]`;
      if (seen.has(s.subject_id)) errors.push({ field: `${p}.subject_id`, message: 'duplicate subject' });
      seen.add(s.subject_id);
      const max = parseDecimal2(s.max_marks);
      if (!max.ok) return void errors.push({ field: `${p}.max_marks`, message: max.message });
      if (max.value.lte(0)) return void errors.push({ field: `${p}.max_marks`, message: 'must be greater than 0' });
      if (max.value.gt(MAX_COLUMN)) return void errors.push({ field: `${p}.max_marks`, message: 'must not exceed 9999.99' });
      let pass: Dec;
      if (s.pass_marks === undefined || s.pass_marks === null || s.pass_marks === '') pass = this.pct33(max.value);
      else {
        const pp = parseDecimal2(s.pass_marks);
        if (!pp.ok) return void errors.push({ field: `${p}.pass_marks`, message: pp.message });
        if (pp.value.gt(max.value)) return void errors.push({ field: `${p}.pass_marks`, message: 'must be between 0 and max_marks' });
        pass = pp.value;
      }
      parsed.push({ subject_id: s.subject_id, max: max.value, pass });
    });

    const taught = await this.prisma.classSubject.findMany({
      where: { session_id: q.session, class_id: q.class, subject_id: { in: b.subjects.map((s) => s.subject_id) } },
      select: { subject_id: true },
    });
    const taughtIds = new Set(taught.map((t: { subject_id: string }) => t.subject_id));
    b.subjects.forEach((s, i) => {
      if (!taughtIds.has(s.subject_id)) errors.push({ field: `subjects[${i}].subject_id`, message: 'subject is not assigned to this class in this session' });
    });
    if (errors.length) throw validation('Validation failed', errors);

    const existing = await this.prisma.examSubjectConfig.findMany({
      where: { session_id: q.session, class_id: q.class, term_id: term.id, subject_id: { in: parsed.map((p) => p.subject_id) } },
    });
    const byId = new Map<string, any>(existing.map((e: any) => [e.subject_id, e]));

    const tooLow: Field[] = [];
    const needConfirm: string[] = [];
    for (const p of parsed) {
      const cur = byId.get(p.subject_id);
      if (!cur) continue;
      const curMax = new D(cur.max_marks.toString());
      if (curMax.eq(p.max)) continue;
      const marks = await this.prisma.mark.findMany({
        where: { exam_subject_config_id: cur.id },
        select: { student_id: true, obtained_marks: true, student: { select: { admission_no: true, full_name: true } } },
      });
      if (marks.length === 0) continue;
      needConfirm.push(p.subject_id);
      if (p.max.lt(curMax)) {
        for (const m of marks) {
          if (m.obtained_marks != null && new D(m.obtained_marks.toString()).gt(p.max)) {
            tooLow.push({
              field: `affected_students[${m.student_id}]`,
              code: 'MARK_EXCEEDS_NEW_MAX',
              message: `subject ${p.subject_id}: ${m.student?.full_name ?? ''} (${m.student?.admission_no ?? m.student_id}) has ${fmt(m.obtained_marks)}, above new max ${fmt(p.max)}`,
            });
          }
        }
      }
    }
    if (tooLow.length) {
      throw new ApiError(HttpStatus.CONFLICT, 'CONFLICT', `Cannot lower max_marks below existing marks; ${tooLow.length} student(s) affected`, tooLow);
    }
    if (needConfirm.length && !confirm) {
      throw conflict('Marks already exist for this configuration; resend with confirm=true to change max_marks');
    }

    await this.prisma.$transaction(async (tx: any) => {
      for (const p of parsed) {
        await tx.examSubjectConfig.upsert({
          where: { session_id_class_id_subject_id_term_id: { session_id: q.session, class_id: q.class, subject_id: p.subject_id, term_id: term.id } },
          create: { session_id: q.session, class_id: q.class, subject_id: p.subject_id, term_id: term.id, max_marks: p.max.toFixed(2), pass_marks: p.pass.toFixed(2) },
          update: { max_marks: p.max.toFixed(2), pass_marks: p.pass.toFixed(2) },
        });
      }
    });
    return this.getConfig(q);
  }

  // ---------- marks grid ----------
  async getMarks(q: MarksQuery, user: AuthUser) {
    const term = await this.loadTerm(q.term);
    await this.assertTeacherScope(user, { sessionId: term.session_id, classId: q.class, sectionId: q.section, subjectId: q.subject });
    const config = await this.prisma.examSubjectConfig.findUnique({
      where: { session_id_class_id_subject_id_term_id: { session_id: term.session_id, class_id: q.class, subject_id: q.subject, term_id: term.id } },
    });
    if (!config) throw notFound('Exam configuration (max marks) is not set for this subject and term');
    const enrollments = await this.prisma.enrollment.findMany({
      where: { session_id: term.session_id, class_id: q.class, section_id: q.section, student: { is_active: true } },
      include: { student: { select: { id: true, admission_no: true, full_name: true, photo_url: true } } },
    });
    const marks = await this.prisma.mark.findMany({ where: { exam_subject_config_id: config.id } });
    const byStudent = new Map<string, any>(marks.map((m: any) => [m.student_id, m]));
    const rows = enrollments
      .map((e: any) => {
        const m = byStudent.get(e.student_id);
        return {
          student: { id: e.student.id, admission_no: e.student.admission_no, full_name: e.student.full_name, ...(e.roll_no ? { roll_no: e.roll_no } : {}), ...(e.student.photo_url ? { photo_url: e.student.photo_url } : {}) },
          obtained_marks: m?.obtained_marks != null ? fmt(m.obtained_marks) : null,
          is_absent: m?.is_absent ?? false,
          updated_at: m ? m.updated_at.toISOString() : null,
        };
      })
      .sort((a: any, b: any) => (a.student.roll_no ?? '').localeCompare(b.student.roll_no ?? '', undefined, { numeric: true }) || a.student.full_name.localeCompare(b.student.full_name));
    return { subject_id: q.subject, term_id: term.id, max_marks: fmt(config.max_marks), pass_marks: fmt(config.pass_marks), rows };
  }

  // ---------- bulk upsert ----------
  async bulkUpsert(b: MarksBulkDto, user: AuthUser, ctx: { ip?: string; deviceId?: string } = {}) {
    const term = await this.loadTerm(b.term_id);
    const sessionId = term.session_id;
    await this.assertTeacherScope(user, { sessionId, classId: b.class_id, sectionId: b.section_id, subjectId: b.subject_id });
    const config = await this.prisma.examSubjectConfig.findUnique({
      where: { session_id_class_id_subject_id_term_id: { session_id: sessionId, class_id: b.class_id, subject_id: b.subject_id, term_id: term.id } },
    });
    if (!config) throw notFound('Exam configuration (max marks) is not set for this subject and term');
    const max = new D(config.max_marks.toString());

    const ids = b.marks.map((m) => m.student_id).filter((x) => typeof x === 'string' && UUID.test(x));
    const enrolled = await this.prisma.enrollment.findMany({
      where: { session_id: sessionId, class_id: b.class_id, section_id: b.section_id, student_id: { in: ids }, student: { is_active: true } },
      select: { student_id: true },
    });
    const enrolledSet = new Set(enrolled.map((e: { student_id: string }) => e.student_id));

    const errors: Field[] = [];
    const seen = new Set<string>();
    type Row = { i: number; student_id: string; obtained: Dec | null; absent: boolean; token: string | null };
    const rows: Row[] = [];
    b.marks.forEach((m, i) => {
      const p = `marks[${i}]`;
      const tag = `student ${m.student_id}: `;
      const err = (f: string, message: string) => errors.push({ field: `${p}.${f}`, message: tag + message });
      let bad = false;
      if (typeof m.student_id !== 'string' || !UUID.test(m.student_id)) { err('student_id', 'must be a UUID'); return; }
      if (seen.has(m.student_id)) { err('student_id', 'duplicate student in request'); return; }
      seen.add(m.student_id);
      if (!enrolledSet.has(m.student_id)) { err('student_id', 'not an active student enrolled in this section for this session'); bad = true; }
      const absent = m.is_absent === true;
      const hasMark = m.obtained_marks !== undefined && m.obtained_marks !== null && m.obtained_marks !== '';
      let obtained: Dec | null = null;
      if (absent && hasMark) { err('obtained_marks', 'must be null when is_absent is true'); bad = true; }
      else if (hasMark) {
        const r = parseDecimal2(m.obtained_marks);
        if (!r.ok) { err('obtained_marks', r.message); bad = true; }
        else if (r.value.gt(max)) { err('obtained_marks', `must not exceed max_marks (${fmt(max)})`); bad = true; }
        else obtained = r.value;
      }
      const tokenRaw = m.updated_at ?? m.update_at ?? null;
      let token: string | null = null;
      if (tokenRaw != null) {
        const t = new Date(tokenRaw);
        if (Number.isNaN(t.getTime())) { err('updated_at', 'must be an ISO date-time'); bad = true; } else token = t.toISOString();
      }
      if (!bad) rows.push({ i, student_id: m.student_id, obtained, absent, token });
    });
    if (errors.length) throw validation('Validation failed; no marks were saved', errors);

    const result = await this.prisma.$transaction(async (tx: any) => {
      const existing = await tx.mark.findMany({ where: { exam_subject_config_id: config.id, student_id: { in: rows.map((r) => r.student_id) } } });
      const cur = new Map<string, any>(existing.map((e: any) => [e.student_id, e]));
      const stale: Field[] = [];
      for (const r of rows) {
        const e = cur.get(r.student_id);
        if (e && r.token !== null && e.updated_at.toISOString() !== r.token) {
          stale.push({ field: `marks[${r.i}].updated_at`, code: 'STALE', message: `student ${r.student_id}: changed by someone else at ${e.updated_at.toISOString()}; reload` });
        } else if (!e && r.token !== null) {
          stale.push({ field: `marks[${r.i}].updated_at`, code: 'STALE', message: `student ${r.student_id}: no existing mark for the supplied updated_at; reload` });
        }
      }
      if (stale.length) throw new ApiError(HttpStatus.CONFLICT, 'CONFLICT', `${stale.length} row(s) were modified since you loaded them; no marks were saved`, stale);

      const changed: { student_id: string; old: { obtained_marks: string | null; is_absent: boolean } | null; new: { obtained_marks: string | null; is_absent: boolean } }[] = [];
      const updated: { student_id: string; updated_at: string }[] = [];
      let unchanged = 0;
      for (const r of rows) {
        const e = cur.get(r.student_id);
        const next = { obtained_marks: r.obtained ? r.obtained.toFixed(2) : null, is_absent: r.absent };
        const old = e ? { obtained_marks: e.obtained_marks != null ? fmt(e.obtained_marks) : null, is_absent: !!e.is_absent } : null;
        if (old && old.obtained_marks === next.obtained_marks && old.is_absent === next.is_absent) { unchanged++; continue; }
        const data = { obtained_marks: next.obtained_marks, is_absent: next.is_absent, entered_by: user.id };
        let saved: any;
        if (e) {
          // compare-and-set guards against a concurrent writer between our read and write
          const res = await tx.mark.updateMany({ where: { id: e.id, updated_at: e.updated_at }, data });
          if (res.count !== 1) throw new ApiError(HttpStatus.CONFLICT, 'CONFLICT', 'A mark was modified concurrently; no marks were saved', [{ field: `marks[${r.i}].updated_at`, code: 'STALE', message: `student ${r.student_id}: modified concurrently` }]);
          saved = await tx.mark.findUnique({ where: { id: e.id } });
        } else {
          saved = await tx.mark.create({ data: { student_id: r.student_id, exam_subject_config_id: config.id, ...data } });
        }
        changed.push({ student_id: r.student_id, old, new: next });
        updated.push({ student_id: r.student_id, updated_at: (saved?.updated_at ?? new Date()).toISOString() });
      }
      return { changed, updated, unchanged };
    });

    await this.audit.record({
      actor: user.id,
      action: 'marks.bulk_upsert',
      entityType: 'marks',
      entityId: config.id,
      after: {
        session_id: sessionId, class_id: b.class_id, section_id: b.section_id, subject_id: b.subject_id, term_id: term.id,
        counts: { submitted: b.marks.length, saved: result.changed.length, unchanged: result.unchanged },
        student_ids: result.changed.map((c: { student_id: string }) => c.student_id),
        changes: result.changed,
      },
      ip: ctx.ip,
      deviceId: ctx.deviceId,
    });
    return { saved: result.changed.length, unchanged: result.unchanged, errors: [] as { student_id: string; message: string }[], rows: result.updated };
  }
}
