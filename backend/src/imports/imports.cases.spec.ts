import { strFromU8, unzipSync } from 'fflate';
import { readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { COLUMNS, Field } from './columns';
import { checkRow, RawRow, readRows, SectionOption } from './rows';
import { buildTemplate } from './template';
import { excel, NEEDED } from './testing/excel';

/**
 * Without internet the app reads and checks the Excel file by itself (`ImportFile.kt`, `ImportRows.kt`, `ImportTemplate.kt`). Both
 * sides are tested with this file. After a wanted change of the rules: `UPDATE_CASES=1 npx jest imports.cases`, then change the app as well.
 */
const FILE = join(__dirname, '../../../openapi/import-cases.json');

const SECTIONS: SectionOption[] = [['1', 'A', '5'], ['2', 'B', '5'], ['3', 'A', 'Class 6'], ['4', 'A', '7'], ['5', 'A', 'Class 7'], ['6', 'Blue', 'Nursery'], ['7', 'A', 'Class  9'], ['8', 'A', '9']]
  .map(([id, name, className]) => ({ id, name, className }));
const GOOD: RawRow['cells'] = {
  name: 'Ali Raza', gender: 'M', date_of_birth: '25/03/2015', class: '5', section: 'A', father_name: 'Raza Khan', father_cnic: '35202-1234567-1', whatsapp_number: '0300 1234567',
};
const each = (field: Field, texts: string[]) => texts.map((t) => ({ ...GOOD, [field]: t }));
const without = (...fields: Field[]) => Object.fromEntries(Object.entries(GOOD).filter(([k]) => !fields.includes(k as Field)));
const ROWS: Omit<RawRow, 'row'>[] = [
  { cells: GOOD }, { cells: {} }, { cells: without('gender', 'section'), bad: ['section'] }, { cells: without('class') }, { cells: without('father_cnic'), bad: ['father_cnic', 'monthly_fee'] },
  ...[
    { ...GOOD, admission_no: 'A-1', roll_no: '7', guardian_name: 'Uncle', whatsapp_opt_in: 'YES', preferred_language: 'Urdu', address: 'Street 1', monthly_fee: 'Rs. 3,500/-', fee_discount: '500' },
    ...each('gender', ['male', 'Girl', 'x']),
    ...each('date_of_birth', ['3/4/2015', '03-04-2015', '3.4.2015', '3 4 2015', '2015-04-03', '۰۳/۰۴/۲۰۱۵', '29/02/2016', '29/02/2015', '04/25/2015', '3/4/15', 'March', '01/01/2999', '0000-01-01']),
    ...each('roll_no', ['0', '1', '٣', '12a', '1.5', '-3', '9999999999']),
    ...each('father_cnic', ['3520212345671', '35202 1234567 1', '۳۵۲۰۲-۱۲۳۴۵۶۷-۱', '352021234567', '35202-1234567-12', '35202x1234567-1']),
    ...each('whatsapp_number', ['03001234567', '3001234567', '923001234567', '00923001234567', '+92 (300) 123-4567', '۰۳۰۰۱۲۳۴۵۶۷', '042 35761234', '+447911123456', '12345', '0300123456789', 'none', '+0123456789', '+92300']),
    ...each('whatsapp_opt_in', ['n', 'True', 'maybe']), ...each('preferred_language', ['en', 'اردو', 'French']),
    ...each('monthly_fee', ['3500', '3500.00', 'pkr 1,00,000', '3,500/=', '10%', '35.5', '9999999', '10000000', '-5', '1,2']), ...each('fee_discount', ['0', 'half']),
    ...each('class', ['Class 5', 'class 6', '6', '7', 'CLASS 7', 'nursery', '9', '10', 'کلاس 5', '35202-1234567-1', 'y'.repeat(70)]),
    ...each('section', ['a', 'Section B', 'C', '03001234567']),
    ...each('name', ['x'.repeat(120), 'x'.repeat(121)]), ...each('address', ['x'.repeat(500), 'x'.repeat(501)]), ...each('admission_no', ['x'.repeat(50), 'x'.repeat(51)]), ...each('guardian_name', ['x'.repeat(121)]),
  ].map((cells) => ({ cells })),
];

const sheet = (rows: string) => ({ 'xl/worksheets/sheet1.xml': `<worksheet><sheetData>${rows}</sheetData></worksheet>` });
const heads = (r: number) => `<row r="${r}">${NEEDED.map((h, i) => `<c r="${'ABCDEFGH'[i]}${r}" t="inlineStr"><is><t>${h}</t></is></c>`).join('')}</row>`;
const FILES: Record<string, Buffer> = {
  'a title above, other spellings, another order, marks that cannot be seen': excel([['x'], ['WhatsApp No.', "Father's CNIC *", 'father name', 'SECTION', 'Class', 'DOB', 'Gender', 'Name'], [null], ['0300', 3520212345671, 'F', 'A', 5, 'd', 'M', ' Ali \u202a\u00a0 Raza ']], ['My School']),
  'shared and rich text, date formats, booleans, formulas, error cells': excel([], [], {
    'xl/sharedStrings.xml': '<sst><si><t>Ali &amp; co</t></si><si><r><t>Ay</t></r><r><t>esha</t></r><rPh sb="0" eb="1"><t>X</t></rPh></si><si><t>a_x000D_b</t></si></sst>',
    'xl/styles.xml': '<styleSheet><numFmts><numFmt numFmtId="164" formatCode="[$-409]d\\-mmm\\-yy;@"/><numFmt numFmtId="165" formatCode="0 &quot;days&quot;"/></numFmts><cellStyleXfs><xf numFmtId="14"/></cellStyleXfs><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="164"/><xf numFmtId="165"/></cellXfs></styleSheet>',
    ...sheet(`${heads(1)}<row r="3"><c r="A3" t="s"><v>0</v></c><c r="B3" t="s"><v>1</v></c><c r="C3" s="1"><v>42088</v></c><c r="D3" s="2"><v>42088.5</v></c><c r="E3" s="3"><v>5</v></c><c r="F3" t="s"><v>2</v></c><c r="G3"><v>1.5E3</v></c><c r="H3"><v>0.25</v></c></row>`
      + '<row r="9"><c r="A9" t="str"><f>A1</f><v>calc</v></c><c r="B9" t="e"><v>#N/A</v></c><c r="C9" t="b"><v>1</v></c><c r="D9" t="s"><v>99</v></c><c r="E9" s="1"><v>59</v></c><c r="F9" t="d"><v>2015-03-25T00:00:00</v></c><c r="G9"><v>1d</v></c><c r="AB9"><v>5</v></c></row><row r="10"><c r="A10" s="1"/></row>'),
  }),
  'an old Mac, prefixes, no cell addresses': excel([], [], {
    'xl/workbook.xml': '<x:workbook xmlns:x="m" xmlns:r="r"><x:workbookPr date1904="1"/><x:sheets><x:sheet name="A" r:id="rId1"/></x:sheets></x:workbook>',
    'xl/styles.xml': '<styleSheet><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>',
    'xl/worksheets/sheet1.xml': `<x:worksheet xmlns:x="m"><x:sheetData><x:row>${NEEDED.map((h) => `<x:c t="inlineStr"><x:is><x:t>${h}</x:t></x:is></x:c>`).join('')}</x:row><x:row><x:c s="1"><x:v>40626</x:v></x:c></x:row></x:sheetData></x:worksheet>`,
  }),
  'the sheet called Students, not the first one': excel([['x']], NEEDED, {
    'xl/workbook.xml': '<workbook xmlns:r="r"><sheets><sheet name="Notes" sheetId="1" r:id="rId1"/><sheet name="students " sheetId="2" r:id="rId2"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="/xl/worksheets/sheet2.xml"/></Relationships>',
    'xl/worksheets/sheet2.xml': `<worksheet><sheetData>${heads(1)}<row r="2"><c r="A2"><v>7</v></c></row></sheetData></worksheet>`,
  }),
  'a very long cell': excel([['x'.repeat(700)]]),
  'no headings': excel([], ['a', 'b']),
  'two columns are missing': excel([['x']], NEEDED.slice(0, 6)),
  'a column twice': excel([['x']], [...NEEDED, 'Name']),
  'unknown columns': excel([['x']], [...NEEDED, 'WhatsApp Permision', '03001234567']),
  'no students': excel([]),
  'broken XML': excel([], [], { 'xl/worksheets/sheet1.xml': '<worksheet><row>' }),
  'an entity': excel([], [], { 'xl/worksheets/sheet1.xml': '<!DOCTYPE x [<!ENTITY a "aaaa">]><worksheet><sheetData><row><c><v>&a;</v></c></row></sheetData></worksheet>' }),
};

const read = (data: Buffer) => {
  try { return { rows: readRows(data) }; } catch (e: any) { return { refused: e.details[0].code, columns: e.details.map((d: any) => d.field) }; }
};
const check = (raw: RawRow) => {
  const { dto, errors } = checkRow(raw, SECTIONS), wrong = new Set(errors.map((e) => e.column));
  const values = Object.fromEntries(Object.entries(dto).filter(([k, v]) => v !== undefined && k !== 'section_id' && !wrong.has(COLUMNS.find((c) => c.field === k)!.title)));
  const column = (title: string) => COLUMNS.findIndex((c) => c.title === title);
  return { section: dto.section_id ?? null, values, errors: errors.map(({ column, code, message, detail }) => ({ column, code, message, detail })).sort((a, b) => column(a.column) - column(b.column)) };
};

it('reads and checks what the app expects', () => {
  const template = [{ className: '5 & 6', sectionName: 'B' }, { className: '5 & 6', sectionName: 'A' }, { className: 'Nursery', sectionName: 'A' }];
  const parts = (data: Uint8Array) => Object.fromEntries(Object.entries(unzipSync(data)).map(([name, bytes]) => [name, strFromU8(bytes)]));
  const now = JSON.parse(JSON.stringify({
    columns: COLUMNS, sections: SECTIONS,
    templates: [template, []].map((sections) => ({ sections, parts: parts(buildTemplate(sections)) })),
    files: Object.entries(FILES).map(([name, data]) => ({ name, parts: parts(data), expected: read(data) })),
    rows: ROWS.map((r) => ({ ...r, expected: check({ row: 2, ...r }) })),
  }));
  if (process.env.UPDATE_CASES) {
    const lines = (xs: unknown[]) => `[\n${xs.map((x) => JSON.stringify(x)).join(',\n')}\n]`;
    writeFileSync(FILE, `{${Object.entries(now).map(([k, v]) => `"${k}":${lines(v as unknown[])}`).join(',\n')}}\n`);
  }
  expect(JSON.parse(readFileSync(FILE, 'utf8'))).toEqual(now);
});
