import { PDFDocument, rgb } from 'pdf-lib';
import type { PdfLang } from './labels';
import { PdfTextFonts, withoutIsolates } from './text';

export type Rgb = readonly [number, number, number];
const hex = (h: string): Rgb => [1, 3, 5].map((k) => parseInt(h.slice(k, k + 2), 16) / 255) as unknown as Rgb;
/** Colours of the approved printed pages. */
export const INK = hex('#17224A'), BLUE = hex('#2A3F9D'), QUIET = hex('#566080'), RULE = hex('#9AA5C0'), LIGHT_BLUE = hex('#E9EDFB'), RED = hex('#B3203A'), LIGHT_RED = hex('#FCE9EC');

/** The approved pages are drawn at 96 dpi (A4 = 794 x 1123); layouts use those units from the top edge, start side first. */
export const PORTRAIT = { w: 794, h: 1123 }, LANDSCAPE = { w: 1123, h: 794 };
const PT = 0.75;

export type Op =
  | { k: 'text'; x: number; y: number; text: string; size: number; bold: boolean; color: Rgb }
  | { k: 'rect'; x: number; y: number; w: number; h: number; color: Rgb };

export interface TextOpts {
  size: number; bold?: boolean; color?: Rgb;
  /** 'start' is left in English and right in Urdu. 'auto' follows the direction of the text itself (typed homework, notices). */
  align?: 'start' | 'end' | 'center' | 'auto';
}

/**
 * Pages of positioned drawing operations. Coordinates are logical: x counts from the start side, so one layout serves both
 * languages and an Urdu page is the mirror image of the English one. Every string is sanitised on the way in.
 */
export class Canvas {
  readonly pages: Op[][] = [[]];
  /** Current distance from the top of the page. */
  y: number;

  constructor(readonly fonts: PdfTextFonts, readonly lang: PdfLang, readonly page: { w: number; h: number }, readonly margin: number, private readonly footerH = 0) { this.y = margin; }

  get width(): number { return this.page.w - 2 * this.margin; }
  get bottom(): number { return this.page.h - this.margin - this.footerH; }
  private get ops(): Op[] { return this.pages[this.pages.length - 1]; }

  newPage(): void { this.pages.push([]); this.y = this.margin; }
  fits(h: number): boolean { return this.y + h <= this.bottom; }
  measure(text: unknown, size: number, bold = false): number { return this.fonts.width(this.fonts.clean(text), size, bold); }

  /** One line inside the box [x, x + w]; `base` is the baseline measured from the top of the page. */
  text(value: unknown, x: number, base: number, w: number, o: TextOpts, page = this.ops): void {
    const text = this.fonts.clean(value);
    if (!text) return;
    const bold = !!o.bold, rtl = this.lang === 'ur', left = rtl ? this.page.w - x - w : x;
    const tw = this.fonts.width(text, o.size, bold);
    const align = o.align ?? 'start';
    const toRight = align === 'auto' ? this.fonts.isRtl(text) : (align === 'end') !== rtl;
    page.push({ k: 'text', x: align === 'center' ? left + (w - tw) / 2 : toRight ? left + w - tw : left, y: base, text, size: o.size, bold, color: o.color ?? INK });
  }

  rect(x: number, y: number, w: number, h: number, color: Rgb): void {
    this.ops.push({ k: 'rect', x: this.lang === 'ur' ? this.page.w - x - w : x, y, w, h, color });
  }
  /** For drawings that must never be mirrored, such as a QR code: x counts from the left edge in both languages. */
  rectAt(left: number, y: number, w: number, h: number, color: Rgb): void { this.ops.push({ k: 'rect', x: left, y, w, h, color }); }
  rule(y: number, h: number, color: Rgb, x = this.margin, w = this.width): void { this.rect(x, y, w, h, color); }

  /** Greedy word wrap; a word wider than the line is broken by characters. Nothing is ever cut off. */
  wrap(value: unknown, size: number, bold: boolean, w: number): string[] {
    const text = this.fonts.clean(value);
    const lines: string[] = [];
    let line = '';
    const push = () => { if (line) lines.push(line); line = ''; };
    for (const word of text.split(' ')) {
      const trial = line ? `${line} ${word}` : word;
      if (this.fonts.width(trial, size, bold) <= w) { line = trial; continue; }
      push();
      for (const ch of word) {
        if (line && this.fonts.width(line + ch, size, bold) > w) push();
        line += ch;
      }
    }
    push();
    return lines.length ? lines : [''];
  }

  /** Wrapped text starting at the current y; moves y down and breaks the page between lines when needed. */
  paragraph(value: unknown, o: TextOpts & { lineHeight: number }, x = this.margin, w = this.width): void {
    // A wrapped line can lose the letters that decide the direction, so the whole paragraph decides once.
    const align = o.align === 'auto' ? (this.fonts.isRtl(this.fonts.clean(value)) === (this.lang === 'ur') ? 'start' : 'end') : o.align;
    for (const ln of this.wrap(value, o.size, !!o.bold, w)) {
      if (!this.fits(o.lineHeight)) this.newPage();
      this.text(ln, x, this.y + baseline(o.lineHeight, o.size), w, { ...o, align });
      this.y += o.lineHeight;
    }
  }

  async save(title: string): Promise<Buffer> {
    const doc = await PDFDocument.create();
    const fonts = await PdfTextFonts.load(doc);
    doc.setTitle(withoutIsolates(fonts.clean(title)));
    doc.setLanguage(this.lang === 'ur' ? 'ur-PK' : 'en');
    doc.setProducer('School Management System');
    doc.setCreator('School Management System');
    // Embed the Urdu font only in the weights some text needs: an English page without Urdu names stays a few kilobytes.
    for (const bold of [false, true]) if (this.pages.some((p) => p.some((op) => op.k === 'text' && op.bold === bold && fonts.hasArabic(op.text)))) await fonts.ensureArabic(bold);
    for (const ops of this.pages) {
      const page = doc.addPage([this.page.w * PT, this.page.h * PT]);
      for (const op of ops) {
        if (op.k === 'text') fonts.draw(page, op.text, { x: op.x * PT, y: (this.page.h - op.y) * PT, size: op.size * PT, bold: op.bold, color: rgb(...op.color) });
        else page.drawRectangle({ x: op.x * PT, y: (this.page.h - op.y - op.h) * PT, width: op.w * PT, height: op.h * PT, color: rgb(...op.color) });
      }
    }
    return Buffer.from(await doc.save());
  }
}

/** Baseline of text of `size` centred in a line of height `h`. */
export const baseline = (h: number, size: number): number => h / 2 + size * 0.36;

/** A fonts object for measuring only; save() embeds into its own document. Parsed fonts are cached, so this is cheap. */
export const measuringFonts = async (): Promise<PdfTextFonts> => PdfTextFonts.load(await PDFDocument.create());
