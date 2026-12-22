import bidiFactory from 'bidi-js';
import { isArabicScript, isIsolate } from './pdf-text.sanitise';

const bidi = bidiFactory();

/** 'ar' = Arabic-script letters/marks (Naskh font), 'ad' = Arabic-Indic digits (Naskh font), 'lat' = everything else (Helvetica). */
export type RunKind = 'ar' | 'ad' | 'lat';
export interface Run { text: string; kind: RunKind; level: number }

const isArabicDigit = (cp: number) => (cp >= 0x0660 && cp <= 0x0669) || (cp >= 0x06f0 && cp <= 0x06f9);
const isJoinControl = (cp: number) => cp === 0x200c || cp === 0x200d;

/** Base direction of a paragraph by the first strong character (UBA rules P2/P3). */
export function isRtlText(text: string): boolean {
  if (!text) return false;
  const levels = bidi.getEmbeddingLevels(text);
  return levels.paragraphs[0]?.level === 1;
}

/**
 * Splits `text` into runs in VISUAL (left to right) order. Each run is drawn with one font.
 * Arabic-kind runs at an odd level keep logical order: the font's GSUB shaper (fontkit) joins the letters and
 * emits glyphs right-to-left itself. Other odd-level runs (punctuation in Helvetica) are reversed here;
 * Arabic-Indic digit runs are pre-reversed because fontkit would otherwise flip them.
 */
export function visualRuns(text: string, baseRtl?: boolean): Run[] {
  if (!text) return [];
  const levels = bidi.getEmbeddingLevels(text, baseRtl === undefined ? undefined : baseRtl ? 'rtl' : 'ltr');
  const mirrored = bidi.getMirroredCharactersMap(text, levels.levels);
  // Work per code point (levels index UTF-16 units; astral chars cannot be drawn anyway and are '?' after sanitising).
  const items: { ch: string; level: number; kind: RunKind }[] = [];
  let idx = 0, prevKind: RunKind = 'lat';
  for (const ch0 of text) {
    const level = levels.levels[idx];
    const ch = mirrored.get(idx) ?? ch0;
    idx += ch0.length;
    if (isIsolate(ch0)) continue; // it has done its work in the level calculation and is never drawn
    const cp = ch0.codePointAt(0)!;
    let kind: RunKind;
    if (isArabicDigit(cp)) kind = 'ad';
    else if (isArabicScript(cp) || isJoinControl(cp)) kind = 'ar';
    else if (cp === 0x20 && level % 2 === 1 && prevKind === 'ar') kind = 'ar'; // spaces between Arabic words stay in the run
    else kind = 'lat';
    items.push({ ch, level, kind });
    prevKind = kind;
  }
  // a trailing space on an Arabic run must not stay there unless an Arabic char follows; harmless either way
  const runs: Run[] = [];
  for (const it of items) {
    const last = runs[runs.length - 1];
    if (last && last.level === it.level && last.kind === it.kind) last.text += it.ch;
    else runs.push({ text: it.ch, kind: it.kind, level: it.level });
  }
  if (!runs.length) return [];
  // L2: from the highest level down to the lowest odd level, reverse every maximal sequence at that level or higher
  const max = Math.max(...runs.map((r) => r.level));
  const lowestOdd = Math.min(...runs.map((r) => r.level).filter((l) => l % 2 === 1), Infinity);
  let order = runs.slice();
  for (let lv = max; lv >= lowestOdd && lv >= 1; lv--) {
    const out: Run[] = [];
    for (let i = 0; i < order.length;) {
      if (order[i].level < lv) { out.push(order[i++]); continue; }
      let j = i; while (j < order.length && order[j].level >= lv) j++;
      out.push(...order.slice(i, j).reverse());
      i = j;
    }
    order = out;
  }
  // content of the runs themselves
  return order.map((r) => {
    const odd = r.level % 2 === 1;
    if (r.kind === 'ad') return { ...r, text: odd ? r.text : [...r.text].reverse().join('') }; // fontkit flips Arabic-script digits
    if (r.kind === 'lat' && odd) return { ...r, text: [...r.text].reverse().join('') };
    return r;
  });
}

/** Debug/test view: the runs as one string in visual order, Arabic runs reversed to match what the eye sees (unshaped). */
export function toVisualString(text: string, baseRtl?: boolean): string {
  return visualRuns(text, baseRtl).map((r) => (r.kind === 'ar' && r.level % 2 === 1 ? [...r.text].reverse().join('') : r.kind === 'ad' ? [...r.text].reverse().join('') : r.text)).join('');
}
