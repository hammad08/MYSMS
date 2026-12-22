import * as QRCode from 'qrcode';
import { BLUE, Canvas, INK, PORTRAIT, baseline } from '../pdf/canvas';
import { LABELS, PdfLang } from '../pdf/labels';
import type { PdfTextFonts } from '../pdf/text';

export interface CardSheetInput {
  school: string; lang: PdfLang; className: string; sectionName: string;
  cards: { name: string; rollNo: number | null; admissionNo: string; token: string }[];
}

const WHITE = [1, 1, 1] as const, BLACK = [0, 0, 0] as const;
const PER_PAGE = 8, GAP_X = 26, HEAD = 36, QR = 156, QUIET = 4;

/** Cards to cut out: 8 on an A4 page, the QR code printed about 4 cm wide with its white margin so any phone reads it. */
export function layoutCards(fonts: PdfTextFonts, d: CardSheetInput): Canvas {
  const c = new Canvas(fonts, d.lang, PORTRAIT, 44);
  const L = LABELS[d.lang], w = (c.width - GAP_X) / 2, h = HEAD + QR + 16, stepY = (c.page.h - 2 * c.margin - h) / 3;
  d.cards.forEach((card, i) => {
    const k = i % PER_PAGE;
    if (i && k === 0) c.newPage();
    const x = c.margin + (k % 2) * (w + GAP_X), y = c.margin + Math.floor(k / 2) * stepY;
    c.rect(x, y, w, h, INK);
    c.rect(x + 1.5, y + 1.5, w - 3, h - 3, WHITE);
    c.rect(x + 1.5, y + 1.5, w - 3, HEAD - 1.5, BLUE);
    fitted(c, d.school, x + 14, y + baseline(HEAD, 15), w - 28, 15, true, WHITE);

    const q = QRCode.create(card.token, { errorCorrectionLevel: 'M' }).modules, unit = QR / (q.size + 2 * QUIET);
    const qx = x + 8, qy = y + HEAD + 8;
    for (let r = 0; r < q.size; r++) for (let col = 0; col < q.size; col++) {
      if (!q.data[r * q.size + col]) continue;
      let run = 1; // one rectangle per run of dark squares: a smaller file and no hairlines between squares
      while (col + run < q.size && q.data[r * q.size + col + run]) run++;
      c.rectAt(d.lang === 'ur' ? c.page.w - qx - QR + (col + QUIET) * unit : qx + (col + QUIET) * unit, qy + (r + QUIET) * unit, run * unit, unit + 0.05, BLACK);
      col += run;
    }

    const tx = qx + QR + 6, tw = x + w - 12 - tx;
    let names = c.wrap(card.name, 19, true, tw), size = 19;
    while (names.length > 3 && size > 12) { size -= 1; names = c.wrap(card.name, size, true, tw); }
    const facts = [L.cardClass(d.className, d.sectionName), ...(card.rollNo === null ? [] : [`${L.rollShort} ${card.rollNo}`]), card.admissionNo];
    const lines = names.length + facts.length, room = h - HEAD - 14; // a long name closes the lines up instead of running over the edge
    const line = Math.min(d.lang === 'ur' ? 29 : 24, room / lines);
    let ty = y + HEAD + (h - HEAD - (names.length + facts.length) * line) / 2;
    names.forEach((n) => { c.text(n, tx, ty + baseline(line, size), tw, { size, bold: true }); ty += line; });
    facts.forEach((f) => { fitted(c, f, tx, ty + baseline(line, 16), tw, 16, false, INK); ty += line; });
  });
  return c;
}

function fitted(c: Canvas, text: string, x: number, base: number, w: number, size: number, bold: boolean, color: readonly [number, number, number]): void {
  let s = size;
  while (s > 7 && c.measure(text, s, bold) > w) s -= 0.5;
  c.text(text, x, base, w, { size: s, bold, color });
}
