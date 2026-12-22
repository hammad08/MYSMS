/**
 * Composes the single `body` template variable for a section's diary of one day.
 * Meta rejects newlines, tabs and 4+ consecutive spaces inside a template parameter and caps it at 1024 characters.
 * Unicode (Urdu, zero-width joiners/non-joiners) is preserved; only control characters are replaced.
 */
export const DIARY_BODY_MAX = 1024;
export const TRUNCATION_MARKER = '... (see school for the rest)';
const ENTRY_SEP = ' | ';
const LINE_SEP = ' / ';

// Line breaks (LF, CR, NEL, LS, PS, VT, FF) and tabs.
// eslint-disable-next-line no-control-regex
const BREAKS = /[\r\n\u000B\u000C\u0085\u2028\u2029]+/g;
// eslint-disable-next-line no-control-regex
const OTHER_CONTROL = /[\u0000-\u0008\u000E-\u001F\u007F-\u009F]/g;

const cps = (s: string): string[] => Array.from(s);

/** A single field: line breaks become " / ", tabs a space, runs of 4+ spaces one space. ZWJ/ZWNJ untouched. */
export function sanitizeField(s: string): string {
  return s
    .replace(OTHER_CONTROL, '')
    .replace(/\t+/g, ' ')
    .split(BREAKS).map((p) => p.trim()).filter(Boolean).join(LINE_SEP)
    .replace(/ {4,}/g, ' ')
    .trim();
}

/** Final safety net applied to the whole parameter. */
export function sanitizeParam(s: string): string {
  return s.replace(OTHER_CONTROL, '').replace(/\t/g, ' ').replace(BREAKS, LINE_SEP).replace(/ {4,}/g, ' ').trim();
}

export interface DiaryEntryLike {
  id: string;
  title?: string | null;
  homework: string;
  notes?: string | null;
  due_date?: Date | string | null;
  created_at?: Date | string | null;
  subject?: { name?: string | null; code?: string | null } | null;
}

const dueString = (d: Date | string): string => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10));

/** Stable order: subject name, subject code, title, creation time, id. */
export function sortEntries<T extends DiaryEntryLike>(entries: T[]): T[] {
  const t = (e: T) => (e.created_at ? new Date(e.created_at).getTime() : 0);
  return [...entries].sort((a, b) =>
    (a.subject?.name ?? '').localeCompare(b.subject?.name ?? '', 'en') ||
    (a.subject?.code ?? '').localeCompare(b.subject?.code ?? '', 'en') ||
    (a.title ?? '').localeCompare(b.title ?? '', 'en') ||
    t(a) - t(b) ||
    a.id.localeCompare(b.id));
}

export function composeEntry(e: DiaryEntryLike): string {
  const subject = sanitizeField(e.subject?.name ?? '') || 'Subject';
  const title = e.title ? sanitizeField(e.title) : '';
  let out = `${subject}${title ? ` (${title})` : ''}: ${sanitizeField(e.homework)}`;
  if (e.due_date) out += ` Due: ${dueString(e.due_date)}.`;
  const notes = e.notes ? sanitizeField(e.notes) : '';
  if (notes) out += ` Note: ${notes}`;
  return out;
}

/** Cuts to `max` code points (never inside a surrogate pair or before a combining mark / joiner) and appends the marker. */
export function truncateSafely(text: string, max = DIARY_BODY_MAX): { text: string; truncated: boolean } {
  const all = cps(text);
  if (all.length <= max) return { text, truncated: false };
  const markerLen = cps(TRUNCATION_MARKER).length;
  let end = Math.max(0, max - markerLen);
  // Do not leave a dangling base character without the combining marks / joiners that follow it.
  while (end > 0 && /^[\p{M}\u200C\u200D]$/u.test(all[end] ?? '')) end--;
  // Prefer a word boundary when one is near.
  const back = all.slice(Math.max(0, end - 40), end).lastIndexOf(' ');
  if (back >= 0 && end < all.length && all[end] !== ' ') end = Math.max(0, end - 40) + back;
  const head = all.slice(0, end).join('').replace(/[\s|/,;:]+$/u, '');
  return { text: `${head}${TRUNCATION_MARKER}`, truncated: true };
}

export function composeDiaryBody(date: string, entries: DiaryEntryLike[]): { text: string; truncated: boolean; length: number } {
  const body = sanitizeParam(`Diary ${date}: ${sortEntries(entries).map(composeEntry).join(ENTRY_SEP)}`);
  const r = truncateSafely(body);
  const text = sanitizeParam(r.text);
  return { text, truncated: r.truncated, length: cps(text).length };
}
