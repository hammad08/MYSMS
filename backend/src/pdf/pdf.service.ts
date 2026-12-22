import { Injectable } from '@nestjs/common';
import { ApiError } from '../common/errors/api-error';
import type { TermNo } from '../exams/errors';
import { ResultsService } from '../results/results.service';
import type { Tx } from '../tenancy/prisma-client';
import { measuringFonts } from './canvas';
import type { PdfLang } from './labels';
import { ClassSheetInput, layoutClassSheet } from './layouts/class-sheet';
import { DiaryInput, layoutDiary } from './layouts/diary';
import { layoutNotice, NoticeInput } from './layouts/notice';
import { gradeOf, layoutReportCard, ReportCardInput } from './layouts/report-card';

/**
 * Builds the printed pages. Loading (inside a transaction) and rendering (outside it, because drawing takes CPU time) are separate:
 *   const data = await tx.run((db) => pdf.loadReportCard(db, studentId, term, { schoolId, lang }));
 *   const file = await pdf.reportCard(data);
 */
@Injectable()
export class PdfService {
  constructor(private readonly results: ResultsService) {}

  /** School name and the language to print in: the one asked for, else the school's default. */
  async school(db: Tx, schoolId: string, lang?: PdfLang): Promise<{ school: string; lang: PdfLang }> {
    const s = await db.school.findFirst({ where: { id: schoolId, deletedAt: null }, include: { settings: { select: { defaultLanguage: true } } } });
    if (!s) throw ApiError.notFound('School not found');
    return { school: s.name, lang: lang ?? (s.settings?.defaultLanguage === 'ur' ? 'ur' : 'en') };
  }

  /** One child's result and nobody else's. 422 `incomplete_results` while a mark is missing. Works under TenantTx and SystemTx. */
  async loadReportCard(db: Tx, studentId: string, term: TermNo, opts: { schoolId: string; lang?: PdfLang; academicYearId?: string }): Promise<ReportCardInput> {
    const result = await this.results.getFinalResult(db, studentId, term, opts);
    const student = await db.student.findFirst({ where: { id: studentId, schoolId: opts.schoolId, deletedAt: null }, select: { fatherName: true } });
    if (!student) throw ApiError.notFound('Student not found');
    return { ...(await this.school(db, opts.schoolId, opts.lang)), fatherName: student.fatherName, result };
  }

  async loadClassSheet(db: Tx, sectionId: string, term: TermNo, opts: { schoolId: string; lang?: PdfLang }): Promise<ClassSheetInput> {
    const c = await this.results.computeSection(db, sectionId, term, opts.schoolId);
    const bands = c.scheme.bands.map((b) => ({ grade: b.grade, min_pct: b.min.toFixed(2), max_pct: b.max.toFixed(2), is_fail: b.is_fail }));
    return {
      ...(await this.school(db, opts.schoolId, opts.lang)), className: c.sec.className, sectionName: c.sec.sectionName, session: c.sec.yearName, term, students: c.students,
      cumulativeGrades: new Map(c.students.filter((s) => s.cumulative_percentage && s.cumulative_outcome).map((s) => [s.student.id, gradeOf(s.cumulative_percentage!, s.cumulative_outcome!, bands)])),
    };
  }

  async reportCard(d: ReportCardInput): Promise<Buffer> { return layoutReportCard(await measuringFonts(), d).save(`${d.result.student.name}, term ${d.result.term_no}`); }
  async classSheet(d: ClassSheetInput): Promise<Buffer> { return layoutClassSheet(await measuringFonts(), d).save(`${d.className}-${d.sectionName}, term ${d.term}`); }
  async diary(d: DiaryInput): Promise<Buffer> { return layoutDiary(await measuringFonts(), d).save(`${d.className}-${d.sectionName}, ${d.date}`); }
  async notice(d: NoticeInput): Promise<Buffer> { return layoutNotice(await measuringFonts(), d).save(d.title); }
}
