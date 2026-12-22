/**
 * The single choke point for every string that reaches a PDF page.
 * - control characters and line breaks become spaces
 * - bidi control characters (LRM, RLM, embeddings, isolates) and BOM are removed; the layout code
 *   runs its own bidi pass and must not see stray marks
 * - characters the active fonts cannot draw become '?'
 * - never throws, whatever the input
 */
export type CanEncode = (codePoint: number) => boolean;

/** Arabic-script blocks: Arabic, Supplement, Extended-A, Presentation Forms A and B. */
export const isArabicScript = (cp: number) =>
  (cp >= 0x0600 && cp <= 0x06ff) || (cp >= 0x0750 && cp <= 0x077f) || (cp >= 0x08a0 && cp <= 0x08ff) ||
  (cp >= 0xfb50 && cp <= 0xfdff) || (cp >= 0xfe70 && cp <= 0xfeff);

/** True when the text holds at least one Arabic-script (Urdu, Arabic, Persian...) character. */
export function hasArabicScript(text: string): boolean {
  for (const ch of text) if (isArabicScript(ch.codePointAt(0)!)) return true;
  return false;
}

/** Printable ASCII, Latin-1 and the Arabic-script blocks (the second font is chosen per run later). */
export const latin1: CanEncode = (cp) => (cp >= 0x20 && cp <= 0x7e) || (cp >= 0xa0 && cp <= 0xff);
export const latinOrArabic: CanEncode = (cp) => latin1(cp) || isArabicScript(cp) || cp === 0x200c || cp === 0x200d;

const isBidiControl = (cp: number) => cp === 0x200e || cp === 0x200f || cp === 0x061c || (cp >= 0x202a && cp <= 0x202e) || (cp >= 0x2066 && cp <= 0x2069) || cp === 0xfeff;

export function sanitiseForPdf(input: unknown, canEncode: CanEncode = latinOrArabic): string {
  let s: string;
  try { s = input === null || input === undefined ? '' : String(input); } catch { return ''; }
  let out = '';
  for (const ch of s) { // iterates by code point, so an astral character becomes exactly one '?'
    const cp = ch.codePointAt(0)!;
    if (cp === 0x09 || cp === 0x0a || cp === 0x0d || cp === 0x0b || cp === 0x0c || cp === 0x2028 || cp === 0x2029) out += ' ';
    else if (cp < 0x20 || cp === 0x7f || (cp >= 0x80 && cp < 0xa0)) out += ' ';
    else if (isBidiControl(cp)) continue;
    else {
      let ok = false;
      try { ok = canEncode(cp); } catch { ok = false; }
      out += ok ? ch : '?';
    }
  }
  return out.replace(/ {2,}/g, ' ').trim();
}
