import { PDFDocument, PDFImage, PDFPage, rgb } from 'pdf-lib';
import { PdfTextFonts } from '../common/pdf-text/pdf-text.fonts';
import { promises as fs } from 'fs';
import { join } from 'path';
import { qrMatrix } from './qr';

const MM = 72 / 25.4;
export const CARD_W = 105 * MM;
export const CARD_H = (297 / 4) * MM; // 4 rows on A4
export const QUIET_MODULES = 4;
const A4: [number, number] = [210 * MM, 297 * MM];

export interface CardData {
  schoolName: string;
  fullName: string;
  classSection: string;
  admissionNo: string;
  qrText: string;
  photo?: Buffer | null;
}

/** Urdu-capable fonts: Helvetica for Latin, Noto Naskh Arabic (SIL OFL) for Arabic-script runs, see src/common/pdf-text. */
type Fonts = PdfTextFonts;

/** Shrink the text down to `minSize` first (Urdu names are wider); only then cut it with '...'. Never overflows maxW. */
function fitText(f: Fonts, raw: string, bold: boolean, size: number, maxW: number, minSize = size * 0.7): { text: string; size: number } {
  const text = f.clean(raw);
  let s = size;
  while (s > minSize && f.width(text, s, bold) > maxW) s = Math.max(minSize, s - 0.5);
  if (f.width(text, s, bold) <= maxW) return { text, size: s };
  const chars = [...text];
  while (chars.length > 1) {
    chars.pop(); // cut the end of the logical string (the left side for Urdu)
    const t = `${chars.join('').trimEnd()}...`;
    if (f.width(t, s, bold) <= maxW) return { text: t, size: s };
  }
  return { text: chars.join(''), size: s };
}

async function embedPhoto(doc: PDFDocument, buf?: Buffer | null): Promise<PDFImage | null> {
  if (!buf) return null;
  try {
    if (buf[0] === 0xff && buf[1] === 0xd8) return await doc.embedJpg(buf);
    if (buf[0] === 0x89 && buf[1] === 0x50) return await doc.embedPng(buf);
  } catch { /* unreadable photo: card is still printed without it */ }
  return null;
}

function drawQr(page: PDFPage, text: string, x: number, y: number, box: number) {
  const m = qrMatrix(text);
  const unit = box / (m.size + QUIET_MODULES * 2);
  page.drawRectangle({ x, y, width: box, height: box, color: rgb(1, 1, 1) }); // white quiet zone
  for (let r = 0; r < m.size; r++) for (let c = 0; c < m.size; c++) {
    if (!m.get(c, r)) continue;
    page.drawRectangle({
      x: x + (c + QUIET_MODULES) * unit, y: y + box - (r + QUIET_MODULES + 1) * unit,
      width: unit + 0.05, height: unit + 0.05, color: rgb(0, 0, 0),
    });
  }
}

/** Draw one ID card into the rectangle whose bottom-left corner is (x, y). */
function drawCard(page: PDFPage, f: Fonts, photo: PDFImage | null, d: CardData, x: number, y: number) {
  const pad = 8 * MM;
  const ink = rgb(0.1, 0.12, 0.16);
  page.drawRectangle({ x: x + 2 * MM, y: y + CARD_H - 15 * MM, width: CARD_W - 4 * MM, height: 11 * MM, color: rgb(0.13, 0.27, 0.55) });
  const school = fitText(f, d.schoolName, true, 12, CARD_W - 2 * pad, 8);
  f.drawAligned(page, school.text, { x: x + pad, w: CARD_W - 2 * pad, align: 'center', y: y + CARD_H - 11.5 * MM, size: school.size, bold: true, color: rgb(1, 1, 1) });

  const top = y + CARD_H - 19 * MM;
  const photoW = 24 * MM, photoH = 30 * MM;
  const px = x + pad, py = top - photoH;
  if (photo) page.drawImage(photo, { x: px, y: py, width: photoW, height: photoH });
  else page.drawRectangle({ x: px, y: py, width: photoW, height: photoH, borderColor: rgb(0.6, 0.6, 0.6), borderWidth: 0.7 });

  const tx = px + photoW + 4 * MM;
  const tw = CARD_W - pad - (tx - x) - 2 * MM;
  const line = (label: string, value: string, dy: number, size = 9) => {
    f.draw(page, label, { x: tx, y: top - dy, size: 6.5, color: rgb(0.4, 0.4, 0.4) });
    const v = fitText(f, value, true, size, tw);
    f.drawAligned(page, v.text, { x: tx, w: tw, y: top - dy - size - 1, size: v.size, bold: true, color: ink }); // Urdu: right-aligned
  };
  // rows are 26pt apart: a label (6.5pt) plus a value line (up to 10pt, taller for Urdu marks) must not touch the next label
  line('NAME', d.fullName, 2, 10);
  line('CLASS / SECTION', d.classSection, 28);
  line('ADMISSION NO', d.admissionNo, 54);

  const box = 26 * MM; // QR with quiet zone included
  drawQr(page, d.qrText, x + CARD_W - pad - box + 2 * MM, y + 4 * MM, box);
  f.draw(page, 'Scan at the gate for attendance', { x: x + pad, y: y + 8 * MM, size: 7, color: rgb(0.35, 0.35, 0.35) });
}

async function setup() {
  const doc = await PDFDocument.create();
  doc.setProducer('School Management System');
  const fonts: Fonts = await PdfTextFonts.load(doc);
  return { doc, fonts };
}

/** Embeds the Urdu font only when some card text needs it. */
async function prepare(fonts: Fonts, cards: CardData[]) {
  if (cards.some((c) => [c.schoolName, c.fullName, c.classSection, c.admissionNo].some((t) => fonts.hasArabic(String(t ?? ''))))) await fonts.ensureArabic(true); // every Urdu value on a card is drawn bold
}

export async function renderSingleCardPdf(card: CardData): Promise<Buffer> {
  const { doc, fonts } = await setup();
  await prepare(fonts, [card]);
  const page = doc.addPage([CARD_W, CARD_H]);
  drawCard(page, fonts, await embedPhoto(doc, card.photo), card, 0, 0);
  page.drawRectangle({ x: 0.5, y: 0.5, width: CARD_W - 1, height: CARD_H - 1, borderColor: rgb(0.5, 0.5, 0.5), borderWidth: 0.5 });
  return Buffer.from(await doc.save());
}

/** A4, 2 columns x 4 rows = 8 cards per page, dashed cut lines on every cell edge. */
export async function renderSheetPdf(cards: CardData[]): Promise<Buffer> {
  const { doc, fonts } = await setup();
  await prepare(fonts, cards);
  const marginX = (A4[0] - 2 * CARD_W) / 2;
  for (let i = 0; i < cards.length; i += 8) {
    const page = doc.addPage(A4);
    const chunk = cards.slice(i, i + 8);
    for (let k = 0; k < chunk.length; k++) {
      const col = k % 2, row = Math.floor(k / 2);
      drawCard(page, fonts, await embedPhoto(doc, chunk[k].photo), chunk[k], marginX + col * CARD_W, A4[1] - (row + 1) * CARD_H);
    }
    const dash = { thickness: 0.4, color: rgb(0.55, 0.55, 0.55), dashArray: [3, 3] };
    for (let c = 0; c <= 2; c++) page.drawLine({ start: { x: marginX + c * CARD_W, y: 0 }, end: { x: marginX + c * CARD_W, y: A4[1] }, ...dash });
    for (let r = 0; r <= 4; r++) page.drawLine({ start: { x: 0, y: r * CARD_H }, end: { x: A4[0], y: r * CARD_H }, ...dash });
  }
  return Buffer.from(await doc.save());
}

/** Reads a student photo the local-disk StorageService wrote (url -> file under UPLOAD_DIR). Other storages: no photo. */
export async function loadLocalPhoto(url?: string | null): Promise<Buffer | null> {
  if (!url) return null;
  const base = (process.env.PUBLIC_BASE_URL ?? `http://localhost:${process.env.PORT ?? 3000}`).replace(/\/$/, '');
  const prefix = `${base}/uploads/`;
  if (!url.startsWith(prefix)) return null;
  const rel = url.slice(prefix.length);
  if (!/^[a-z0-9_-]+\/[a-f0-9]{32}\.[a-z0-9]{2,5}$/.test(rel)) return null;
  try { return await fs.readFile(join(process.env.UPLOAD_DIR ?? join(process.cwd(), 'uploads'), rel)); } catch { return null; }
}
