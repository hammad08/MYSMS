import { strToU8, zipSync } from 'fflate';

/** The headings used when a test gives none: only what a student must have. */
export const NEEDED = ['Student Name', 'Gender', 'Date of Birth', 'Class', 'Section', 'Father Name', 'Father CNIC', 'WhatsApp Number'];
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

/** A small .xlsx with one sheet, headings in row 1. Numbers become number cells, null an empty one. `files` replaces or adds parts. */
export function excel(rows: (string | number | null)[][], headings = NEEDED, files: Record<string, string> = {}): Buffer {
  const cell = (v: string | number | null, r: number, c: number) => {
    const ref = `r="${String.fromCharCode(65 + c)}${r}"`;
    return v === null ? '' : typeof v === 'number' ? `<c ${ref}><v>${v}</v></c>` : `<c ${ref} t="inlineStr"><is><t>${esc(v)}</t></is></c>`;
  };
  const all = [headings, ...rows].map((r, i) => `<row r="${i + 1}">${r.map((v, c) => cell(v, i + 1, c)).join('')}</row>`).join('');
  const parts = {
    'xl/workbook.xml': '<workbook xmlns:r="r"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/worksheets/sheet1.xml': `<worksheet><sheetData>${all}</sheetData></worksheet>`,
    ...files,
  };
  return Buffer.from(zipSync(Object.fromEntries(Object.entries(parts).map(([n, xml]) => [n, strToU8(xml)]))));
}
