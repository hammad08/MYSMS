import { PDFDocument, PDFDict, PDFName } from 'pdf-lib';
import { hasArabicScript, isolate, keepNumberOrder, sanitiseForPdf } from './pdf-text.sanitise';
import { toVisualString, visualRuns, isRtlText } from './pdf-text.bidi';
import { PdfTextFonts } from './pdf-text.fonts';
import { arabicFace, woffToSfnt } from './pdf-text.font-data';

const AYESHA = 'عائشہ محمد خان';
const base = (n: string) => n.replace(/^[A-Z]{6}\+/, '');

async function fonts() { const doc = await PDFDocument.create(); return { doc, f: await PdfTextFonts.load(doc) }; }
/** BaseFont names of every font object in the saved PDF. */
async function fontNames(bytes: Uint8Array): Promise<string[]> {
  const doc = await PDFDocument.load(bytes);
  const out: string[] = [];
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFDict) { const b = obj.get(PDFName.of('BaseFont')); if (b instanceof PDFName) out.push(base(b.decodeText())); }
  }
  return out;
}

describe('sanitiseForPdf with Arabic script', () => {
  it('keeps Urdu letters, digits and the joiners', () => {
    expect(sanitiseForPdf(AYESHA)).toBe(AYESHA);
    expect(sanitiseForPdf('Ayesha احمد Khan 12')).toBe('Ayesha احمد Khan 12');
    expect(sanitiseForPdf('اردو\u200cپاک')).toBe('اردو\u200cپاک');
    expect(sanitiseForPdf('۱۲۳ ١٢٣')).toBe('۱۲۳ ١٢٣');
  });
  it('strips control and bidi-control characters, still replaces unsupported symbols', () => {
    expect(sanitiseForPdf('ا\u0000ب\nج\t\u202Eد\u200F\u2066e')).toBe('ا ب ج دe');
    expect(sanitiseForPdf('ab \u{1F600} \u4E2D')).toBe('ab ?');
    expect(sanitiseForPdf('Eid Mubarak \u{1F319}\uFE0F \u2013 \u201cschool\u2019s closed\u201d\u2026 5 #1 \u00a9')).toBe('Eid Mubarak - "school\'s closed"... 5 #1 \u00a9');
    expect(sanitiseForPdf('Zoe\u0007')).toBe('Zoe');
  });
  it('never throws', () => {
    expect(sanitiseForPdf(null)).toBe('');
    expect(sanitiseForPdf({ toString() { throw new Error('x'); } })).toBe('');
    expect(sanitiseForPdf('x', () => { throw new Error('boom'); })).toBe('?');
    expect(sanitiseForPdf('\uD800 lone')).toBe('? lone');
  });
  it('detects Arabic script', () => { expect(hasArabicScript('abc')).toBe(false); expect(hasArabicScript('abc ب')).toBe(true); });
});

describe('font data', () => {
  it('is OFL Noto Naskh Arabic as plain sfnt with Urdu glyphs, cached', () => {
    const a = arabicFace(400);
    expect(a.postscriptName).toBe('NotoNaskhArabic-Regular');
    for (const ch of 'ٹڈڑںےہھیکگ') expect(a.hasGlyphForCodePoint(ch.codePointAt(0)!)).toBe(true);
    expect(arabicFace(400)).toBe(a);
    expect(arabicFace(700).postscriptName).toBe('NotoNaskhArabic-Bold');
    expect(woffToSfnt(Buffer.from('OTTO....'))).toBeInstanceOf(Uint8Array);
  });
});

describe('bidi and shaping', () => {
  it('Urdu: shaped glyph ids differ from logical code points and width is positive', async () => {
    const { f } = await fonts();
    const face = arabicFace(400);
    const glyphs = face.layout(AYESHA).glyphs;
    expect(glyphs.length).toBeGreaterThan(5);
    // contextual (initial/medial/final) forms are used: some glyph does not map to a cmap code point of the input
    const cmapIds = [...AYESHA].map((c) => (face as unknown as { glyphForCodePoint(cp: number): { id: number } }).glyphForCodePoint(c.codePointAt(0)!).id);
    expect(glyphs.map((g) => g.id)).not.toEqual(cmapIds);
    expect(f.width(AYESHA, 12, true)).toBeGreaterThan(0);
    expect(f.width(AYESHA, 12)).toBeGreaterThan(0);
    // visual order differs from logical order
    expect(toVisualString(AYESHA)).not.toBe(AYESHA);
    expect(toVisualString('اب')).toBe('با');
  });
  it('mixed text: Latin and digit runs stay left-to-right inside Urdu, base direction from first strong', () => {
    expect(isRtlText('Ayesha احمد Khan 12')).toBe(false);
    expect(isRtlText('احمد Khan')).toBe(true);
    // LTR paragraph: Ayesha [احمد] Khan 12
    expect(visualRuns('Ayesha احمد Khan 12').map((r) => r.text)).toEqual(['Ayesha ', 'احمد', ' Khan 12']);
    // RTL paragraph "احمد Khan 12 علی": visual left-to-right = [علی] [Khan 12] [احمد]
    expect(visualRuns('احمد Khan 12 علی').map((r) => r.text.trim()).filter(Boolean)).toEqual(['علی', 'Khan 12', 'احمد']);
    // unshaped visual string: Arabic runs reversed letter by letter, Latin and digits untouched
    expect(toVisualString('احمد Khan 12 علی')).toBe('یلع Khan 12 دمحا');
  });
  it('digits inside Urdu keep their order, brackets mirror', () => {
    expect(toVisualString('کلاس 12')).toBe('12 سالک'); // first logical word at the right, number to its left, digits not reversed
    expect(toVisualString('(الف) 5').includes('5')).toBe(true);
    const paren = visualRuns('الف (ب)').map((r) => r.text).join('');
    expect(paren).toContain(')');
    expect(toVisualString('۱۲۳')).toBe('۱۲۳');
  });
  it('an isolated class name keeps its order inside an Urdu sentence', async () => {
    const { f } = await fonts();
    const line = f.clean(`جماعت ${isolate('5-A')}، سیشن ${isolate('2026-27')}`);
    expect(toVisualString(line)).toBe('2026-27 نشیس ،5-A تعامج');
    expect(f.clean(isolate('5-A'))).toBe('5-A'); // no Arabic script, so no marks are left for Helvetica
    expect(sanitiseForPdf(isolate('5-A'))).toBe('5-A');
    expect(f.width(isolate('5-A'), 10)).toBe(f.width('5-A', 10)); // one word of a wrapped Urdu line
  });
  it('phone numbers and dates typed after Urdu words keep their order; a page range follows the Urdu reading', async () => {
    const { f } = await fonts();
    const shown = (t: string) => toVisualString(f.clean(keepNumberOrder(t)));
    for (const n of ['0300-1234567', '0300 1234567', '0300 123 4567', '+92 300 1234567', '+92-300-1234567', '021-34567890', '22-12-2026', '35202-1234567-1', '۰۳۰۰-۱۲۳۴۵۶۷']) expect(shown(`فون ${n} پر`)).toContain(n);
    expect(shown('فون 0300-1234567، 0321-7654321')).toMatch(/0321-7654321.*0300-1234567/);
    expect(shown('فون 0300 1234567 0321 7654321')).toMatch(/0321 7654321 0300 1234567/);
    expect(keepNumberOrder('صفحہ 24-25')).toBe('صفحہ 24-25');
    expect(keepNumberOrder('سوال 11 12 13 14 15')).toBe('سوال 11 12 13 14 15');
    expect(f.clean(keepNumberOrder('Call 0300-1234567'))).toBe('Call 0300-1234567');
  });
  it('Latin-only text is one Helvetica run with the unchanged width', async () => {
    const { doc, f } = await fonts();
    expect(f.runs('Ayesha Khan 12')).toEqual([{ text: 'Ayesha Khan 12', kind: 'lat', level: 0 }]);
    expect(f.width('Ayesha Khan 12', 10, false)).toBe(f.regular.widthOfTextAtSize('Ayesha Khan 12', 10));
    expect(f.width('Ayesha Khan 12', 10, true)).toBe(f.bold.widthOfTextAtSize('Ayesha Khan 12', 10));
    expect(f.isRtl('Ayesha Khan')).toBe(false);
    await doc.save(); // no second font embedded
    expect((await fontNames(await doc.save())).some((n) => n.includes('Noto'))).toBe(false);
  });
  it('mixed width is the sum of its runs', async () => {
    const { f } = await fonts();
    const w = f.width('Ayesha احمد Khan 12', 10);
    expect(w).toBeGreaterThan(f.width('Ayesha  Khan 12', 10));
  });
});

describe('PDF with Urdu', () => {
  it('draws without throwing and embeds the Naskh font by name', async () => {
    const { doc, f } = await fonts();
    await f.ensureArabic();
    const page = doc.addPage([300, 100]);
    f.draw(page, AYESHA, { x: 10, y: 60, size: 14, bold: true });
    f.draw(page, 'Ayesha احمد Khan 12', { x: 10, y: 30, size: 12 });
    f.drawAligned(page, 'بلال احمد', { x: 10, y: 10, w: 280, size: 12 });
    const bytes = await doc.save();
    expect(Buffer.from(bytes).subarray(0, 5).toString()).toBe('%PDF-');
    const names = await fontNames(bytes);
    expect(names.some((n) => n.startsWith('NotoNaskhArabic-Bold'))).toBe(true);
    expect(names.some((n) => n.startsWith('NotoNaskhArabic-Regular'))).toBe(true);
  });
  it('refuses nothing silently: drawing Arabic before ensureArabic raises a clear error', async () => {
    const { doc, f } = await fonts();
    expect(() => f.draw(doc.addPage(), 'اب', { x: 0, y: 0, size: 10 })).toThrow(/ensureArabic/);
  });
  it('right-aligns RTL text in auto mode', async () => {
    const { doc, f } = await fonts();
    await f.ensureArabic();
    const page = doc.addPage();
    const spy = jest.spyOn(f, 'draw');
    f.drawAligned(page, 'اردو', { x: 10, y: 0, w: 200, size: 12 });
    const x = spy.mock.calls[0][2].x;
    expect(x + f.width('اردو', 12)).toBeCloseTo(210, 3);
  });
  it('keeps letters joined in every document after the first one that embedded the font', async () => {
    const words = ['محترم', 'جماعت', 'چھٹیاں', 'نتیجہ'];
    const ids = () => words.map((w) => arabicFace(400).layout(w).glyphs.map((g) => g.id));
    const { f } = await fonts();
    await f.ensureArabic();
    const got = ids();
    // glyph ids as HarfBuzz shapes the same words with this font (uni0645, uni0631.fina, two dots, uni066E.medi.wide, uni062D.medi, uni0645.init)
    expect(got[0]).toEqual([72, 29, 263, 18, 24, 77]);
    expect(got[2]).toEqual([78, 9, 294, 18, 288, 18, 92, 300, 25]);
    const again = await fonts();
    await again.f.ensureArabic();
    expect(ids()).toEqual(got);
  });
  it('puts the dots where the font says, not beside the letter', async () => {
    const { doc, f } = await fonts();
    await f.ensureArabic(false);
    const page = doc.addPage([300, 100]);
    const ops: string[] = [];
    jest.spyOn(page, 'pushOperators').mockImplementation((...o) => { ops.push(...o.map(String)); });
    f.draw(page, 'جماعت', { x: 10, y: 50, size: 1000 });
    const at = ops.filter((o) => o.endsWith(' Tm')).map((o) => o.split(' ').slice(4, 6).map(Number));
    expect(at).toHaveLength(7);
    expect(at[0]).toEqual([239, -384]); // two dots of the last letter: 229 right and 434 down from (10, 50), as HarfBuzz places them
    expect(at[1]).toEqual([10, 50]);
  });
});
