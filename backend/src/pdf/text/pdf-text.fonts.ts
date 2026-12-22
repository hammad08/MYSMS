import { PDFDocument, PDFFont, PDFHexString, PDFName, PDFOperator, PDFPage, RGB, StandardFonts, beginText, endText, popGraphicsState, pushGraphicsState, setFillingRgbColor, setFontAndSize, setTextMatrix, showText } from 'pdf-lib';
import * as fontkit from '@pdf-lib/fontkit';
import { allGlyphs, arabicFace, arabicFontBytes, FontWeight } from './pdf-text.font-data';
import { hasArabicScript, isArabicScript, sanitiseForPdf, withoutIsolates } from './pdf-text.sanitise';
import { isRtlText, Run, visualRuns } from './pdf-text.bidi';

export interface DrawOpts { x: number; y: number; size: number; bold?: boolean; color?: RGB }

/**
 * Fonts for one PDFDocument: Helvetica (Latin, exactly as before) plus Noto Naskh Arabic for Arabic-script runs.
 * Strings with no Arabic-script character never touch the second font: same font, same width, same bytes as before.
 */
export class PdfTextFonts {
  private ar = new Map<FontWeight, PDFFont>();
  private constructor(private readonly doc: PDFDocument, readonly regular: PDFFont, readonly bold: PDFFont) {}

  static async load(doc: PDFDocument): Promise<PdfTextFonts> {
    return new PdfTextFonts(doc, await doc.embedFont(StandardFonts.Helvetica), await doc.embedFont(StandardFonts.HelveticaBold));
  }

  private lat(bold: boolean) { return bold ? this.bold : this.regular; }
  private face(bold: boolean) { return arabicFace(bold ? 700 : 400); }

  /** Embeds the Naskh font into the document (once per weight). Call before drawing Arabic-script text. */
  async ensureArabic(bold: boolean | 'both' = 'both'): Promise<void> {
    const weights: FontWeight[] = bold === 'both' ? [400, 700] : [bold ? 700 : 400];
    for (const w of weights) {
      if (this.ar.has(w)) continue;
      this.doc.registerFontkit((fontkit as unknown as { default?: never }).default ?? (fontkit as never));
      // Full font, not a subset: fontkit's TTF subsetter writes broken glyph data for this font (contextual forms vanish).
      const font = await this.doc.embedFont(arabicFontBytes(w), { subset: false });
      this.completeWidths(font, w);
      this.ar.set(w, font);
    }
  }

  /**
   * pdf-lib writes the CID /W width table only for glyphs reachable through the cmap, so shaped forms (initial, medial,
   * final, ligatures) would get the default width. Replace its glyph list with every glyph of the font.
   */
  private completeWidths(font: PDFFont, weight: FontWeight): void {
    const embedder = (font as unknown as { embedder?: { glyphCache?: { access(): unknown[] } } }).embedder;
    if (!embedder || !('glyphCache' in embedder)) return;
    const all = allGlyphs(weight);
    embedder.glyphCache = { access: () => all };
  }

  /** True when a character can be drawn: Latin-1 via Helvetica, Arabic script via Naskh. */
  readonly canEncode = (cp: number): boolean => {
    if ((cp >= 0x20 && cp <= 0x7e) || (cp >= 0xa0 && cp <= 0xff)) return this.regular.getCharacterSet().includes(cp) && this.bold.getCharacterSet().includes(cp);
    if (cp === 0x200c || cp === 0x200d) return true;
    if (isArabicScript(cp)) return arabicFace(400).hasGlyphForCodePoint(cp) && arabicFace(700).hasGlyphForCodePoint(cp);
    return false;
  };
  /** Final text for drawing. Isolates written by layout code survive and are consumed by the bidi pass. */
  clean(text: unknown): string { const s = sanitiseForPdf(text, this.canEncode, true); return hasArabicScript(s) ? s : withoutIsolates(s); }
  hasArabic(text: string): boolean { return hasArabicScript(text); }
  /** Base direction is right-to-left (first strong character is Arabic-script/Hebrew). */
  isRtl(text: string): boolean { return hasArabicScript(text) && isRtlText(text); }

  /** Runs in visual order; text without Arabic script is a single Helvetica run. */
  runs(text: string): Run[] {
    return hasArabicScript(text) ? visualRuns(text) : [{ text: withoutIsolates(text), kind: 'lat', level: 0 }];
  }

  private runWidth(r: Run, size: number, bold: boolean): number {
    if (r.kind === 'lat') return this.lat(bold).widthOfTextAtSize(r.text, size);
    const f = this.face(bold);
    return (f.layout(r.text).advanceWidth * size) / f.unitsPerEm;
  }

  /** Width of the text as drawn (shaped Arabic advance widths, Helvetica for Latin). */
  width(text: string, size: number, bold = false): number {
    if (!hasArabicScript(text)) return this.lat(bold).widthOfTextAtSize(withoutIsolates(text), size);
    return this.runs(text).reduce((a, r) => a + this.runWidth(r, size, bold), 0);
  }

  /** Draws one line left-to-right starting at x; Arabic runs are shaped by fontkit and placed in bidi order. */
  draw(page: PDFPage, text: string, o: DrawOpts): void {
    const bold = !!o.bold;
    if (!hasArabicScript(text)) { page.drawText(withoutIsolates(text), { x: o.x, y: o.y, size: o.size, font: this.lat(bold), color: o.color }); return; }
    let x = o.x;
    for (const r of this.runs(text)) {
      if (!r.text) continue;
      const font = r.kind === 'lat' ? this.lat(bold) : this.ar.get(bold ? 700 : 400);
      if (!font) throw new Error('PdfTextFonts.ensureArabic() must be awaited before drawing Arabic-script text');
      if (r.kind === 'lat') page.drawText(r.text, { x, y: o.y, size: o.size, font, color: o.color });
      else this.drawShaped(page, r.text, font, x, o);
      x += this.runWidth(r, o.size, bold);
    }
  }

  /**
   * Places every glyph where the font's GPOS table puts it. In Noto Naskh the dots of ب ن ش and the small ط of ٹ ڈ are separate
   * marks; pdf-lib's drawText ignores their offsets and sets them beside the letter, which changes how a name reads.
   */
  private drawShaped(page: PDFPage, text: string, font: PDFFont, x0: number, o: DrawOpts): void {
    const face = this.face(!!o.bold), k = o.size / face.unitsPerEm;
    const { glyphs, positions } = face.layout(text);
    const key: PDFName = page.node.newFontDictionary(font.name, font.ref);
    const c = o.color ?? { red: 0, green: 0, blue: 0 };
    const ops: PDFOperator[] = [pushGraphicsState(), beginText(), setFillingRgbColor(c.red, c.green, c.blue), setFontAndSize(key, o.size)];
    let x = x0;
    glyphs.forEach((g, i) => {
      const p = positions[i];
      ops.push(setTextMatrix(1, 0, 0, 1, x + p.xOffset * k, o.y + p.yOffset * k), showText(PDFHexString.of(g.id.toString(16).padStart(4, '0'))));
      x += p.xAdvance * k;
    });
    page.pushOperators(...ops, endText(), popGraphicsState());
  }

  /** Draws text inside [x, x+w] with the given alignment. Right-to-left text defaults to right-aligned when align is 'left'/'auto'. */
  drawAligned(page: PDFPage, text: string, o: DrawOpts & { w: number; align?: 'left' | 'right' | 'center' | 'auto' }): void {
    const tw = this.width(text, o.size, !!o.bold);
    let align = o.align ?? 'auto';
    if (align === 'auto') align = this.isRtl(text) ? 'right' : 'left';
    const x = align === 'right' ? o.x + o.w - tw : align === 'center' ? o.x + (o.w - tw) / 2 : o.x;
    this.draw(page, text, { ...o, x });
  }
}
