import { Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { ApiError } from '../common/errors/api-error';
import type { Tx } from '../tenancy/prisma-client';
import { RequestContext } from '../tenancy/request-context';
import { TeacherScopeService } from '../tenancy/teacher-scope.service';
import { TenantTx } from '../tenancy/tenant-tx';
import { D } from './decimal';
import { locked, TERMS, TermNo } from './errors';
import { MaxMarksUpdateDto } from './exams.dto';
import { PublicationService } from './publication.service';
import { loadMarks, loadMax, loadSection, missingCells } from './section-data';

export interface MaxMarkView { class_subject_id: string; subject_name: string; term_no: TermNo; max_marks: string }

/** Exam setup: max marks per subject and term, and the entry progress and publication state of a section. */
@Injectable()
export class ExamsService {
  constructor(
    private readonly tx: TenantTx, private readonly ctx: RequestContext, private readonly audit: AuditService,
    private readonly scope: TeacherScopeService, private readonly publications: PublicationService,
  ) {}

  private get schoolId() { return this.ctx.auth!.schoolId!; }

  // ---------------------------------------------------------------- GET /exams/terms
  async termStatus(sectionId: string) {
    await this.scope.assertSection(sectionId);
    return this.tx.run(async (db) => {
      const sec = await loadSection(db, sectionId);
      const ids = sec.students.map((s) => s.enrollmentId);
      const csIds = sec.subjects.map((s) => s.classSubjectId);
      const terms = [];
      for (const termNo of TERMS) {
        const max = await loadMax(db, csIds, termNo);
        const marks = await loadMarks(db, ids, termNo);
        const m = missingCells(sec, marks, max);
        const complete = !m.empty && m.missing.length === 0 && m.noMax.length === 0;
        terms.push({ term_no: termNo, entered_cells: m.entered, total_cells: m.total, complete, publication: await this.publications.statusOf(db, sectionId, termNo, complete) });
      }
      return { section_id: sectionId, terms };
    });
  }

  // ---------------------------------------------------------------- GET /exams/max-marks
  async getMaxMarks(classId: string, term?: TermNo) {
    return this.tx.run(async (db) => {
      await this.assertClassReadable(db, classId);
      return { data: await this.listMax(db, [classId], term) };
    });
  }

  /** Admin: any class. Teacher: only a class that has one of their sections. */
  private async assertClassReadable(db: Tx, classId: string) {
    if (!(await db.class.findFirst({ where: { id: classId, deletedAt: null }, select: { id: true } }))) throw ApiError.notFound('Class not found');
    const ids = await this.scope.sectionIds();
    if (ids === null) return;
    if (!(await db.section.findFirst({ where: { classId, id: { in: ids }, deletedAt: null }, select: { id: true } }))) throw ApiError.forbidden('You are not assigned to this class');
  }

  private async listMax(db: Tx, classIds: string[], term?: TermNo): Promise<MaxMarkView[]> {
    const subjects = await db.classSubject.findMany({ where: { classId: { in: classIds }, deletedAt: null, subject: { deletedAt: null } }, include: { subject: { select: { name: true } } }, orderBy: [{ classId: 'asc' }, { displayOrder: 'asc' }, { createdAt: 'asc' }] });
    const rows = await db.subjectTermMax.findMany({ where: { classSubjectId: { in: subjects.map((s) => s.id) }, deletedAt: null, ...(term ? { termNo: term } : {}) } });
    const byCs = new Map(subjects.map((s) => [s.id, s]));
    const order = new Map(subjects.map((s, i) => [s.id, i]));
    return rows.sort((a, b) => (order.get(a.classSubjectId)! - order.get(b.classSubjectId)!) || a.termNo - b.termNo)
      .map((r) => ({ class_subject_id: r.classSubjectId, subject_name: byCs.get(r.classSubjectId)!.subject.name, term_no: r.termNo as TermNo, max_marks: new D(String(r.maxMarks)).toFixed(2) }));
  }

  // ---------------------------------------------------------------- PUT /exams/max-marks (admin)
  putMaxMarks(dto: MaxMarksUpdateDto) {
    return this.tx.run(async (db) => {
      const seen = new Set<string>();
      const subjects = new Map((await db.classSubject.findMany({ where: { id: { in: dto.items.map((i) => i.class_subject_id) }, deletedAt: null } })).map((c) => [c.id, c]));
      const errs: { field: string; code: string; message: string }[] = [];
      dto.items.forEach((it, i) => {
        const k = `${it.class_subject_id}:${it.term_no}`;
        if (seen.has(k)) errs.push({ field: `items[${i}]`, code: 'duplicate', message: 'the same subject and term appears twice' });
        seen.add(k);
        if (!subjects.has(it.class_subject_id)) errs.push({ field: `items[${i}].class_subject_id`, code: 'not_found', message: 'subject is not part of any class' });
        if (new D(it.max_marks).lte(0)) errs.push({ field: `items[${i}].max_marks`, code: 'invalid', message: 'max_marks must be greater than 0' });
      });
      if (errs.length) throw ApiError.validation(errs);

      const changes: { class_subject_id: string; term_no: number; before: string | null; after: string }[] = [];
      for (const [i, it] of dto.items.entries()) {
        const at = (code: string, message: string) => [{ field: `items[${i}].max_marks`, code, message }]; // tells the app which subject and term
        const cs = subjects.get(it.class_subject_id)!;
        const next = new D(it.max_marks);
        const cur = await db.subjectTermMax.findFirst({ where: { classSubjectId: it.class_subject_id, termNo: it.term_no, deletedAt: null } });
        if (cur && new D(String(cur.maxMarks)).eq(next)) continue; // idempotent
        const saw = it.base === undefined ? undefined : it.base === null ? null : new D(it.base).toFixed(2);
        if (saw !== undefined && saw !== (cur ? new D(String(cur.maxMarks)).toFixed(2) : null)) throw ApiError.conflict('Somebody else changed the same maximum', at('changed', 'Changed meanwhile'));
        const lockedBy = await db.$queryRaw<{ n: number }[]>`
          SELECT count(*)::int AS n FROM result_publications p JOIN sections s ON s.school_id = p.school_id AND s.id = p.section_id
           WHERE s.class_id = ${cs.classId}::uuid AND p.term_no = ${it.term_no}::smallint AND p.status = 'published'`;
        if (lockedBy[0].n > 0) throw locked(`Term ${it.term_no} is published for this class. Unpublish it before changing max marks.`, at('locked', 'this term is published'));
        if (cur && next.lt(new D(String(cur.maxMarks)))) {
          const over = await db.mark.count({ where: { classSubjectId: it.class_subject_id, termNo: it.term_no, deletedAt: null, obtained: { gt: next.toFixed(2) } } });
          if (over > 0) throw ApiError.conflict(`${over} entered mark${over === 1 ? ' is' : 's are'} above ${next.toFixed(2)}. Correct them before lowering the maximum.`, at('above_max', 'a student has more marks than this'));
        }
        if (cur) await db.subjectTermMax.update({ where: { id: cur.id }, data: { maxMarks: next.toFixed(2), updatedBy: this.ctx.auth!.userId } });
        else await db.subjectTermMax.create({ data: { schoolId: this.schoolId, classSubjectId: it.class_subject_id, termNo: it.term_no, maxMarks: next.toFixed(2), updatedBy: this.ctx.auth!.userId } });
        changes.push({ class_subject_id: it.class_subject_id, term_no: it.term_no, before: cur ? new D(String(cur.maxMarks)).toFixed(2) : null, after: next.toFixed(2) });
      }
      if (changes.length) await this.audit.log('exams.max_marks_update', 'subject_term_max', null, { count: changes.length, changes });
      const classIds = [...new Set([...subjects.values()].map((c) => c.classId))];
      return { data: await this.listMax(db, classIds) };
    });
  }
}
