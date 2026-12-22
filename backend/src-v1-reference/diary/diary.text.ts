/**
 * Text handling for diary fields. Control characters are stripped, but tab, LF and CR are kept so line
 * breaks survive exactly. Nothing else is touched: no trimming, no Unicode normalisation, and zero-width
 * joiners/non-joiners (U+200C/U+200D, needed for correct Urdu shaping) are preserved.
 */
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g;
// eslint-disable-next-line no-control-regex
const LINE_CONTROL = /[\u0000-\u001F\u007F-\u009F\u2028\u2029]/g;

export const HOMEWORK_MAX = 2000;
export const NOTES_MAX = 1000;
export const TITLE_MAX = 100;

export const stripControl = (s: string): string => s.replace(CONTROL, '');
/** Single-line variant (titles): line breaks and tabs become a space. */
export const cleanLine = (s: string): string => s.replace(LINE_CONTROL, ' ').replace(/ {2,}/g, ' ').trim();
/** Length in Unicode code points (so astral characters count once). */
export const textLength = (s: string): number => Array.from(s).length;
