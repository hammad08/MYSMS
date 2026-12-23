import { BLUE, Canvas, PORTRAIT, RULE } from '../canvas';
import { LABELS, PdfLang, longDate } from '../labels';
import { keepNumberOrder, PdfTextFonts } from '../text';
import { header, pageNumbers } from './parts';

export interface DiaryInput {
  school: string; lang: PdfLang; className: string; sectionName: string;
  /** YYYY-MM-DD */ date: string;
  lines: { subject: string; homework: string; notes?: string | null; deadline?: string | null }[];
}

/** Typed text keeps its own line breaks. A line stands on the side of its own language, or with 'start' on the side of the page. */
export function typed(c: Canvas, text: string, size: number, lineHeight: number, align: 'auto' | 'start' = 'auto'): void {
  for (const ln of text.trim().split(/\r\n|\r|\n/)) {
    if (ln.trim()) c.paragraph(keepNumberOrder(ln), { size, lineHeight, align });
    else c.y += lineHeight / 2;
  }
}

/** One page for the whole section: it names no student, so the same file can go to every parent of the section. */
export function layoutDiary(fonts: PdfTextFonts, d: DiaryInput): Canvas {
  if (!d.lines.length) throw new Error('a diary needs at least one subject');
  const L = LABELS[d.lang], urdu = d.lang === 'ur' ? 4 : 0;
  const c = new Canvas(fonts, d.lang, PORTRAIT, 56, 10);
  header(c, { school: d.school, title: L.diary, line: L.diaryLine(`${d.className}-${d.sectionName}`, longDate(d.date, d.lang)) });
  for (const e of d.lines) {
    c.y += 24;
    if (!c.fits(90)) c.newPage();
    c.paragraph(e.subject, { size: 22, bold: true, lineHeight: 30 + urdu });
    typed(c, e.homework, 18, 28 + urdu, 'start');
    if (e.notes?.trim()) typed(c, e.notes, 16, 24 + urdu, 'start');
    if (e.deadline) c.paragraph(L.handIn(longDate(e.deadline, d.lang, e.deadline.slice(0, 4) !== d.date.slice(0, 4))), { size: 16, bold: true, color: BLUE, lineHeight: 24 + urdu });
    c.y += 20;
    c.rule(c.y, 1, RULE);
  }
  pageNumbers(c);
  return c;
}
