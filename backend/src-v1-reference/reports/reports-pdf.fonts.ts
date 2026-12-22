import { PDFDocument, PDFFont } from 'pdf-lib';
import { PdfTextFonts } from '../common/pdf-text/pdf-text.fonts';
import { CanEncode, sanitiseForPdf } from './reports-pdf.sanitise';

/** What layout code needs from a font: clean strings and widths. Nothing else about fonts leaks out. */
export interface TextMetrics {
  clean(text: unknown): string;
  width(text: string, size: number, bold?: boolean): number;
  /** Optional: true when the text runs right-to-left, so left-aligned cells can right-align it. */
  isRtl?(text: string): boolean;
}

/**
 * The only place report fonts are chosen and embedded. Latin text uses Helvetica as before; Arabic-script (Urdu) runs use
 * Noto Naskh Arabic (SIL OFL) with GSUB shaping and Unicode bidi ordering, see src/common/pdf-text.
 */
export class PdfFonts implements TextMetrics {
  private constructor(readonly text: PdfTextFonts) {}

  static async load(doc: PDFDocument): Promise<PdfFonts> { return new PdfFonts(await PdfTextFonts.load(doc)); }

  /** Metrics without a document, for layout-only use (tests, measuring). */
  static async standalone(): Promise<PdfFonts> { return PdfFonts.load(await PDFDocument.create()); }

  get regular(): PDFFont { return this.text.regular; }
  get bold(): PDFFont { return this.text.bold; }
  readonly canEncode: CanEncode = (cp) => this.text.canEncode(cp);
  clean(text: unknown): string { return sanitiseForPdf(text, this.canEncode); }
  width(text: string, size: number, bold = false): number { return this.text.width(text, size, bold); }
  isRtl(text: string): boolean { return this.text.isRtl(text); }
  font(bold: boolean): PDFFont { return bold ? this.bold : this.regular; }
}
