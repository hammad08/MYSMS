import { strToU8, zipSync } from 'fflate';
import { COLUMNS, Field } from './columns';

export const SHEET = 'Students';
export const MAX_ROWS = 3000;
export interface SectionName { className: string; sectionName: string }

// eslint-disable-next-line no-control-regex
const esc = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const letter = (i: number) => String.fromCharCode(65 + i);
/** Cell styles, by their place in styles.xml. */
const TEXT = 1, HEAD = 2, HEAD_REQUIRED = 3;

const row = (r: number, cells: { text: string; style?: number }[]) =>
  `<row r="${r}">${cells.map((c, i) => `<c r="${letter(i)}${r}" s="${c.style ?? TEXT}" t="inlineStr"><is><t xml:space="preserve">${esc(c.text)}</t></is></c>`).join('')}</row>`;
const cols = (widths: number[]) => `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" style="${TEXT}" customWidth="1"/>`).join('')}</cols>`;
const FROZEN = '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>';
const sheet = (widths: number[], rows: string[], after = '') => `${XML}<worksheet ${NS}>${FROZEN}${cols(widths)}<sheetData>${rows.join('')}</sheetData>${after}</worksheet>`;

/**
 * The Excel file schools fill in: the students, how to fill it, and the school's own classes. Every cell is text, so Excel keeps the
 * zero of 0300..., all digits of a CNIC, and does not turn 03/04/2015 into the 4th of March.
 */
export function buildTemplate(sections: SectionName[]): Uint8Array {
  const classes = [...new Set(sections.map((s) => s.className))], names = [...new Set(sections.map((s) => s.sectionName))].sort();
  const lists: Partial<Record<Field, string>> = { gender: '"M,F"', whatsapp_opt_in: '"Yes,No"', preferred_language: '"English,Urdu"' };
  if (classes.length) { lists.class = `Classes!$D$2:$D$${classes.length + 1}`; lists.section = `Classes!$E$2:$E$${names.length + 1}`; }
  const choices = COLUMNS.flatMap((c, i) => {
    const list = lists[c.field], at = letter(i);
    return list ? [`<dataValidation type="list" allowBlank="1" showErrorMessage="1" errorTitle="${esc(c.title)}" error="Choose one from the list." sqref="${at}2:${at}${MAX_ROWS + 1}"><formula1>${esc(list)}</formula1></dataValidation>`] : [];
  });
  const students = sheet(COLUMNS.map((c) => c.width), [row(1, COLUMNS.map((c) => ({ text: c.title, style: c.required ? HEAD_REQUIRED : HEAD })))], `<dataValidations count="${choices.length}">${choices.join('')}</dataValidations>`);
  const help = sheet([22, 12, 90], [
    row(1, ['Column', 'Needed?', 'How to fill it'].map((text) => ({ text, style: HEAD }))),
    ...COLUMNS.map((c, i) => row(i + 2, [{ text: c.title }, { text: c.required ? 'Yes' : 'No' }, { text: c.help }])),
    row(COLUMNS.length + 3, [{ text: '' }, { text: '' }, { text: `One student in each row of the sheet "${SHEET}", at most ${MAX_ROWS} in one file. Keep the first row.` }]),
  ]);
  const classRows = Array.from({ length: Math.max(sections.length, names.length) }, (_, i) =>
    row(i + 2, [sections[i]?.className, sections[i]?.sectionName, '', classes[i], names[i]].map((text) => ({ text: text ?? '' }))));
  const classSheet = sheet([20, 14, 4, 20, 14], [row(1, ['Class', 'Section', '', 'All classes', 'All sections'].map((text) => ({ text, style: HEAD }))), ...classRows]);

  const font = (extra: string) => `<font>${extra}<sz val="11"/><name val="Calibri"/></font>`;
  const fill = (rgb: string) => `<fill><patternFill patternType="solid"><fgColor rgb="${rgb}"/></patternFill></fill>`;
  const styles = `${XML}<styleSheet ${NS}><fonts count="2">${font('')}${font('<b/>')}</fonts>`
    + `<fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>${fill('FFE5E7EB')}${fill('FFBFDBFE')}</fills>`
    + '<borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="4"><xf xfId="0"/>'
    + '<xf numFmtId="49" xfId="0" applyNumberFormat="1"/>' // 49 is "Text"
    + '<xf numFmtId="49" fontId="1" fillId="2" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1"/>'
    + '<xf numFmtId="49" fontId="1" fillId="3" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1"/></cellXfs></styleSheet>';
  const sheets = [[SHEET, students], ['How to fill', help], ['Classes', classSheet]];
  const type = (part: string, kind: string) => `<Override PartName="/xl/${part}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.${kind}+xml"/>`;
  const files: Record<string, string> = {
    '[Content_Types].xml': `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${type('workbook.xml', 'sheet.main')}${type('styles.xml', 'styles')}${sheets.map((_, i) => type(`worksheets/sheet${i + 1}.xml`, 'worksheet')).join('')}</Types>`,
    '_rels/.rels': `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml': `${XML}<workbook ${NS} xmlns:r="${REL}"><sheets>${sheets.map(([name], i) => `<sheet name="${name}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="${REL}/styles" Target="styles.xml"/></Relationships>`,
    'xl/styles.xml': styles,
    ...Object.fromEntries(sheets.map(([, xml], i) => [`xl/worksheets/sheet${i + 1}.xml`, xml])),
  };
  return zipSync(Object.fromEntries(Object.entries(files).map(([name, xml]) => [name, strToU8(xml)])));
}
