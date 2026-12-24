import { strToU8, zipSync } from 'fflate';
import { headingKey } from './columns';
import { parseDate, readRows } from './rows';
import { buildTemplate } from './template';
import { excel, NEEDED } from './testing/excel';
import { readXlsx } from './xlsx-reader';

const codeOf = (fn: () => unknown) => { try { fn(); return 'accepted'; } catch (e: any) { return e.details?.[0]?.code ?? e.code; } };
const sheet = (rows: string) => ({ 'xl/worksheets/sheet1.xml': `<worksheet><sheetData>${rows}</sheetData></worksheet>` });
const texts = (data: Buffer) => readXlsx(data, 'Students', 100).map((r) => [r.number, ...[...r.cells].map(([c, v]) => `${c}:${v.error ? '!' : ''}${v.text}`)]);

describe('reading .xlsx', () => {
  it('reads shared and rich text, dates by their format, booleans, formulas and error cells', () => {
    const data = excel([], [], {
      'xl/sharedStrings.xml': '<sst><si><t>Ali &amp; co</t></si><si><r><t>Ay</t></r><r><t>esha</t></r><rPh sb="0" eb="1"><t>X</t></rPh></si></sst>',
      'xl/styles.xml': '<styleSheet><numFmts><numFmt numFmtId="164" formatCode="[$-409]d\\-mmm\\-yy;@"/><numFmt numFmtId="165" formatCode="0 &quot;days&quot;"/></numFmts><cellStyleXfs><xf numFmtId="14"/></cellStyleXfs><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="164"/><xf numFmtId="165"/></cellXfs></styleSheet>',
      ...sheet('<row r="3"><c r="A3" t="s"><v>0</v></c><c r="B3" t="s"><v>1</v></c><c r="D3" s="1"><v>42088</v></c><c r="E3" s="2"><v>42088.5</v></c><c r="F3" s="3"><v>5</v></c></row>'
        + '<row r="9"><c r="A9" t="str"><f>A1</f><v>calc</v></c><c r="B9" t="e"><v>#N/A</v></c><c r="C9" t="b"><v>1</v></c><c r="AA9"><v>3520212345671</v></c><c r="AB9" t="s"><v>99</v></c></row><row r="10"><c r="A10" s="1"/></row>'),
    });
    expect(texts(data)).toEqual([[3, '0:Ali & co', '1:Ayesha', '3:2015-03-25', '4:2015-03-25', '5:5'], [9, '0:calc', '1:!#N/A', '2:TRUE', '26:3520212345671', '27:!']]);
  });

  it('reads files of old Macs, which count days from 1904, and files with namespace prefixes', () => {
    const data = excel([], [], {
      'xl/workbook.xml': '<x:workbook xmlns:x="m" xmlns:r="r"><x:workbookPr date1904="1"/><x:sheets><x:sheet name="A" r:id="rId1"/></x:sheets></x:workbook>',
      'xl/styles.xml': '<styleSheet><cellXfs><xf numFmtId="14"/></cellXfs></styleSheet>',
      'xl/worksheets/sheet1.xml': '<x:worksheet xmlns:x="m"><x:sheetData><x:row><x:c s="0"><x:v>40626</x:v></x:c></x:row></x:sheetData></x:worksheet>',
    });
    expect(texts(data)).toEqual([[1, '0:2015-03-25']]);
  });

  it('refuses what is not Excel, broken XML, entities, and a small file that unpacks to a huge one', () => {
    expect(codeOf(() => readXlsx(Buffer.from('hello'), 'S', 100))).toBe('not_xlsx');
    expect(codeOf(() => readXlsx(zipSync({ 'word/document.xml': strToU8('<a/>') }), 'S', 100))).toBe('not_xlsx');
    expect(codeOf(() => readXlsx(excel([], [], { 'xl/worksheets/sheet1.xml': '<worksheet><row>' }), 'S', 100))).toBe('not_xlsx');
    expect(codeOf(() => readXlsx(excel([], [], { 'xl/worksheets/sheet1.xml': '<!DOCTYPE x [<!ENTITY a "aaaa">]><worksheet><sheetData><row><c><v>&a;</v></c></row></sheetData></worksheet>' }), 'S', 100))).toBe('not_xlsx');
    const bomb = zipSync({ 'xl/sharedStrings.xml': new Uint8Array(26 * 1024 * 1024) });
    expect(bomb.length).toBeLessThan(200_000);
    expect(codeOf(() => readXlsx(bomb, 'S', 100))).toBe('too_large');
  });

  it('is not slowed down by a small file made for that', () => {
    const start = Date.now(), long = 'x'.repeat(1_000_000), cell = (c: string) => `<c r="${c}" t="s"><v>0</v></c>`;
    const shared = { 'xl/sharedStrings.xml': `<sst><si><t>${long}</t></si></sst>` };
    expect(texts(excel([], [], { ...shared, ...sheet(`<row r="1">${cell('A1')}</row>`) }))[0][1]).toBe(`0:${'x'.repeat(600)}`);
    const everywhere = Array.from({ length: 3000 }, (_v, i) => `<row r="${i + 1}">${NEEDED.map((_h, c) => cell(`${'ABCDEFGH'[c]}${i + 1}`)).join('')}</row>`).join('');
    expect(codeOf(() => readRows(excel([], [], { ...shared, ...sheet(everywhere) })))).toBe('too_large');
    expect(texts(excel([], [], { 'xl/styles.xml': `<styleSheet><numFmts><numFmt numFmtId="164" formatCode="${'['.repeat(200_000)}"/></numFmts><cellXfs><xf numFmtId="164"/></cellXfs></styleSheet>`, ...sheet('<row><c s="0"><v>5</v></c></row>') }))).toEqual([[1, '0:5']]);
    expect(texts(excel([], [], { 'xl/styles.xml': `<styleSheet><numFmts><numFmt numFmtId="200" formatCode="${'['.repeat(255)}"/></numFmts><cellXfs>${'<xf numFmtId="200"/>'.repeat(1_100_000)}</cellXfs></styleSheet>`, ...sheet('<row><c s="0"><v>5</v></c></row>') }))).toEqual([[1, '0:5']]);
    expect(codeOf(() => readRows(excel([], [], sheet('<row><c><v>1</v></c></row>'.repeat(500_000)))))).toBe('too_many_rows');
    expect(codeOf(() => readRows(excel([], [], sheet(`<row ${Array.from({ length: 500_000 }, (_v, i) => `a${i}=""`).join(' ')}/>`))))).toBe('not_xlsx');
    expect(Date.now() - start).toBeLessThan(30_000); // takes about a second; without the limits, minutes
  }, 120_000);
});

describe('the rows of a file', () => {
  it('finds the headings under a title, whatever their order and spelling, and keeps the row numbers of Excel', () => {
    const headings = ['WhatsApp No.', "Father's CNIC", 'father name', 'SECTION', 'Class', 'DOB', 'Gender', 'Name'];
    const rows = readRows(excel([['x'], headings, [null], ['0300', '1', 'F', 'A', '5', 'd', 'M', ' Ali \u202a Raza ']], ['My School']));
    expect(rows).toEqual([{ row: 5, cells: { whatsapp_number: '0300', father_cnic: '1', father_name: 'F', section: 'A', class: '5', date_of_birth: 'd', gender: 'M', name: 'Ali Raza' } }]);
  });

  it('refuses a file with unclear columns, without students or with too many', () => {
    expect(codeOf(() => readRows(excel([], ['a', 'b'])))).toBe('no_headings');
    expect(codeOf(() => readRows(excel([['x']], NEEDED.slice(0, 7))))).toBe('missing_column');
    expect(codeOf(() => readRows(excel([['x']], [...NEEDED, 'Name'])))).toBe('column_twice');
    expect(codeOf(() => readRows(excel([['x']], [...NEEDED, 'WhatsApp Permision'])))).toBe('unknown_column');
    expect(codeOf(() => readRows(excel([])))).toBe('no_rows');
    expect(codeOf(() => readRows(excel(Array.from({ length: 3001 }, () => ['x']))))).toBe('too_many_rows');
  });

  it('reads dates with the day first', () => {
    expect(['3/4/2015', '03-04-2015', '3.4.2015', '2015-04-03', '۰۳/۰۴/۲۰۱۵'].map(parseDate)).toEqual(Array(5).fill('2015-04-03'));
    expect(['31/02/2015', '04/25/2015', '3/4/15', 'March', '2015'].map(parseDate)).toEqual(Array(5).fill(null));
  });

  it('the empty template has every column and no students', () => {
    const data = buildTemplate([{ className: '5 & 6', sectionName: 'A' }]);
    expect([...readXlsx(data, 'Students', 100)[0].cells.values()].map((c) => headingKey(c.text))).toHaveLength(16);
    expect(texts(Buffer.from(data))).toHaveLength(1);
    expect([...readXlsx(data, 'Classes', 100)[1].cells.values()].map((c) => c.text)).toEqual(['5 & 6', 'A', '5 & 6', 'A']);
    expect(codeOf(() => readRows(data))).toBe('no_rows');
  });
});
