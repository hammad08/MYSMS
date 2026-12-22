import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { PDFDocument } from 'pdf-lib';
import { PrismaService } from '../auth/prisma.service';
import { ApiError, notFound } from '../auth/errors';
import type { AuthUser } from '../auth/auth.types';
import { AuditService } from '../audit/audit.service';
import { GradingService } from '../grading/grading.service';
import { ResultsService } from '../results/results.service';
import { buildSnapshotPayload, CumulativeCalc, TermCalc } from '../results/results.calc';
import { hashPayload, PDF_CACHE, PdfCache } from './reports-pdf.cache';
import { PdfFonts } from './reports-pdf.fonts';
import { layoutStudentCard } from './reports-pdf.student';
import { layoutClassSheet } from './reports-pdf.class';
import { renderModel } from './reports-pdf.render';
import type { DocModel } from './reports-pdf.model';

/** Bump when layout changes, so cached PDFs from an older layout are never served. */
export const LAYOUT_VERSION = 1;
export interface PdfResult { pdf: Buffer; filename: string; cached: boolean }

const slug = (s: string) => s.replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'x';

@Injectable()
export class ReportsPdfService {
  constructor(
    private readonly prisma: PrismaService, private readonly results: ResultsService, private readonly grading: GradingService,
    private readonly audit: AuditService, @Inject(PDF_CACHE) private readonly cache: PdfCache,
  ) {}

  private schoolName() { return process.env.SCHOOL_NAME?.trim() || 'Your School Name'; }

  private async termWithSession(termId: string) {
    const term = await this.prisma.term.findUnique({ where: { id: termId }, include: { session: true } });
    if (!term) throw notFound('Term not found');
    const scale = await this.grading.activeScale(term.session_id);
    return { term, scale, sessionName: term.session?.name ?? '' };
  }

  private async render(build: (fonts: PdfFonts) => DocModel): Promise<Buffer> {
    const doc = await PDFDocument.create();
    const fonts = await PdfFonts.load(doc);
    return renderModel(doc, fonts, build(fonts));
  }

  private async cached(key: string, make: () => Promise<Buffer>): Promise<{ pdf: Buffer; cached: boolean }> {
    const hit = this.cache.get(key);
    if (hit) return { pdf: hit, cached: true };
    const pdf = await make();
    this.cache.set(key, pdf);
    return { pdf, cached: false };
  }

  // ---------- student report card ----------
  async studentPdf(user: AuthUser, studentId: string, termId: string, meta: { ip?: string } = {}): Promise<PdfResult> {
    const v = await this.results.studentResult(studentId, termId, user); // validates ids, 404, teacher scope (403)
    const problems: { field: string; message: string }[] = [
      ...v.missing_subjects.map((s) => ({ field: `subject:${s.subject_id}`, message: `Marks missing for ${s.subject_name ?? s.subject_id}` })),
    ];
    if (!v.is_complete && !v.missing_subjects.length) problems.push({ field: 'subjects', message: 'No exam subjects are configured for this class and term' });
    if (v.term.number === 3 && v.cumulative) for (const t of v.cumulative.incomplete_terms) if (t !== 3) problems.push({ field: `term_${t}`, message: `Term ${t} result is incomplete, so the cumulative result cannot be calculated` });
    if (v.is_complete && v.term.number === 3 && !v.cumulative?.is_complete && !problems.length) problems.push({ field: 'cumulative', message: 'Cumulative result is incomplete' });
    if (problems.length) {
      throw new ApiError(HttpStatus.CONFLICT, 'CONFLICT', `Result is incomplete; report card not generated. ${problems.map((p) => p.message).join('; ')}`, problems);
    }

    const { term, scale, sessionName } = await this.termWithSession(termId);
    if (!scale) throw new ApiError(HttpStatus.UNPROCESSABLE_ENTITY, 'VALIDATION_ERROR', 'No active grading scale for this session');
    const school = this.schoolName();
    // Same payload the send task will snapshot, with a fixed timestamp so equal data gives an equal key.
    const snap = buildSnapshotPayload({
      student: v.student, session_id: term.session_id, term: v.term, class_name: v.class_name, section_name: v.section_name,
      result: v as unknown as TermCalc, cumulative: (v.cumulative ?? null) as CumulativeCalc | null, grading_scale: scale, generated_at: '',
    });
    const key = hashPayload({ layout: LAYOUT_VERSION, kind: 'student', school, sessionName, payload: snap.payload });
    const { pdf, cached } = await this.cached(key, () => this.render((fonts) => layoutStudentCard(fonts, v, { schoolName: school, sessionName })));
    await this.audit.record({ actor: user, action: 'results.pdf.student', entityType: 'student', entityId: studentId, after: { term_id: termId, cached }, ip: meta.ip });
    return { pdf, cached, filename: `result-${slug(v.student.admission_no)}-term${v.term.number}.pdf` };
  }

  // ---------- class sheet ----------
  async classPdf(user: AuthUser, q: { class: string; section?: string; term: string }, meta: { ip?: string } = {}): Promise<PdfResult> {
    const r = await this.results.classResult(q, user); // validates, teacher scope (403)
    const { scale, sessionName } = await this.termWithSession(q.term);
    if (!scale) throw new ApiError(HttpStatus.UNPROCESSABLE_ENTITY, 'VALIDATION_ERROR', 'No active grading scale for this session');
    const school = this.schoolName();
    const key = hashPayload({ layout: LAYOUT_VERSION, kind: 'class', school, sessionName, scale: { id: scale.id, name: scale.name, bands: scale.bands }, result: r });
    const { pdf, cached } = await this.cached(key, () => this.render((fonts) => layoutClassSheet(fonts, r, { schoolName: school, sessionName })));
    await this.audit.record({ actor: user, action: 'results.pdf.class', entityType: 'class', entityId: q.class, after: { term_id: q.term, section_id: q.section ?? null, students: r.rows.length, cached }, ip: meta.ip });
    return { pdf, cached, filename: `class-result-term${r.term.number}.pdf` };
  }
}

