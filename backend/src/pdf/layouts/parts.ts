import { BLUE, Canvas, INK, QUIET, RULE, TextOpts, baseline } from '../canvas';
import { LABELS } from '../labels';

/** School name, page title and one line about the page. The school has no logo field yet, so no space is kept for one. */
export function header(c: Canvas, h: { school: string; title: string; line: string }): void {
  const urdu = c.lang === 'ur' ? 6 : 0;
  c.paragraph(h.school, { size: 18, bold: true, color: BLUE, lineHeight: 24 + urdu });
  c.paragraph(h.title, { size: 32 - urdu, bold: true, lineHeight: 40 + urdu });
  c.paragraph(h.line, { size: 16, lineHeight: 24 + urdu / 2 });
  c.y += 14;
  c.rule(c.y, 3, BLUE);
  c.y += 3;
}

/** "Page 1 of 2" at the bottom, only on documents that run over one page. */
export function pageNumbers(c: Canvas): void {
  if (c.pages.length < 2) return;
  c.pages.forEach((ops, n) => c.text(LABELS[c.lang].page(n + 1, c.pages.length), c.margin, c.page.h - c.margin + 8, c.width, { size: 12, color: QUIET, align: 'end' }, ops));
}

export interface Col { head: string; share: number }
export interface Cell { text: string; bold?: boolean; color?: TextOpts['color'] }
export interface TableOpts { size: number; padX: number; padY: number; lineHeight: number }

/**
 * The printed table: heavy rule on top, bold head, thin rules between rows, bold total row. The first column starts at the start
 * side and wraps; the others are aligned to the end side. The head repeats on a new page.
 */
export function table(c: Canvas, cols: Col[], rows: Cell[][], o: TableOpts & { total?: Cell[] }): void {
  const all = [...rows, ...(o.total ? [o.total] : [])];
  // Narrowest width of each column: its longest heading word and, except for names, its longest value on one line.
  const longestWord = (t: string, size: number) => Math.max(...t.split(' ').map((w) => c.measure(w, size, true)));
  const needs = (size: number) => cols.map((x, j) => Math.max(longestWord(x.head, size), ...all.map((r) => (j === 0 ? Math.max(longestWord(r[j].text, size), Math.min(c.measure(r[j].text, size, true), c.width * 0.18)) : c.measure(r[j].text, size, true)))) + 2 * o.padX);
  const add = (v: number[]) => v.reduce((a, w) => a + w, 0);
  // One size for the whole table, reduced only as far as the columns need.
  let size = o.size, min = needs(size);
  while (add(min) > c.width && size > o.size * 0.6) { size -= 0.5; min = needs(size); }
  const shares = add(cols.map((x) => x.share));
  let ws = cols.map((x) => (c.width * x.share) / shares);
  if (ws.some((w, j) => w < min[j])) {
    // The planned shares are too tight somewhere: give every column what it needs and most of the rest to the names.
    const extra = c.width - add(min);
    ws = extra >= 0 ? min.map((w, j) => (j === 0 ? w + extra * 0.8 : w + (extra * 0.2) / (cols.length - 1))) : min.map((w) => (w * c.width) / add(min));
  }
  const xs = ws.map((_, j) => c.margin + add(ws.slice(0, j)));

  const layout = (cells: Cell[], allBold: boolean) => cells.map((cell, j) => {
    const w = ws[j] - 2 * o.padX, bold = allBold || j === 0 || !!cell.bold;
    return { ...cell, bold, size, w, lines: c.wrap(cell.text, size, bold, w + 0.01) };
  });
  const height = (cells: ReturnType<typeof layout>) => Math.max(...cells.map((x) => x.lines.length)) * o.lineHeight + 2 * o.padY;
  const draw = (cells: ReturnType<typeof layout>, h: number) => {
    cells.forEach((cell, j) => cell.lines.forEach((ln, n) => c.text(ln, xs[j] + o.padX, c.y + o.padY + n * o.lineHeight + baseline(o.lineHeight, cell.size), cell.w, { size: cell.size, bold: cell.bold, color: cell.color, align: j === 0 ? 'start' : 'end' })));
    c.y += h;
  };
  const head = layout(cols.map((x) => ({ text: x.head })), true);
  const headH = height(head) + 3.5;
  const drawHead = () => { c.rule(c.y, 2, INK); c.y += 2; draw(head, height(head)); c.rule(c.y, 1.5, INK); c.y += 1.5; };

  const body = rows.map((r) => layout(r, false)), total = o.total && layout(o.total, true);
  if (!c.fits(headH + (body.length ? height(body[0]) : 0))) c.newPage();
  drawHead();
  body.forEach((cells, n) => {
    const h = height(cells) + 1;
    // the last row stays with the total row
    if (!c.fits(h + (total && n === body.length - 1 ? height(total) + 2 : 0))) { c.newPage(); drawHead(); }
    draw(cells, h - 1); c.rule(c.y, 1, RULE); c.y += 1;
  });
  if (total) { draw(total, height(total)); c.rule(c.y, 2, INK); c.y += 2; }
}
