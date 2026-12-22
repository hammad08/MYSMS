/**
 * Layout model: pages made of positioned drawing ops (PDF coordinates, origin bottom-left).
 * Layout code builds this with PageBuilder; reports-pdf.render.ts turns it into bytes.
 * Every string passes through TextMetrics.clean() (sanitiseForPdf) on its way in, so ops hold final text.
 */
import type { TextMetrics } from './reports-pdf.fonts';

export type RGB = [number, number, number];
export const C = {
  ink: [0.1, 0.1, 0.12] as RGB, muted: [0.4, 0.42, 0.46] as RGB, rule: [0.78, 0.8, 0.84] as RGB,
  head: [0.13, 0.27, 0.45] as RGB, white: [1, 1, 1] as RGB, zebra: [0.95, 0.96, 0.98] as RGB,
  total: [0.88, 0.92, 0.97] as RGB, fail: [0.72, 0.1, 0.1] as RGB, pass: [0.1, 0.45, 0.2] as RGB,
  warnFill: [0.99, 0.9, 0.88] as RGB, warn: [0.62, 0.12, 0.1] as RGB,
};

export type Op =
  | { k: 'text'; x: number; y: number; text: string; size: number; bold: boolean; color: RGB }
  | { k: 'rect'; x: number; y: number; w: number; h: number; fill?: RGB; stroke?: RGB; lw?: number }
  | { k: 'line'; x1: number; y1: number; x2: number; y2: number; color: RGB; lw: number };
export interface PageModel { width: number; height: number; ops: Op[] }
export interface DocModel { title: string; pages: PageModel[] }

export const MM = 72 / 25.4;
export const A4: [number, number] = [210 * MM, 297 * MM];
export const A4_LANDSCAPE: [number, number] = [297 * MM, 210 * MM];

export interface TextOpts { size?: number; bold?: boolean; color?: RGB; align?: 'left' | 'right' | 'center'; w?: number }

export class PageBuilder {
  readonly pages: PageModel[] = [];
  y = 0;
  private cur!: PageModel;
  readonly footerH = 26;
  constructor(readonly m: TextMetrics, readonly size: [number, number], readonly margin: number, private readonly footerLeft: string, private readonly onNewPage?: (b: PageBuilder) => void) {
    this.newPage(true);
  }

  get width() { return this.size[0]; }
  get contentW() { return this.size[0] - 2 * this.margin; }
  get bottom() { return this.margin + this.footerH; }
  get pageNo() { return this.pages.length; }

  newPage(first = false) {
    this.cur = { width: this.size[0], height: this.size[1], ops: [] };
    this.pages.push(this.cur);
    this.y = this.size[1] - this.margin;
    if (!first && this.onNewPage) this.onNewPage(this);
  }
  /** Start a new page unless h points still fit on this one. */
  ensure(h: number) { if (this.y - h < this.bottom) this.newPage(); }

  text(str: unknown, x: number, y: number, o: TextOpts = {}) {
    const size = o.size ?? 9, bold = !!o.bold;
    const text = this.m.clean(str);
    if (!text) return;
    let px = x;
    if (o.w !== undefined) {
      // right-to-left text (Urdu) in a cell that would be left-aligned is right-aligned instead
      const align = !o.align || o.align === 'left' ? (this.m.isRtl?.(text) ? 'right' : 'left') : o.align;
      if (align !== 'left') {
        const tw = this.m.width(text, size, bold);
        px = align === 'right' ? x + o.w - tw : x + (o.w - tw) / 2;
      }
    }
    this.cur.ops.push({ k: 'text', x: px, y, text, size, bold, color: o.color ?? C.ink });
  }
  rect(x: number, y: number, w: number, h: number, o: { fill?: RGB; stroke?: RGB; lw?: number } = {}) { this.cur.ops.push({ k: 'rect', x, y, w, h, ...o }); }
  line(x1: number, y1: number, x2: number, y2: number, color: RGB = C.rule, lw = 0.5) { this.cur.ops.push({ k: 'line', x1, y1, x2, y2, color, lw }); }

  /** Greedy word wrap. A single word wider than maxW is broken by characters; nothing is ever cut off. */
  wrap(str: unknown, size: number, bold: boolean, maxW: number): string[] {
    const text = this.m.clean(str);
    if (!text) return [''];
    const lines: string[] = [];
    let line = '';
    const push = () => { if (line) lines.push(line); line = ''; };
    for (const word of text.split(' ')) {
      const trial = line ? `${line} ${word}` : word;
      if (this.m.width(trial, size, bold) <= maxW) { line = trial; continue; }
      push();
      if (this.m.width(word, size, bold) <= maxW) { line = word; continue; }
      for (const ch of word) { // over-long word: break by characters
        if (line && this.m.width(line + ch, size, bold) > maxW) push();
        line += ch;
      }
    }
    push();
    return lines.length ? lines : [''];
  }

  /** Largest size in `sizes` (descending) at which the text fits on one line; else the smallest size, wrapped. */
  fit(str: unknown, bold: boolean, maxW: number, sizes: number[]): { size: number; lines: string[] } {
    const text = this.m.clean(str);
    for (const s of sizes) if (this.m.width(text, s, bold) <= maxW) return { size: s, lines: [text] };
    const s = sizes[sizes.length - 1];
    return { size: s, lines: this.wrap(text, s, bold, maxW) };
  }

  finish(title: string): DocModel {
    const n = this.pages.length;
    this.pages.forEach((p, i) => {
      const y = this.margin - 4;
      this.cur = p;
      this.line(this.margin, y + 14, p.width - this.margin, y + 14, C.rule, 0.5);
      this.text(this.footerLeft, this.margin, y, { size: 7.5, color: C.muted });
      this.text(`Page ${i + 1} of ${n}`, this.margin, y, { size: 7.5, color: C.muted, align: 'right', w: p.width - 2 * this.margin });
    });
    return { title, pages: this.pages };
  }
}

// ---------------- table ----------------
/** prefW: preferred minimum width; the font shrinks (down to the smallest size) before a column is squeezed below it. */
export interface Col { header: string; align: 'left' | 'right' | 'center'; flex: number; prefW?: number }
export interface Cell { text: string; bold?: boolean; color?: RGB }
export interface Row { cells: Cell[]; fill?: RGB }
export interface TableOpts { sizes: number[]; padX?: number; padY?: number; headFill?: RGB }

const PAD_X = 3, PAD_Y = 2.6;

export function drawTable(b: PageBuilder, cols: Col[], rows: Row[], o: TableOpts): { size: number; widths: number[] } {
  const padX = o.padX ?? PAD_X, padY = o.padY ?? PAD_Y, avail = b.contentW;
  const m = b.m;
  const longest = (s: string, size: number) => Math.max(0, ...m.clean(s).split(' ').map((w) => m.width(w, size, true)));
  const minWidths = (size: number) => cols.map((c, j) => Math.max(longest(c.header, size), ...rows.map((r) => longest(r.cells[j]?.text ?? '', size))) + 2 * padX).map((w, j) => Math.max(w, cols[j].prefW ?? 0));

  let size = o.sizes[o.sizes.length - 1];
  let mins = minWidths(size);
  for (const s of o.sizes) { const w = minWidths(s); if (w.reduce((a, v) => a + v, 0) <= avail) { size = s; mins = w; break; } }
  const total = mins.reduce((a, v) => a + v, 0);
  let widths: number[];
  if (total > avail) widths = mins.map((w) => (w * avail) / total); // too tight: long words get character-wrapped
  else {
    const flexSum = cols.reduce((a, c) => a + c.flex, 0);
    const extra = avail - total;
    widths = mins.map((w, j) => w + (flexSum > 0 ? (extra * cols[j].flex) / flexSum : extra / cols.length));
  }

  const lh = size * 1.18;
  const xs: number[] = []; let acc = b.margin; for (const w of widths) { xs.push(acc); acc += w; }
  const cellLines = (c: Cell, j: number, bold: boolean) => b.wrap(c.text, size, !!c.bold || bold, widths[j] - 2 * padX);
  const rowHeight = (lines: string[][]) => Math.max(...lines.map((l) => l.length)) * lh + 2 * padY;

  const header = () => {
    const lines = cols.map((c, j) => b.wrap(c.header, size, true, widths[j] - 2 * padX));
    const h = rowHeight(lines);
    b.rect(b.margin, b.y - h, avail, h, { fill: o.headFill ?? C.head });
    cols.forEach((c, j) => lines[j].forEach((ln, i) => b.text(ln, xs[j] + padX, b.y - padY - size * 0.95 - i * lh, { size, bold: true, color: C.white, align: c.align, w: widths[j] - 2 * padX })));
    b.y -= h;
  };

  const firstH = rows.length ? rowHeight(rows[0].cells.map((c, j) => cellLines(c, j, false))) : 0;
  b.ensure(rowHeight(cols.map((c, j) => b.wrap(c.header, size, true, widths[j] - 2 * padX))) + firstH);
  header();
  rows.forEach((r, ri) => {
    const lines = r.cells.map((c, j) => cellLines(c, j, false));
    const h = rowHeight(lines);
    if (b.y - h < b.bottom) { b.newPage(); header(); }
    const fill = r.fill ?? (ri % 2 ? C.zebra : undefined);
    if (fill) b.rect(b.margin, b.y - h, avail, h, { fill });
    r.cells.forEach((c, j) => {
      const x0 = xs[j] + padX, w = widths[j] - 2 * padX;
      lines[j].forEach((ln, i) => b.text(ln, x0, b.y - padY - size * 0.95 - i * lh, { size, bold: !!c.bold, color: c.color, align: cols[j].align, w }));
    });
    b.line(b.margin, b.y - h, b.margin + avail, b.y - h, C.rule, 0.4);
    b.y -= h;
  });
  // vertical rules are intentionally omitted: zebra rows and horizontal rules keep dense tables readable
  return { size, widths };
}
