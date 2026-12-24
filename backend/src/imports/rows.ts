import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { afterClass } from '../common/class-name';
import { ApiError } from '../common/errors/api-error';
import { StudentCreateDto } from '../students/students.dto';
import { COLUMN, COLUMNS, Field, fieldOfHeading } from './columns';
import { MAX_ROWS, SHEET } from './template';
import { readXlsx, XlsxError, XlsxRow } from './xlsx-reader';

/** One row of the file as text, before any check. This is what is kept (encrypted) between preview and import. */
export interface RawRow { row: number; cells: Partial<Record<Field, string>>; bad?: Field[] }
/** `detail` is what the message names (another row, a class, an admission number), so that the app can say it in Urdu too. */
export interface RowError { row: number; column: string; code: string; message: string; detail: string | null }
export interface SectionOption { id: string; name: string; className: string }

/** `columns`: the ones it is about, when it is about some. */
const refuse = (code: string, message: string, columns: string[] = []) => ApiError.validation((columns.length ? columns : ['file']).map((field) => ({ field, code, message })), message);
const list = (xs: string[]) => xs.map((x) => `"${x}"`).join(', ');
/** With single spaces, and without control characters (the database refuses some) or the invisible marks that come along from WhatsApp or a web page. */
const clean = (s: string) => s.replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]|(?!\s)[\p{Cc}\p{Cs}]/gu, '').replace(/\s+/g, ' ').trim();
/**
 * A text from the file as a message may repeat it; null when it may be a CNIC or phone number in the wrong column, because messages are
 * stored and shown.
 */
const repeatable = (s: string) => ((s.match(/\p{Nd}/gu)?.length ?? 0) >= 7 ? null : s.length > 60 ? `${s.slice(0, 60)}…` : s);
/** 0 -> A, 27 -> AB, as Excel names a column. */
const letter = (i: number): string => (i > 25 ? letter(Math.floor(i / 26) - 1) : '') + String.fromCharCode(65 + (i % 26));
/** Rows above the table: schools put their name there. */
const ABOVE = 10;
const tooMany = () => refuse('too_many_rows', `The file has more than ${MAX_ROWS} students. Split it into smaller files`);
/** ۰۱۲ and ٠١٢ -> 012 */
const latinDigits = (s: string) => s.replace(/[\u06f0-\u06f9\u0660-\u0669]/g, (c) => String(c.charCodeAt(0) & 0xf));

/** The students in the file. Refuses the whole file only when its columns cannot be understood. */
export function readRows(data: Uint8Array): RawRow[] {
  let rows: XlsxRow[];
  try { rows = readXlsx(data, SHEET, MAX_ROWS + ABOVE); } catch (e) { throw !(e instanceof XlsxError) ? e : e.code === 'too_many_rows' ? tooMany() : refuse(e.code, e.message); }
  const known = (r: XlsxRow) => new Set([...r.cells.values()].map((c) => fieldOfHeading(c.text)).filter(Boolean)).size;
  const at = rows.slice(0, ABOVE).findIndex((r) => known(r) >= 3);
  if (at < 0) throw refuse('no_headings', 'The row with the column names was not found. Use the template and keep its first row');

  const columns = new Map<number, Field>(), unknown: string[] = [], twice: string[] = [];
  for (const [i, c] of rows[at].cells) {
    const f = fieldOfHeading(c.text);
    if (!f) unknown.push(repeatable(clean(c.text)) ?? letter(i));
    else if ([...columns.values()].includes(f)) twice.push(COLUMN[f].title);
    else columns.set(i, f);
  }
  const missing = COLUMNS.filter((c) => c.required && ![...columns.values()].includes(c.field)).map((c) => c.title);
  if (missing.length) throw refuse('missing_column', `The file has no column ${list(missing)}`, missing);
  if (twice.length) throw refuse('column_twice', `The file has the column ${list(twice)} more than once`, twice);
  // Not ignored: a mistyped "WhatsApp Permision" would otherwise lose every parent's answer without a word.
  if (unknown.length) throw refuse('unknown_column', `The column ${list(unknown.slice(0, 5))} is not known. Remove it, or use the name from the template`, unknown.slice(0, 5));

  const out: RawRow[] = [];
  for (const r of rows.slice(at + 1)) {
    const raw: RawRow = { row: r.number, cells: {} };
    for (const [i, c] of r.cells) {
      const f = columns.get(i);
      if (!f) continue;
      if (c.error) (raw.bad ??= []).push(f);
      else { const text = clean(c.text); if (text) raw.cells[f] = text; }
    }
    if (raw.bad || Object.keys(raw.cells).length) out.push(raw);
  }
  if (!out.length) throw refuse('no_rows', 'The file has no students');
  if (out.length > MAX_ROWS) throw tooMany();
  return out;
}

/** Whole rupees, also as "Rs. 3,500/-" or 3500.00. null for anything else, such as 10%. */
export function parseRupees(text: string): number | null {
  const m = /^(?:rs\.?|pkr)?\s*(\d{1,9}|\d{1,3}(?:,\d{2,3})+)(?:\.0+)?\s*(?:\/[-=])?$/i.exec(latinDigits(text));
  return m ? Number(m[1].replace(/,/g, '')) : null;
}

/** Day first, as written in Pakistan, or year first. null when it is not a real date. */
export function parseDate(text: string): string | null {
  const s = latinDigits(text);
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(s), y: string, mo: string, d: string;
  if (m) [, y, mo, d] = m;
  else if ((m = /^(\d{1,2})[-/. ](\d{1,2})[-/. ](\d{4})$/.exec(s))) [, d, mo, y] = m;
  else return null;
  const iso = `${y}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`, t = new Date(`${iso}T00:00:00.000Z`);
  return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === iso ? iso : null;
}

const CHOICES: Partial<Record<Field, Record<string, unknown>>> = {
  gender: { m: 'M', male: 'M', boy: 'M', f: 'F', female: 'F', girl: 'F' },
  whatsapp_opt_in: { yes: true, y: true, true: true, no: false, n: false, false: false },
  preferred_language: { english: 'en', en: 'en', urdu: 'ur', ur: 'ur', 'اردو': 'ur' },
};
/** What to tell the person, whatever rule of the student form was broken. */
const PROBLEM: Partial<Record<Field, [code: string, message: string]>> = {
  gender: ['invalid_gender', 'Write M or F'],
  date_of_birth: ['invalid_date', 'Write the date with the day first, for example 25/03/2015'],
  roll_no: ['invalid_roll_no', 'The roll number must be a whole number, 1 or more'],
  father_cnic: ['invalid_cnic', 'The CNIC must have 13 digits, for example 35202-1234567-1'],
  whatsapp_number: ['invalid_number', 'This is not a valid WhatsApp number. Example: 03001234567'],
  whatsapp_opt_in: ['invalid_choice', 'Write Yes or No, or leave it empty'],
  preferred_language: ['invalid_choice', 'Write English or Urdu, or leave it empty'],
  monthly_fee: ['invalid_amount', 'Write whole rupees, for example 3500'],
  fee_discount: ['invalid_amount', 'Write whole rupees, for example 500, not a percentage'],
};
const key = (s: string) => clean(s).toLowerCase();
const classKey = (s: string) => key(afterClass(s));
const sectionKey = (s: string) => key(s).replace(/^section /, '');
/** Exactly as written first, so that "5" and "Class 5" can both exist. */
const pick = <T>(xs: T[], name: (x: T) => string, want: string, loose: (s: string) => string) => {
  const exact = xs.filter((x) => key(name(x)) === key(want));
  return exact.length ? exact : xs.filter((x) => loose(name(x)) === loose(want));
};

export interface CheckedRow { raw: RawRow; dto: StudentCreateDto; errors: RowError[] }

/** Checks one row by itself with the rules of the student form (StudentCreateDto). Nothing of the CNIC or number is repeated in a message. */
export function checkRow(raw: RawRow, sections: SectionOption[]): CheckedRow {
  const errors: RowError[] = [], failed = new Set<Field>(raw.bad);
  const fail = (f: Field, code: string, message: string, detail: string | null = null) => { failed.add(f); errors.push({ row: raw.row, column: COLUMN[f].title, code, message, detail }); };
  const problem = (f: Field) => { const [code, message] = PROBLEM[f] ?? ['invalid', 'This value cannot be used']; fail(f, code, message); };
  for (const f of raw.bad ?? []) fail(f, 'cell_error', 'Excel shows an error in this cell');

  const body: Record<string, unknown> = { address: '' };
  for (const { field, title, required } of COLUMNS) {
    const text = raw.cells[field];
    if (failed.has(field)) continue;
    if (text === undefined) { if (required) fail(field, 'required', `${title} is missing`); continue; }
    if (field === 'class' || field === 'section') continue;
    if (CHOICES[field]) { const v = CHOICES[field]![text.toLowerCase()]; if (v === undefined) problem(field); else body[field] = v; }
    else if (field === 'date_of_birth') {
      const date = parseDate(text);
      if (!date) problem(field);
      else if (Date.parse(date) > Date.now()) fail(field, 'in_future', 'The date of birth is in the future');
      else body[field] = date;
    } else if (field === 'roll_no') { const s = latinDigits(text); if (/^\d{1,9}$/.test(s)) body[field] = Number(s); else problem(field); }
    else if (field === 'father_cnic') { const s = latinDigits(text); if (/^[\d\s-]+$/.test(s)) body[field] = s.replace(/[\s-]/g, ''); else problem(field); }
    else if (field === 'monthly_fee' || field === 'fee_discount') { const n = parseRupees(text); if (n === null) problem(field); else body[field] = n; }
    else body[field] = field === 'whatsapp_number' ? latinDigits(text) : text;
  }

  const cls = raw.cells.class, sec = raw.cells.section, clsText = cls && repeatable(cls), secText = sec && repeatable(sec);
  if (cls && !failed.has('class')) {
    const inClass = pick(sections, (s) => s.className, cls, classKey), names = new Set(inClass.map((s) => s.className));
    if (!names.size) fail('class', 'class_not_found', `There is no class ${clsText ? `"${clsText}" ` : 'of this name '}with sections in the current session`, clsText);
    else if (names.size > 1) fail('class', 'class_unclear', `This can mean ${list([...names])}. Write the full name`, [...names].join(', '));
    else if (sec && !failed.has('section')) {
      const found = pick(inClass, (s) => s.name, sec, sectionKey);
      if (found.length !== 1) fail('section', 'section_not_found', `${[...names][0]} has no ${secText ? `section "${secText}"` : 'section of this name'}`, secText);
      else body.section_id = found[0].id;
    }
  }

  const dto = plainToInstance(StudentCreateDto, body);
  for (const e of validateSync(dto)) {
    const f = e.property as Field;
    if (!COLUMN[f] || failed.has(f)) continue; // section_id, or already reported
    if (e.constraints?.maxLength && !PROBLEM[f]) fail(f, 'too_long', `${COLUMN[f].title} is too long`);
    else problem(f);
  }
  return { raw, dto, errors };
}
