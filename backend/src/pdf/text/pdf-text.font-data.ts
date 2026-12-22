import { readFileSync } from 'fs';
import { inflateSync } from 'zlib';
import { dirname, join } from 'path';
import * as fontkit from '@pdf-lib/fontkit';

/**
 * Noto Naskh Arabic (Regular 400 and Bold 700), taken from the npm package @fontsource/noto-naskh-arabic.
 * Licence: SIL Open Font License 1.1, which allows embedding the font (and subsets of it) in documents.
 * The woff files are the "arabic" subset: Arabic, Urdu (incl. ٹ ڈ ڑ ں ے ہ ھ ی ک گ), Persian, Arabic-Indic digits
 * and the Arabic punctuation. They carry no Latin letters or ASCII digits, so those stay in Helvetica.
 * Naskh is chosen because its joining and mark positioning are fully covered by GSUB/GPOS; Nastaliq is not supported.
 * Bytes are read once per process and cached.
 */
export type FontWeight = 400 | 700;

export interface MeasureFont {
  unitsPerEm: number;
  layout(text: string): { advanceWidth: number; glyphs: { id: number; codePoints: number[] }[]; positions: { xAdvance: number; xOffset: number; yOffset: number }[] };
  hasGlyphForCodePoint(cp: number): boolean;
  numGlyphs: number;
  getGlyph(id: number): unknown;
  postscriptName: string;
}

/** WOFF 1.0 is only zlib-wrapped sfnt tables: unwrap it to a plain TrueType file, which pdf-lib/fontkit subset reliably. */
export function woffToSfnt(woff: Buffer): Uint8Array {
  if (woff.toString('latin1', 0, 4) !== 'wOFF') return new Uint8Array(woff); // already sfnt
  const flavor = woff.readUInt32BE(4), numTables = woff.readUInt16BE(12);
  const dirLen = 12 + 16 * numTables;
  const tables: { tag: string; data: Buffer; checksum: number }[] = [];
  for (let i = 0; i < numTables; i++) {
    const o = 44 + i * 20;
    const offset = woff.readUInt32BE(o + 4), compLen = woff.readUInt32BE(o + 8), origLen = woff.readUInt32BE(o + 12);
    const raw = woff.subarray(offset, offset + compLen);
    tables.push({ tag: woff.toString('latin1', o, o + 4), data: compLen < origLen ? inflateSync(raw) : Buffer.from(raw), checksum: woff.readUInt32BE(o + 16) });
  }
  let size = dirLen;
  for (const t of tables) size += (t.data.length + 3) & ~3;
  const out = Buffer.alloc(size);
  out.writeUInt32BE(flavor, 0); out.writeUInt16BE(numTables, 4);
  const pow = Math.floor(Math.log2(numTables));
  out.writeUInt16BE((1 << pow) * 16, 6); out.writeUInt16BE(pow, 8); out.writeUInt16BE(numTables * 16 - (1 << pow) * 16, 10);
  let pos = dirLen;
  tables.forEach((t, i) => { // woff table directory is already sorted by tag, as sfnt requires
    const o = 12 + i * 16;
    out.write(t.tag, o, 'latin1'); out.writeUInt32BE(t.checksum, o + 4); out.writeUInt32BE(pos, o + 8); out.writeUInt32BE(t.data.length, o + 12);
    t.data.copy(out, pos); pos += (t.data.length + 3) & ~3;
  });
  return new Uint8Array(out);
}

const bytesCache = new Map<FontWeight, Uint8Array>();
const faceCache = new Map<FontWeight, MeasureFont>();
const glyphCache = new Map<FontWeight, unknown[]>();

export function arabicFontBytes(weight: FontWeight): Uint8Array {
  let b = bytesCache.get(weight);
  if (!b) {
    const dir = join(dirname(require.resolve('@fontsource/noto-naskh-arabic/package.json')), 'files');
    b = woffToSfnt(readFileSync(join(dir, `noto-naskh-arabic-arabic-${weight}-normal.woff`)));
    bytesCache.set(weight, b);
  }
  return b;
}

const parse = (weight: FontWeight): MeasureFont => {
  const mod = fontkit as unknown as { default?: { create: (b: Uint8Array) => MeasureFont }; create?: (b: Uint8Array) => MeasureFont };
  return (mod.default ?? mod).create!(arabicFontBytes(weight));
};

/** Parsed fontkit face, shared by all documents; used for synchronous measuring and shaping. Never call getGlyph() on it, see allGlyphs. */
export function arabicFace(weight: FontWeight): MeasureFont {
  let f = faceCache.get(weight);
  if (!f) { f = parse(weight); faceCache.set(weight, f); }
  return f;
}

/**
 * Every glyph of the font, from a separate parse. fontkit caches a glyph together with the character it was first asked for, and
 * the Arabic shaper reads that character; listing glyphs by number on the shared face would leave letters unjoined in every
 * document made afterwards.
 */
export function allGlyphs(weight: FontWeight): unknown[] {
  let g = glyphCache.get(weight);
  if (!g) { const f = parse(weight); g = Array.from({ length: f.numGlyphs }, (_, i) => f.getGlyph(i)); glyphCache.set(weight, g); }
  return g;
}
