import { PDFDocument, rgb } from 'pdf-lib';
import type { DocModel } from './reports-pdf.model';
import type { PdfFonts } from './reports-pdf.fonts';

/** Draws a layout model. Contains no layout decisions. */
export async function renderModel(doc: PDFDocument, fonts: PdfFonts, model: DocModel): Promise<Buffer> {
  doc.setTitle(fonts.clean(model.title));
  doc.setProducer('School Management System');
  doc.setCreator('School Management System');
  // embed the Urdu font only when some text needs it, so Latin-only reports stay byte-for-byte as before
  for (const bold of [false, true]) {
    if (model.pages.some((pm) => pm.ops.some((op) => op.k === 'text' && op.bold === bold && fonts.text.hasArabic(op.text)))) await fonts.text.ensureArabic(bold);
  }
  for (const pm of model.pages) {
    const page = doc.addPage([pm.width, pm.height]);
    for (const op of pm.ops) {
      if (op.k === 'text') fonts.text.draw(page, op.text, { x: op.x, y: op.y, size: op.size, bold: op.bold, color: rgb(...op.color) });
      else if (op.k === 'rect') page.drawRectangle({ x: op.x, y: op.y, width: op.w, height: op.h, color: op.fill ? rgb(...op.fill) : undefined, borderColor: op.stroke ? rgb(...op.stroke) : undefined, borderWidth: op.stroke ? op.lw ?? 0.5 : 0 });
      else page.drawLine({ start: { x: op.x1, y: op.y1 }, end: { x: op.x2, y: op.y2 }, color: rgb(...op.color), thickness: op.lw });
    }
  }
  return Buffer.from(await doc.save());
}
