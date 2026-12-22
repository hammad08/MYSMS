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

/** First strong isolate / pop directional isolate: the only bidi controls layout code may use, through isolate(). */
const FSI = '\u2068', PDI = '\u2069';
/** Keeps a value such as "5-A" or "A+" in its own order inside a sentence of the other direction. */
export const isolate = (value: unknown): string => `${FSI}${String(value ?? '').replace(/[\u2066-\u2069]/g, '')}${PDI}`;
export const isIsolate = (ch: string): boolean => ch === FSI || ch === PDI;

/** For a piece of text with no Arabic script left in it (one word of a wrapped line): Helvetica cannot draw the marks. */
export const withoutIsolates = (s: string): string => s.replace(/[\u2068\u2069]/g, '');

export function sanitiseForPdf(input: unknown, canEncode: CanEncode = latinOrArabic, keepIsolates = false): string {
  let s: string;
  try { s = input === null || input === undefined ? '' : String(input); } catch { return ''; }
  // Phone keyboards type curly quotes, long dashes and emoji. Helvetica is limited here to Latin-1, so the first two get their plain
  // form and emoji are left out: a "?" in a school notice would read as a question.
  s = s.replace(/[\u2018\u2019\u201a\u2032]/g, "'").replace(/[\u201c\u201d\u201e\u2033]/g, '"').replace(/[\u2010-\u2015\u2212]/g, '-').replace(/\u2026/g, '...').replace(/\u2022/g, '\u00b7')
    .replace(/(?![\u00a9\u00ae])\p{Extended_Pictographic}|\p{Emoji_Modifier}|\p{Regional_Indicator}|\ufe0e|\ufe0f|\u20e3/gu, '');
  let out = '';
  for (const ch of s) { // iterates by code point, so an astral character becomes exactly one '?'
    const cp = ch.codePointAt(0)!;
    if (cp === 0x09 || cp === 0x0a || cp === 0x0d || cp === 0x0b || cp === 0x0c || cp === 0x2028 || cp === 0x2029) out += ' ';
    else if (cp < 0x20 || cp === 0x7f || (cp >= 0x80 && cp < 0xa0)) out += ' ';
    else if (keepIsolates && isIsolate(ch)) out += ch;
    else if (isBidiControl(cp)) continue;
    else {
      let ok = false;
      try { ok = canEncode(cp); } catch { ok = false; }
      out += ok ? ch : '?';
    }
  }
  return out.replace(/ {2,}/g, ' ').trim();
}

/**
 * Numbers people type into notices whose groups must stay in the order typed, also after Urdu words: phone numbers (0300-1234567,
 * +92 300 1234567) and numbers with two or more hyphens (dates, CNIC). Without this the text rules print 1234567-0300.
 * A plain range such as 24-25 is left alone, because an Urdu reader reads it from the right.
 */
const D = '[0-9\\u0660-\\u0669\\u06F0-\\u06F9]';
/** A Pakistani mobile number in its usual groupings. Tried first, so two numbers with only a space between them stay two. */
const MOBILE = `(?:\\+92|0092|[0\\u0660\\u06F0])[ -]?[3\\u0663\\u06F3]${D}{2}[ -]?${D}{3}[ -]?${D}{4}`;
const TYPED_NUMBER = new RegExp(`(?<!${D}|[-+])(?:${MOBILE}|(?:\\+|[0\\u0660\\u06F0])${D}(?:[ -]?${D}){7,13}|${D}+(?:-${D}+){2,})(?!${D}|-)`, 'g');
export const keepNumberOrder = (text: string): string => text.replace(TYPED_NUMBER, (n) => isolate(n));
