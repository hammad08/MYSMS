import { Injectable } from '@nestjs/common';
import { PrismaService } from '../auth/prisma.service';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { conflict, notFound, validation } from '../auth/errors';
import { CardData, loadLocalPhoto, renderSheetPdf, renderSingleCardPdf } from './card-pdf';
import { hashQrText, newQrText } from './qr';

export const SHEET_MAX_STUDENTS = 200;
const REASON_MSG = 'reason is required when replacing an active card (e.g. lost or damaged)';

const view = (c: any) => ({
  id: c.id, student_id: c.student_id, status: c.status, issued_at: c.issued_at,
  ...(c.revoked_at ? { revoked_at: c.revoked_at } : {}),
  ...(c.revoke_reason ? { revoke_reason: c.revoke_reason } : {}),
});

interface Issued { card: any; qrText: string; revokedIds: string[] }

@Injectable()
export class CardsService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  private schoolName() { return process.env.SCHOOL_NAME?.trim() || 'Your School Name'; }

  /**
   * Issue a card inside the caller's transaction. Any active card is revoked first (same transaction), so
   * exactly one active card exists afterwards. The plain QR text only lives in the returned value.
   */
  private async issueTx(tx: any, studentId: string, actor: AuthUser, reason: string | undefined): Promise<Issued> {
    const actives = await tx.qrCard.findMany({ where: { student_id: studentId, status: 'active' } });
    if (actives.length) {
      if (!reason?.trim()) throw validation(REASON_MSG, [{ field: 'reason', message: REASON_MSG }]);
      await tx.qrCard.updateMany({
        where: { student_id: studentId, status: 'active' },
        data: { status: 'revoked', revoked_at: new Date(), revoked_by: actor.id, revoke_reason: reason.trim() },
      });
    }
    const qrText = newQrText();
    const card = await tx.qrCard.create({ data: { student_id: studentId, token_hash: hashQrText(qrText), status: 'active', issued_by: actor.id } });
    return { card, qrText, revokedIds: actives.map((a: any) => a.id) };
  }

  private async tx<T>(fn: (tx: any) => Promise<T>, timeout = 10_000): Promise<T> {
    try {
      return await this.prisma.$transaction(fn as any, { timeout } as any);
    } catch (e: any) {
      if (e?.code === 'P2002') throw conflict('A card was issued for this student at the same time; retry');
      throw e;
    }
  }

  /** Audit payloads carry ids and the reason only, never the token or QR text. */
  private async auditIssue(actor: AuthUser, studentId: string, i: Issued, reason?: string, via = 'card') {
    for (const id of i.revokedIds) {
      await this.audit.record({ actor, action: 'card.revoke', entityType: 'qr_card', entityId: id, after: { student_id: studentId, reason, replaced_by: i.card.id, via } });
    }
    await this.audit.record({ actor, action: i.revokedIds.length ? 'card.reissue' : 'card.issue', entityType: 'qr_card', entityId: i.card.id, after: { student_id: studentId, replaces: i.revokedIds, reason, via } });
  }

  private async studentOrThrow(db: any, id: string) {
    const s = await db.student.findUnique({ where: { id } });
    if (!s) throw notFound('Student not found');
    if (s.is_active === false) throw conflict('Student is inactive');
    return s;
  }

  async issue(actor: AuthUser, studentId: string, reason?: string) {
    await this.studentOrThrow(this.prisma, studentId);
    const r = await this.tx((tx) => this.issueTx(tx, studentId, actor, reason));
    await this.auditIssue(actor, studentId, r, reason);
    return { ...view(r.card), qr_content: r.qrText };
  }

  async revoke(actor: AuthUser, id: string, reason: string) {
    const card = await this.prisma.qrCard.findUnique({ where: { id } });
    if (!card) throw notFound('Card not found');
    if (card.status === 'revoked') throw conflict('Card is already revoked');
    const upd = await this.prisma.qrCard.updateMany({ where: { id, status: 'active' }, data: { status: 'revoked', revoked_at: new Date(), revoked_by: actor.id, revoke_reason: reason.trim() } });
    if (upd.count === 0) throw conflict('Card is already revoked');
    await this.audit.record({ actor, action: 'card.revoke', entityType: 'qr_card', entityId: id, after: { student_id: card.student_id, reason: reason.trim() } });
    return view(await this.prisma.qrCard.findUnique({ where: { id } }));
  }

  private async classSection(db: any, studentId: string, sessionId?: string): Promise<string> {
    const sid = sessionId ?? (await db.academicSession.findFirst({ where: { is_current: true } }))?.id;
    if (!sid) return '-';
    const e = await db.enrollment.findFirst({ where: { student_id: studentId, session_id: sid }, include: { class: true, section: true } });
    return e ? `${e.class.name}-${e.section.name}` : '-';
  }

  async cardPdf(actor: AuthUser, studentId: string, reissue: boolean, reason?: string): Promise<Buffer> {
    const student = await this.studentOrThrow(this.prisma, studentId);
    if (!reissue) {
      // The plain token is not stored, so an existing card cannot be re-rendered.
      throw conflict('The QR text is shown only once at issue time and cannot be reprinted. Call again with reissue=true to replace the card (revokes the old one).');
    }
    const classSection = await this.classSection(this.prisma, studentId);
    const photo = await loadLocalPhoto(student.photo_url);
    // Render inside the transaction: if the PDF fails, the old card stays active.
    const { pdf, issued } = await this.tx(async (tx) => {
      const issued = await this.issueTx(tx, studentId, actor, reason);
      const pdf = await renderSingleCardPdf({ schoolName: this.schoolName(), fullName: student.full_name, classSection, admissionNo: student.admission_no, qrText: issued.qrText, photo });
      return { pdf, issued };
    });
    await this.auditIssue(actor, studentId, issued, reason, 'card.pdf');
    return pdf;
  }

  async sheet(actor: AuthUser, dto: { session_id: string; class_id: string; section_id?: string; reissue_all?: boolean; reason?: string }): Promise<Buffer> {
    const enrollments: any[] = await this.prisma.enrollment.findMany({
      where: { session_id: dto.session_id, class_id: dto.class_id, ...(dto.section_id ? { section_id: dto.section_id } : {}), student: { is_active: true } },
      include: { student: true, class: true, section: true },
      orderBy: [{ section_id: 'asc' }, { roll_no: 'asc' }],
    });
    if (enrollments.length === 0) throw notFound('No students enrolled for that class/section');
    if (enrollments.length > SHEET_MAX_STUDENTS) throw validation(`A sheet is limited to ${SHEET_MAX_STUDENTS} students per request; this selection has ${enrollments.length}. Select a single section.`, [{ field: 'section_id', message: `max ${SHEET_MAX_STUDENTS} students` }]);

    const ids = enrollments.map((e) => e.student_id);
    const have = await this.prisma.qrCard.findMany({ where: { student_id: { in: ids }, status: 'active' }, select: { student_id: true } });
    const withCard = new Set(have.map((c: any) => c.student_id));
    const targets = dto.reissue_all ? enrollments : enrollments.filter((e) => !withCard.has(e.student_id));
    if (targets.length === 0) throw conflict('Every student already has an active card. Use reissue_all=true to replace them.');
    if (dto.reissue_all && targets.some((e) => withCard.has(e.student_id)) && !dto.reason?.trim()) throw validation(REASON_MSG, [{ field: 'reason', message: REASON_MSG }]);

    const photos = await Promise.all(targets.map((e) => loadLocalPhoto(e.student.photo_url)));
    const { pdf, results } = await this.tx(async (tx) => {
      const results: { studentId: string; issued: Issued }[] = [];
      const cards: CardData[] = [];
      for (let i = 0; i < targets.length; i++) {
        const e = targets[i];
        const issued = await this.issueTx(tx, e.student_id, actor, dto.reason);
        results.push({ studentId: e.student_id, issued });
        cards.push({ schoolName: this.schoolName(), fullName: e.student.full_name, classSection: `${e.class.name}-${e.section.name}`, admissionNo: e.student.admission_no, qrText: issued.qrText, photo: photos[i] });
      }
      return { pdf: await renderSheetPdf(cards), results };
    }, 120_000);
    for (const r of results) await this.auditIssue(actor, r.studentId, r.issued, dto.reason, 'card.sheet');
    return pdf;
  }
}
