import { Canvas, PORTRAIT } from '../canvas';
import { LABELS, PdfLang, longDate } from '../labels';
import { keepNumberOrder, PdfTextFonts } from '../text';
import { typed } from './diary';
import { header, pageNumbers } from './parts';

export interface NoticeInput { school: string; lang: PdfLang; /** YYYY-MM-DD */ date: string; title: string; body: string }

/** Same head as the diary page; the approved pages have no notice, so this follows them. It names no student or parent. */
export function layoutNotice(fonts: PdfTextFonts, d: NoticeInput): Canvas {
  const c = new Canvas(fonts, d.lang, PORTRAIT, 56, 10);
  header(c, { school: d.school, title: LABELS[d.lang].notice, line: longDate(d.date, d.lang) });
  c.y += 26;
  c.paragraph(keepNumberOrder(d.title), { size: 22, bold: true, lineHeight: d.lang === 'ur' ? 36 : 30, align: 'auto' });
  c.y += 10;
  typed(c, d.body, 18, d.lang === 'ur' ? 32 : 28);
  pageNumbers(c);
  return c;
}
