import { lockId, removedSince } from '../common/http/changes';
import { Injectable } from '@nestjs/common';
import { SCHOOL_TZ } from '../attendance/dates';
import { AuditService } from '../audit/audit.service';
import { ApiError } from '../common/errors/api-error';
import { paginate, skipTake } from '../common/http/pagination';
import { PdfService } from '../pdf/pdf.service';
import type { Prisma, Tx } from '../tenancy/prisma-client';
import { RequestContext } from '../tenancy/request-context';
import { TenantTx } from '../tenancy/tenant-tx';
import type { Lang } from '../whatsapp/templates.registry';
import { singleLine } from '../whatsapp/variables';
import { AudienceService } from './audience.service';
import { AudienceType, NoticeHistoryQuery, NoticeListQuery, NoticePatchDto, NoticeWriteDto } from './notices.dto';

/** WhatsApp allows 1024 characters for a whole message. This leaves room for the greeting, the school's name and the title. */
export const MAX_TEXT_NOTICE = 650;

export interface NoticeRow {
  id: string; title: string; body: string; language: string; translationTitle: string | null; translationBody: string | null; status: string;
  audienceType: string | null; audienceRef: string | null; asPdf: boolean; createdBy: string; createdByName: string | null; submittedAt: Date | null;
  approvedBy: string | null; approvedAt: Date | null; rejectionReason: string | null; sentAt: Date | null; createdAt: Date; updatedAt: Date;
}
const iso = (d: Date | null) => d?.toISOString() ?? null;

export const noticeView = (n: NoticeRow) => ({
  id: n.id, title: n.title, body: n.body, language: n.language as Lang, translation: n.translationBody ? { title: n.translationTitle, body: n.translationBody } : null,
  status: n.status, audience_type: n.audienceType as AudienceType | null, audience_ref: n.audienceRef, as_pdf: n.asPdf, created_by: n.createdBy, created_by_name: n.createdByName,
  submitted_at: iso(n.submittedAt), approved_by: n.approvedBy, approved_at: iso(n.approvedAt), rejection_reason: n.rejectionReason, sent_at: iso(n.sentAt),
  created_at: n.createdAt.toISOString(), updated_at: n.updatedAt.toISOString(),
});

/** Writing and listing notices. Teachers see and edit only their own; any teacher may write a draft, sending needs can_send_notices. */
@Injectable()
export class NoticesService {
  constructor(private readonly tx: TenantTx, private readonly ctx: RequestContext, private readonly pdfs: PdfService, private readonly audience: AudienceService, private readonly audit: AuditService) {}

  list(q: NoticeListQuery) {
    return this.tx.run(async (db) => {
      const auth = this.ctx.auth!;
      const where: Prisma.NoticeWhereInput = { deletedAt: null, ...(q.status ? { status: q.status } : {}), ...(q.mine || auth.role !== 'admin' ? { createdBy: auth.userId } : {}) };
      const total = await db.notice.count({ where });
      const rows = await db.notice.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], ...skipTake(q) });
      return paginate(rows.map(noticeView), total, q);
    });
  }

  get(id: string) { return this.tx.run(async (db) => noticeView(await this.load(db, id))); }

  create(b: NoticeWriteDto) {
    return this.tx.run(async (db) => {
      const auth = this.ctx.auth!, { lang } = await this.pdfs.school(db, auth.schoolId!);
      const audience = b.audience_type || b.audience_ref ? await this.audience.check(db, { audience_type: b.audience_type, audience_ref: b.audience_ref }) : null;
      if (b.id) {
        await lockId(db, b.id);
        const old = await db.notice.findFirst({ where: { id: b.id } });
        if (old?.deletedAt || old && old.createdBy !== auth.userId) throw removedSince();
        if (old) return noticeView(old);
      }
      const n = await db.notice.create({
        data: {
          ...(b.id ? { id: b.id } : {}),
          schoolId: auth.schoolId!, title: b.title, body: b.body, language: b.language ?? lang, translationTitle: b.translation?.title ?? null, translationBody: b.translation?.body ?? null,
          audienceType: audience?.type ?? null, audienceRef: audience?.ref ?? null, asPdf: !!b.as_pdf || tooLong(b.body, b.translation?.body), createdBy: auth.userId, createdByName: auth.displayName ?? null,
        },
      });
      await this.audit.log('notice.create', 'notice', n.id, { after: { title: n.title, audience_type: n.audienceType } });
      return noticeView(n);
    });
  }

  update(id: string, b: NoticePatchDto) {
    return this.tx.run(async (db) => {
      const n = await this.lock(db, id);
      if (n.status !== 'draft' && n.status !== 'rejected') throw ApiError.conflict(n.status === 'sent' ? 'This notice has been sent, so it cannot be changed. Write a new one' : 'This notice is no longer a draft, so it cannot be changed');
      const data: Prisma.NoticeUncheckedUpdateInput = { title: b.title, body: b.body, language: b.language };
      if (b.translation !== undefined) { data.translationTitle = b.translation?.title ?? null; data.translationBody = b.translation?.body ?? null; }
      if (b.audience_type !== undefined || b.audience_ref !== undefined) {
        const type = b.audience_type ?? (n.audienceType as AudienceType | null) ?? undefined;
        // A new kind of audience never keeps the old class, section or student.
        const a = await this.audience.check(db, { audience_type: type, audience_ref: b.audience_ref !== undefined ? b.audience_ref : type === n.audienceType ? n.audienceRef : null });
        data.audienceType = a.type; data.audienceRef = a.ref;
      }
      const translation = b.translation !== undefined ? b.translation?.body : n.translationBody;
      data.asPdf = (b.as_pdf ?? n.asPdf) || tooLong(b.body ?? n.body, translation);
      const next = await db.notice.update({ where: { id }, data });
      await this.audit.log('notice.update', 'notice', id, { before: { title: n.title }, after: { title: next.title, audience_type: next.audienceType } });
      return noticeView(next);
    });
  }

  /** One row per send, newest first: the notice and how its messages are doing. */
  history(q: NoticeHistoryQuery) {
    return this.tx.run(async (db) => {
      const range = `b.kind = 'notice' AND b.ref ? 'notice_id' AND ($1::date IS NULL OR (b.created_at AT TIME ZONE '${SCHOOL_TZ}')::date >= $1::date) AND ($2::date IS NULL OR (b.created_at AT TIME ZONE '${SCHOOL_TZ}')::date <= $2::date)`;
      const params = [q.from ?? null, q.to ?? null], { skip, take } = skipTake(q);
      const total = Number((await db.$queryRawUnsafe<{ n: number }[]>(`SELECT count(*)::int AS n FROM message_batches b WHERE ${range}`, ...params))[0].n);
      const counts = STATUSES.map((s) => `count(m.id) FILTER (WHERE m.status = '${s}')::int AS ${s}`).join(', ');
      const batches = await db.$queryRawUnsafe<BatchRow[]>(
        `SELECT b.id, b.ref->>'notice_id' AS notice_id, b.ref->>'section_id' AS section_id, b.created_by, b.created_at, count(m.id)::int AS total, ${counts}
         FROM message_batches b LEFT JOIN messages m ON m.school_id = b.school_id AND m.batch_id = b.id WHERE ${range}
         GROUP BY b.id ORDER BY b.created_at DESC, b.id LIMIT ${take} OFFSET ${skip}`, ...params);
      const notices = new Map((await db.notice.findMany({ where: { id: { in: batches.map((b) => b.notice_id) } } })).map((n) => [n.id, noticeView(n)]));
      return paginate(batches.map((b) => ({
        notice: notices.get(b.notice_id)!,
        batch: {
          id: b.id, kind: 'notice' as const, section_id: b.section_id, notice_id: b.notice_id, diary_id: null, term_no: null, created_by: b.created_by, created_at: new Date(b.created_at).toISOString(),
          counts: { total: b.total, ...Object.fromEntries(STATUSES.map((s) => [s, b[s]])) },
        },
      })), total, q);
    });
  }

  // ------------------------------------------------------------------ shared with NoticeSendingService

  async load(db: Tx, id: string): Promise<NoticeRow> {
    const n = await db.notice.findFirst({ where: { id, deletedAt: null } }), auth = this.ctx.auth!;
    if (!n) throw ApiError.notFound('Notice not found');
    if (auth.role !== 'admin' && n.createdBy !== auth.userId) throw ApiError.forbidden('This notice was written by someone else');
    return n;
  }
  /** Holds the row until the transaction ends, so edits and sends of one notice take turns. */
  async lock(db: Tx, id: string): Promise<NoticeRow> {
    await db.$queryRaw`SELECT id FROM notices WHERE id = ${id}::uuid FOR UPDATE`;
    return this.load(db, id);
  }
}

const STATUSES = ['pending', 'sent', 'delivered', 'read', 'failed', 'skipped', 'cancelled'] as const;
type BatchRow = { id: string; notice_id: string; section_id: string | null; created_by: string; created_at: Date; total: number } & Record<(typeof STATUSES)[number], number>;
const tooLong = (...texts: (string | null | undefined)[]) => texts.some((t) => singleLine(t).length > MAX_TEXT_NOTICE);
