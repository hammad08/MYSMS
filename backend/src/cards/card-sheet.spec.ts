import { measuringFonts } from '../pdf/canvas';
import type { PdfTextFonts } from '../pdf/text';
import { newKeyPair, privateKeyOf, signToken } from '../qr/qr-token';
import { layoutCards } from './card-sheet';

let fonts: PdfTextFonts;
beforeAll(async () => { fonts = await measuringFonts(); });
const token = signToken({ schoolId: '00000000-0000-4000-8000-000000000001', studentId: '00000000-0000-4000-8000-000000000002', version: 1 }, privateKeyOf(newKeyPair()));
const sheet = (n: number, lang: 'en' | 'ur' = 'en', name = 'Ayesha Khan') => layoutCards(fonts, {
  school: 'Al-Noor Public School', lang, className: '5', sectionName: 'A', cards: Array.from({ length: n }, (_, i) => ({ name, rollNo: i + 1, admissionNo: `2026-${i + 1}`, token })),
});
const texts = (c: ReturnType<typeof sheet>) => c.pages.flat().flatMap((o) => (o.k === 'text' ? [o.text] : []));
/** Dark squares of the first card's code, relative to its left edge. */
const dark = (c: ReturnType<typeof sheet>) => {
  const sq = c.pages[0].flatMap((o) => (o.k === 'rect' && o.color.every((v) => v === 0) ? [o] : [])), left = Math.min(...sq.map((o) => o.x));
  return sq.map((o) => `${(o.x - left).toFixed(1)},${o.y.toFixed(1)},${o.w.toFixed(1)}`);
};

describe('student cards', () => {
  it('prints eight on a page', () => {
    expect(sheet(8).pages).toHaveLength(1);
    expect(sheet(9).pages).toHaveLength(2);
    expect(texts(sheet(1))).toEqual(expect.arrayContaining(['Al-Noor Public School', 'Ayesha Khan', 'Class 5-A', 'Roll 1', '2026-1']));
  });
  it('mirrors the card for Urdu but never the QR code', () => { expect(dark(sheet(1, 'ur'))).toEqual(dark(sheet(1, 'en'))); });
  it('keeps a three-line name, class, roll and admission number inside the card', () => {
    for (const c of [sheet(1, 'ur', 'محمد عبدالرحمن صدیقی القریشی خان بہادر شاہ'), sheet(1, 'en', 'Muhammad Abdur Rahman Siddiqui Al-Qureshi Khan')]) {
      const border = c.pages[0].find((o) => o.k === 'rect')!;
      const text = c.pages[0].flatMap((o) => (o.k === 'text' ? [o.y] : []));
      expect(text.length).toBeGreaterThanOrEqual(7); // school, three name lines, class, roll, admission number
      expect(Math.max(...text)).toBeLessThan(border.y + (border.k === 'rect' ? border.h : 0) - 8);
    }
  });
  it('keeps everything on the page, with long names too', () => {
    for (const c of [sheet(8), sheet(8, 'ur', 'محمد عبدالرحمن صدیقی'), sheet(8, 'en', 'Muhammad Abdur Rahman Siddiqui Al-Qureshi Khan')]) for (const o of c.pages.flat()) {
      const w = o.k === 'text' ? fonts.width(o.text, o.size, o.bold) : o.w;
      expect(o.x).toBeGreaterThanOrEqual(c.margin - 0.1); expect(o.x + w).toBeLessThanOrEqual(c.page.w - c.margin + 0.1);
      expect(o.y).toBeLessThanOrEqual(c.page.h - c.margin + 0.1);
    }
  });
});
