import 'reflect-metadata';
import { createHash } from 'crypto';
import { Reflector } from '@nestjs/core';
import { PNG } from 'pngjs';
import jsQR from 'jsqr';
import { PDFDocument, PDFName } from 'pdf-lib';
import { RolesGuard } from '../auth/roles.guard';
import { hashQrValue } from '../attendance/attendance.service';
import { CardsController } from './cards.controller';
import { CardsService, SHEET_MAX_STUDENTS } from './cards.service';
import { hashQrText, newQrText, qrMatrix, QR_PREFIX } from './qr';
import { QUIET_MODULES, renderSheetPdf, renderSingleCardPdf } from './card-pdf';

const admin: any = { id: 'u-admin', role: 'admin', name: 'A' };

/** In-memory Prisma double; $transaction snapshots cards and restores them if the callback throws. */
function mock(opts: { students?: any[]; enrollments?: any[]; cards?: any[] } = {}) {
  const cards: any[] = opts.cards ?? [];
  let n = 0;
  const students = opts.students ?? [{ id: 's1', full_name: 'Ayesha Khan', admission_no: 'A-001', is_active: true, photo_url: null }];
  const match = (c: any, w: any) => (!w.student_id || (w.student_id.in ? w.student_id.in.includes(c.student_id) : c.student_id === w.student_id)) && (!w.status || c.status === w.status) && (!w.id || c.id === w.id);
  const prisma: any = {
    cards,
    student: { findUnique: jest.fn(async ({ where }: any) => students.find((s) => s.id === where.id) ?? null) },
    academicSession: { findFirst: jest.fn(async () => ({ id: 'ses' })) },
    enrollment: {
      findFirst: jest.fn(async () => ({ class: { name: 'Five' }, section: { name: 'A' } })),
      findMany: jest.fn(async () => opts.enrollments ?? []),
    },
    qrCard: {
      findMany: jest.fn(async ({ where }: any) => cards.filter((c) => match(c, where))),
      findUnique: jest.fn(async ({ where }: any) => cards.find((c) => c.id === where.id) ?? null),
      updateMany: jest.fn(async ({ where, data }: any) => { const m = cards.filter((c) => match(c, where)); m.forEach((c) => Object.assign(c, data)); return { count: m.length }; }),
      create: jest.fn(async ({ data }: any) => {
        if (data.status === 'active' && cards.some((c) => c.student_id === data.student_id && c.status === 'active')) throw Object.assign(new Error('unique'), { code: 'P2002' });
        const c = { id: `c${++n}`, issued_at: new Date(), revoked_at: null, revoked_by: null, revoke_reason: null, ...data }; cards.push(c); return c;
      }),
    },
    $transaction: jest.fn(async (fn: any) => {
      const snap = cards.map((c) => ({ ...c }));
      try { return await fn(prisma); } catch (e) { cards.splice(0, cards.length, ...snap); throw e; }
    }),
  };
  const audit: any = { record: jest.fn(async () => undefined) };
  return { prisma, audit, svc: new CardsService(prisma, audit), cards };
}
const active = (cards: any[], sid: string) => cards.filter((c) => c.student_id === sid && c.status === 'active');
const enr = (i: number) => ({ student_id: `s${i}`, student: { id: `s${i}`, full_name: `Student ${i}`, admission_no: `A-${i}`, photo_url: null }, class: { name: 'Five' }, section: { name: 'A' } });

describe('hashing agrees with attendance', () => {
  it('token is 128-bit base64url, QR text is SMS1.<token>', () => {
    const t = newQrText();
    expect(t.startsWith(QR_PREFIX)).toBe(true);
    const tok = t.slice(QR_PREFIX.length);
    expect(tok).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(Buffer.from(tok, 'base64url')).toHaveLength(16);
    expect(newQrText()).not.toBe(t);
  });
  it('hashQrText equals attendance hashQrValue and sha256 of the full text', () => {
    const t = newQrText();
    expect(hashQrText(t)).toBe(hashQrValue(t));
    expect(hashQrText(t)).toBe(createHash('sha256').update(t).digest('hex'));
    expect(hashQrText(t)).not.toBe(hashQrText(t.slice(QR_PREFIX.length)));
  });
});

describe('issue / reissue / revoke', () => {
  it('first issue stores only the hash and returns qr_content once', async () => {
    const { svc, cards, audit } = mock();
    const r: any = await svc.issue(admin, 's1', undefined);
    expect(r.qr_content.startsWith('SMS1.')).toBe(true);
    expect(cards).toHaveLength(1);
    expect(cards[0].token_hash).toBe(createHash('sha256').update(r.qr_content).digest('hex'));
    expect(JSON.stringify(cards)).not.toContain(r.qr_content);
    expect(JSON.stringify(cards)).not.toContain(r.qr_content.slice(5));
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'card.issue' }));
  });

  it('reissue leaves exactly one active card, revokes the old one in ONE transaction; old text no longer matches', async () => {
    const { svc, cards, prisma, audit } = mock();
    const first: any = await svc.issue(admin, 's1', undefined);
    prisma.$transaction.mockClear();
    const second: any = await svc.issue(admin, 's1', 'lost');
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(active(cards, 's1')).toHaveLength(1);
    const old = cards.find((c) => c.id === first.id);
    expect(old).toMatchObject({ status: 'revoked', revoked_by: 'u-admin', revoke_reason: 'lost' });
    expect(old.revoked_at).toBeInstanceOf(Date);
    // attendance looks up { token_hash: hash(scanned), status: 'active' }
    const lookup = (text: string) => cards.find((c) => c.token_hash === hashQrValue(text) && c.status === 'active');
    expect(lookup(first.qr_content)).toBeUndefined();
    expect(lookup(second.qr_content)?.id).toBe(second.id);
    const actions = audit.record.mock.calls.map((c: any) => c[0].action);
    expect(actions).toEqual(expect.arrayContaining(['card.revoke', 'card.reissue']));
  });

  it('reissue without a reason is rejected (422) and nothing changes', async () => {
    const { svc, cards } = mock();
    await svc.issue(admin, 's1', undefined);
    await expect(svc.issue(admin, 's1', undefined)).rejects.toMatchObject({ status: 422 });
    expect(active(cards, 's1')).toHaveLength(1);
    expect(cards).toHaveLength(1);
  });

  it('unknown student 404', async () => {
    await expect(mock().svc.issue(admin, 'nope', undefined)).rejects.toMatchObject({ status: 404 });
  });

  it('revoke returns no qr text, audits, and a second revoke is 409', async () => {
    const { svc, cards, audit } = mock();
    const issued: any = await svc.issue(admin, 's1', undefined);
    const r: any = await svc.revoke(admin, issued.id, 'damaged');
    expect(r.status).toBe('revoked');
    expect(JSON.stringify(r)).not.toContain(issued.qr_content);
    expect(r.qr_content).toBeUndefined();
    expect(active(cards, 's1')).toHaveLength(0);
    await expect(svc.revoke(admin, issued.id, 'again')).rejects.toMatchObject({ status: 409 });
    await expect(svc.revoke(admin, 'missing', 'x')).rejects.toMatchObject({ status: 404 });
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'card.revoke', entityId: issued.id }));
  });

  it('concurrent issue hitting the unique index maps to 409', async () => {
    const { svc, prisma } = mock();
    prisma.qrCard.create.mockRejectedValueOnce(Object.assign(new Error('u'), { code: 'P2002' }));
    await expect(svc.issue(admin, 's1', undefined)).rejects.toMatchObject({ status: 409 });
  });

  it('audit payloads never contain the QR text or token', async () => {
    const { svc, audit } = mock();
    const a: any = await svc.issue(admin, 's1', undefined);
    const b: any = await svc.issue(admin, 's1', 'lost');
    const dump = JSON.stringify(audit.record.mock.calls);
    for (const t of [a.qr_content, b.qr_content]) { expect(dump).not.toContain(t); expect(dump).not.toContain(t.slice(5)); }
    expect(dump).not.toContain('token');
  });
});

describe('card.pdf', () => {
  it('without reissue returns 409 and issues/returns nothing', async () => {
    const { svc, cards, prisma } = mock();
    const issued: any = await svc.issue(admin, 's1', undefined);
    await expect(svc.cardPdf(admin, 's1', false)).rejects.toMatchObject({ status: 409 });
    expect(cards).toHaveLength(1);
    expect(cards[0].id).toBe(issued.id);
    expect(prisma.qrCard.create).toHaveBeenCalledTimes(1);
  });
  it('with reissue revokes the old card, returns a PDF and audits without the text', async () => {
    const { svc, cards, audit } = mock();
    const issued: any = await svc.issue(admin, 's1', undefined);
    const pdf = await svc.cardPdf(admin, 's1', true, 'lost');
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(active(cards, 's1')).toHaveLength(1);
    expect(cards.find((c) => c.id === issued.id).status).toBe('revoked');
    expect(JSON.stringify(audit.record.mock.calls)).not.toContain(issued.qr_content.slice(5));
  });
  it('a render failure rolls back so the old card stays active', async () => {
    const { svc, cards } = mock();
    const issued: any = await svc.issue(admin, 's1', undefined);
    const spy = jest.spyOn(require('./card-pdf'), 'renderSingleCardPdf').mockRejectedValueOnce(new Error('boom'));
    await expect(svc.cardPdf(admin, 's1', true, 'lost')).rejects.toThrow('boom');
    spy.mockRestore();
    expect(active(cards, 's1').map((c) => c.id)).toEqual([issued.id]);
  });
});

describe('sheet', () => {
  it('skips students that already have an active card', async () => {
    const m = mock({ enrollments: [enr(1), enr(2), enr(3)], students: [] });
    m.cards.push({ id: 'old', student_id: 's2', status: 'active', token_hash: 'x' });
    const pdf = await m.svc.sheet(admin, { session_id: 'ses', class_id: 'c' });
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(m.cards.find((c) => c.id === 'old').status).toBe('active');
    expect(active(m.cards, 's1')).toHaveLength(1);
    expect(active(m.cards, 's3')).toHaveLength(1);
    expect(m.cards).toHaveLength(3);
  });
  it('reissue_all replaces existing cards (reason required)', async () => {
    const m = mock({ enrollments: [enr(1), enr(2)], students: [] });
    m.cards.push({ id: 'old', student_id: 's2', status: 'active', token_hash: 'x' });
    await expect(m.svc.sheet(admin, { session_id: 's', class_id: 'c', reissue_all: true })).rejects.toMatchObject({ status: 422 });
    await m.svc.sheet(admin, { session_id: 's', class_id: 'c', reissue_all: true, reason: 'new design' });
    expect(m.cards.find((c) => c.id === 'old').status).toBe('revoked');
    expect(active(m.cards, 's1')).toHaveLength(1);
    expect(active(m.cards, 's2')).toHaveLength(1);
  });
  it('all students already carded -> 409', async () => {
    const m = mock({ enrollments: [enr(1)], students: [] });
    m.cards.push({ id: 'old', student_id: 's1', status: 'active', token_hash: 'x' });
    await expect(m.svc.sheet(admin, { session_id: 's', class_id: 'c' })).rejects.toMatchObject({ status: 409 });
  });
  it('enforces the 200 student cap before issuing anything', async () => {
    const list = Array.from({ length: SHEET_MAX_STUDENTS + 1 }, (_, i) => enr(i));
    const m = mock({ enrollments: list, students: [] });
    await expect(m.svc.sheet(admin, { session_id: 's', class_id: 'c' })).rejects.toMatchObject({ status: 422 });
    expect(m.cards).toHaveLength(0);
    const ok = mock({ enrollments: list.slice(0, SHEET_MAX_STUDENTS), students: [] });
    await expect(ok.svc.sheet(admin, { session_id: 's', class_id: 'c' })).resolves.toBeInstanceOf(Buffer);
    expect(ok.cards).toHaveLength(SHEET_MAX_STUDENTS);
  }, 60_000);
  it('lays out 8 cards per A4 page', async () => {
    const card = (i: number) => ({ schoolName: 'S', fullName: `N${i}`, classSection: 'Five-A', admissionNo: `${i}`, qrText: newQrText() });
    const doc = await PDFDocument.load(await renderSheetPdf(Array.from({ length: 9 }, (_, i) => card(i))));
    expect(doc.getPageCount()).toBe(2);
    const { width, height } = doc.getPage(0).getSize();
    expect(Math.round(width)).toBe(595); expect(Math.round(height)).toBe(842);
  });
});

describe('RBAC', () => {
  it('teacher gets 403 on every card route, admin passes', () => {
    const guard = new RolesGuard(new Reflector());
    const proto: any = CardsController.prototype;
    for (const h of ['issue', 'revoke', 'pdf', 'sheet']) {
      const mk = (role: string): any => ({ getHandler: () => proto[h], getClass: () => CardsController, switchToHttp: () => ({ getRequest: () => ({ user: { id: 'u', role, name: 'x' }, method: 'POST', originalUrl: '/api/v1/cards/sheet', params: {}, query: {}, body: {} }) }) });
      expect(() => guard.canActivate(mk('teacher'))).toThrow(expect.objectContaining({ status: 403 }));
      expect(() => guard.canActivate(mk('gate'))).toThrow();
      expect(guard.canActivate(mk('admin'))).toBe(true);
    }
  });
});

describe('QR rendering', () => {
  it('QR matrix decodes back to the original text (jsQR), EC level M, with quiet zone', async () => {
    const text = newQrText();
    const m = qrMatrix(text);
    const scale = 6, q = QUIET_MODULES, dim = (m.size + q * 2) * scale;
    const png = new PNG({ width: dim, height: dim });
    png.data.fill(255);
    for (let y = 0; y < m.size; y++) for (let x = 0; x < m.size; x++) if (m.get(x, y)) {
      for (let dy = 0; dy < scale; dy++) for (let dx = 0; dx < scale; dx++) {
        const i = ((((y + q) * scale + dy) * dim) + (x + q) * scale + dx) * 4;
        png.data[i] = png.data[i + 1] = png.data[i + 2] = 0;
      }
    }
    const res = jsQR(new Uint8ClampedArray(png.data), dim, dim);
    expect(res?.data).toBe(text);
    expect(q).toBeGreaterThanOrEqual(4);
  });
  it('sample card PDF starts with %PDF and is a single page', async () => {
    const text = newQrText();
    const buf = await renderSingleCardPdf({ schoolName: 'Sample School', fullName: 'Ayesha Khan', classSection: 'Five-A', admissionNo: 'A-001', qrText: text });
    expect(buf.subarray(0, 4).toString()).toBe('%PDF');
    expect((await PDFDocument.load(buf)).getPageCount()).toBe(1);
    expect(qrMatrix(text).size).toBeGreaterThan(20);
  });
  it('non-Latin names do not crash rendering', async () => {
    const buf = await renderSingleCardPdf({ schoolName: 'School', fullName: 'عائشہ خان', classSection: 'Five-A', admissionNo: '1', qrText: newQrText() });
    expect(buf.subarray(0, 4).toString()).toBe('%PDF');
  });
  it('Urdu names are embedded with the Naskh font, on a single card and on a sheet', async () => {
    const names = ['عائشہ محمد خان', 'بلال احمد صدیقی', 'Ayesha احمد Khan 12'];
    const cards = names.map((n, i) => ({ schoolName: 'گورنمنٹ اسکول', fullName: n, classSection: 'جماعت پنجم - A', admissionNo: String(i), qrText: newQrText() }));
    const one = await renderSingleCardPdf(cards[0]);
    const sheet = await renderSheetPdf(cards);
    for (const buf of [one, sheet]) {
      expect(buf.subarray(0, 5).toString()).toBe('%PDF-');
      const doc = await PDFDocument.load(buf);
      const fonts: string[] = [];
      for (const [, o] of doc.context.enumerateIndirectObjects()) { const b = (o as any).get?.(PDFName.of('BaseFont')); if (b) fonts.push(b.decodeText()); }
      expect(fonts.some((f) => f.includes('NotoNaskhArabic'))).toBe(true);
    }
  });
  it('very long Urdu and Latin names never throw', async () => {
    const buf = await renderSingleCardPdf({ schoolName: 'م'.repeat(200), fullName: 'محمد '.repeat(40), classSection: 'x'.repeat(100), admissionNo: '1', qrText: newQrText() });
    expect(buf.subarray(0, 4).toString()).toBe('%PDF');
  });
  it('Latin-only cards embed no Urdu font', async () => {
    const buf = await renderSingleCardPdf({ schoolName: 'School', fullName: 'Ayesha Khan', classSection: 'Five-A', admissionNo: '1', qrText: newQrText() });
    const doc = await PDFDocument.load(buf);
    for (const [, o] of doc.context.enumerateIndirectObjects()) { const b = (o as any).get?.(PDFName.of('BaseFont')); if (b) expect(b.decodeText()).not.toContain('Noto'); }
  });
});
