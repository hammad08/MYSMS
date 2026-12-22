/**
 * Admission number format. Built from the school's settings (prefix, include year, digits) or parsed from a template such as
 * "{YY}-{SEQ:4}". Tokens: {YYYY} four digit year, {YY} two digit year, {SEQ:n} counter padded to n digits.
 * The year is the start year of the academic session. Pure functions, no database.
 */
export type FormatPart = { t: 'lit'; v: string } | { t: 'yyyy' } | { t: 'yy' } | { t: 'seq'; digits: number };

export interface AdmissionFormatSettings { prefix: string | null; includeYear: boolean; digits: number }

export const DEFAULT_FORMAT: AdmissionFormatSettings = { prefix: '', includeYear: true, digits: 4 };

/** "2027-0106", or "GHS-2027-0106" with a prefix, or "GHS-0106" without the year. */
export function partsFromSettings(s: AdmissionFormatSettings): FormatPart[] {
  const parts: FormatPart[] = [];
  const prefix = (s.prefix ?? '').trim();
  if (prefix) parts.push({ t: 'lit', v: `${prefix}-` });
  if (s.includeYear) parts.push({ t: 'yyyy' }, { t: 'lit', v: '-' });
  parts.push({ t: 'seq', digits: s.digits });
  return parts;
}

export function parseTemplate(template: string): FormatPart[] {
  const parts: FormatPart[] = [];
  const re = /\{(YYYY|YY|SEQ:(\d{1,2}))\}/g;
  let last = 0;
  for (const m of template.matchAll(re)) {
    if (m.index! > last) parts.push({ t: 'lit', v: template.slice(last, m.index) });
    if (m[1] === 'YYYY') parts.push({ t: 'yyyy' });
    else if (m[1] === 'YY') parts.push({ t: 'yy' });
    else parts.push({ t: 'seq', digits: Number(m[2]) });
    last = m.index! + m[0].length;
  }
  if (last < template.length) parts.push({ t: 'lit', v: template.slice(last) });
  if (!parts.some((p) => p.t === 'seq')) throw new Error('admission number template needs a {SEQ:n} token');
  return parts;
}

export const hasYear = (parts: FormatPart[]) => parts.some((p) => p.t === 'yyyy' || p.t === 'yy');

/** Counters are kept per year; a format without a year uses the single counter keyed 0. */
export function counterYear(parts: FormatPart[], year: number): number { return hasYear(parts) ? year : 0; }

export function renderAdmissionNo(parts: FormatPart[], year: number, seq: number): string {
  return parts.map((p) => {
    switch (p.t) {
      case 'lit': return p.v;
      case 'yyyy': return String(year).padStart(4, '0');
      case 'yy': return String(year % 100).padStart(2, '0');
      case 'seq': return String(seq).padStart(p.digits, '0');
    }
  }).join('');
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** If `value` is exactly a number in this format, returns its counter key year and sequence; otherwise null. */
export function parseAdmissionNo(parts: FormatPart[], value: string): { year: number; seq: number } | null {
  let year: number | null = null;
  const re = new RegExp('^' + parts.map((p) => {
    switch (p.t) {
      case 'lit': return escape(p.v);
      case 'yyyy': return '(?<yyyy>\\d{4})';
      case 'yy': return '(?<yy>\\d{2})';
      case 'seq': return `(?<seq>\\d{${p.digits},})`; // a counter past its width simply grows
    }
  }).join('') + '$');
  const m = re.exec(value.trim());
  if (!m?.groups) return null;
  if (m.groups.yyyy) year = Number(m.groups.yyyy);
  else if (m.groups.yy) year = 2000 + Number(m.groups.yy);
  const seq = Number(m.groups.seq);
  if (!Number.isSafeInteger(seq) || seq > 2_000_000_000) return null;
  return { year: hasYear(parts) ? year! : 0, seq };
}
