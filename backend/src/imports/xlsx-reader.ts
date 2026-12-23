import { strFromU8, unzipSync } from 'fflate';
import { SaxesParser } from 'saxes';

/** One cell as text. Dates are YYYY-MM-DD. `error` is set for a cell that Excel itself shows as an error, such as #N/A. */
export interface XlsxCell { text: string; error?: true }
/** Only cells with something in them. `number` is the row number Excel shows. */
export interface XlsxRow { number: number; cells: Map<number, XlsxCell> }

export class XlsxError extends Error {
  constructor(readonly code: 'not_xlsx' | 'too_large', message: string) { super(message); this.name = 'XlsxError'; }
}

/** An .xlsx is a zip, and a small zip can unpack to gigabytes. Real files of 3000 students need about 5 MB. */
const MAX_UNPACKED = 60 * 1024 * 1024;
const WANTED = /^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|styles\.xml|sharedStrings\.xml|worksheets\/[^/]+\.xml)$/i;
const notXlsx = () => new XlsxError('not_xlsx', 'This is not an Excel file (.xlsx)');

type Files = Map<string, Uint8Array>;
interface Handlers { open?: (tag: string, attr: (name: string) => string | undefined) => void; close?: (tag: string) => void; text?: (t: string) => void }

/** Tags and attributes come without their namespace prefix: some programs write <x:row>. */
function parse(xml: string, h: Handlers): void {
  const local = (n: string) => n.slice(n.indexOf(':') + 1);
  const p = new SaxesParser();
  p.on('error', (e) => { throw e; });
  p.on('opentag', (t) => h.open?.(local(t.name), (name) => (t.attributes as Record<string, string>)[name] ?? Object.entries(t.attributes as Record<string, string>).find(([k]) => k.includes(':') && local(k) === name)?.[1]));
  p.on('closetag', (t) => h.close?.(local(t.name)));
  if (h.text) { p.on('text', h.text); p.on('cdata', h.text); }
  p.write(xml).close();
}

function unpack(data: Uint8Array): Files {
  let total = 0;
  const files: Files = new Map();
  const out = unzipSync(data, {
    filter: (f) => {
      if (!WANTED.test(f.name)) return false;
      total += f.originalSize;
      if (total > MAX_UNPACKED) throw new XlsxError('too_large', 'This Excel file is too large when opened. Copy the students into the template and try again');
      return true;
    },
  });
  for (const [name, bytes] of Object.entries(out)) files.set(name.toLowerCase(), bytes);
  return files;
}

/** The path of the sheet with this name, else of the first sheet, and whether dates count from 1904 (old Mac files). */
function findSheet(files: Files, name: string): { path: string; date1904: boolean } {
  const workbook = files.get('xl/workbook.xml'), rels = files.get('xl/_rels/workbook.xml.rels');
  if (!workbook || !rels) throw notXlsx();
  const sheets: { name: string; rel: string }[] = [], targets = new Map<string, string>();
  let date1904 = false;
  parse(strFromU8(workbook), { open: (tag, a) => {
    if (tag === 'sheet') sheets.push({ name: a('name') ?? '', rel: a('id') ?? '' });
    if (tag === 'workbookPr') date1904 = ['1', 'true'].includes(a('date1904') ?? '');
  } });
  parse(strFromU8(rels), { open: (tag, a) => { if (tag === 'Relationship') targets.set(a('Id') ?? '', a('Target') ?? ''); } });
  const sheet = sheets.find((s) => s.name.trim().toLowerCase() === name.toLowerCase()) ?? sheets[0];
  const target = sheet && targets.get(sheet.rel);
  if (!target) throw notXlsx();
  return { path: (target.startsWith('/') ? target.slice(1) : `xl/${target}`).toLowerCase(), date1904 };
}

/** Excel writes some characters as _x000D_. */
const unescape = (s: string) => s.replace(/_x([0-9A-Fa-f]{4})_/g, (_m, hex: string) => String.fromCharCode(parseInt(hex, 16)));

function sharedStrings(file: Uint8Array | undefined): string[] {
  const out: string[] = [];
  if (!file) return out;
  let cur = '', inText = false, phonetic = false;
  parse(strFromU8(file), {
    open: (tag) => { if (tag === 'si') cur = ''; else if (tag === 'rPh') phonetic = true; else if (tag === 't') inText = !phonetic; },
    close: (tag) => { if (tag === 'si') out.push(unescape(cur)); else if (tag === 'rPh') phonetic = false; else if (tag === 't') inText = false; },
    text: (t) => { if (inText) cur += t; },
  });
  return out;
}

const isDateFormat = (id: number, code: string | undefined) =>
  (id >= 14 && id <= 17) || id === 22 || (id >= 27 && id <= 36) || (id >= 50 && id <= 58)
  || (!!code && /[dy]/i.test(code.replace(/"[^"]*"|\\.|\[[^\]]*\]|_.|\*./g, '')));

/** For each cell style, whether it shows a number as a date. */
function dateStyles(file: Uint8Array | undefined): boolean[] {
  const out: boolean[] = [], codes = new Map<number, string>();
  if (!file) return out;
  let inCellXfs = false;
  parse(strFromU8(file), {
    open: (tag, a) => {
      if (tag === 'numFmt') codes.set(Number(a('numFmtId')), a('formatCode') ?? '');
      else if (tag === 'cellXfs') inCellXfs = true;
      else if (tag === 'xf' && inCellXfs) { const id = Number(a('numFmtId') ?? 0); out.push(isDateFormat(id, codes.get(id))); }
    },
    close: (tag) => { if (tag === 'cellXfs') inCellXfs = false; },
  });
  return out;
}

function dateText(serial: number, date1904: boolean): string {
  // Excel counts a 29 February 1900 that never was, so day 60 and later are one ahead of the real calendar.
  const days = Math.floor(serial) + (date1904 ? 1462 : serial < 60 ? 1 : 0);
  const d = new Date(Date.UTC(1899, 11, 30) + days * 86_400_000);
  return Number.isNaN(d.getTime()) || d.getUTCFullYear() > 9999 ? String(serial) : d.toISOString().slice(0, 10);
}

const columnOf = (ref: string) => { let n = 0; for (const c of /^[A-Z]*/.exec(ref)![0]) n = n * 26 + c.charCodeAt(0) - 64; return n - 1; };

/**
 * The rows of the sheet called `sheetName`, or of the first sheet. Formulas give the value Excel last worked out. A cell that
 * cannot be read becomes an error cell, so that it can be reported by row instead of refusing the whole file.
 */
export function readXlsx(data: Uint8Array, sheetName: string): XlsxRow[] {
  try {
    const files = unpack(data);
    const { path, date1904 } = findSheet(files, sheetName);
    const sheet = files.get(path);
    if (!sheet) throw notXlsx();
    const strings = sharedStrings(files.get('xl/sharedstrings.xml')), isDate = dateStyles(files.get('xl/styles.xml'));

    const rows: XlsxRow[] = [];
    let row: XlsxRow = { number: 0, cells: new Map() }, column = -1, type = 'n', style = 0, value = '', reading = false, phonetic = false;
    const finish = () => {
      if (value === '') return;
      let cell: XlsxCell = { text: value };
      if (type === 's') { const s = strings[Number(value)]; cell = s === undefined ? { text: '', error: true } : { text: s }; }
      else if (type === 'inlineStr' || type === 'str') cell = { text: unescape(value) };
      else if (type === 'b') cell = { text: value === '1' || value === 'true' ? 'TRUE' : 'FALSE' };
      else if (type === 'e') cell = { text: value, error: true };
      else if (type === 'd') cell = { text: value.slice(0, 10) };
      else { const n = Number(value); cell = Number.isFinite(n) ? { text: isDate[style] ? dateText(n, date1904) : String(n) } : { text: value, error: true }; }
      if (cell.text.trim() !== '' || cell.error) row.cells.set(column, cell);
    };
    parse(strFromU8(sheet), {
      open: (tag, a) => {
        if (tag === 'row') { row = { number: Number(a('r')) || row.number + 1, cells: new Map() }; column = -1; }
        else if (tag === 'c') { const r = a('r'); column = r ? columnOf(r) : column + 1; type = a('t') ?? 'n'; style = Number(a('s') ?? 0); value = ''; }
        else if (tag === 'rPh') phonetic = true;
        else if (tag === 'v' || tag === 't') reading = !phonetic;
      },
      close: (tag) => {
        if (tag === 'v' || tag === 't') reading = false;
        else if (tag === 'rPh') phonetic = false;
        else if (tag === 'c') finish();
        else if (tag === 'row' && row.cells.size) rows.push(row);
      },
      text: (t) => { if (reading) value += t; },
    });
    return rows;
  } catch (e) {
    throw e instanceof XlsxError ? e : notXlsx(); // a broken zip or broken XML
  }
}
