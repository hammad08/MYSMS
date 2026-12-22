import {
  counterYear, parseAdmissionNo, parseTemplate, partsFromSettings, renderAdmissionNo,
} from './admission-format';

describe('admission number format', () => {
  it('renders the design example 2027-0106 from default settings', () => {
    const p = partsFromSettings({ prefix: '', includeYear: true, digits: 4 });
    expect(renderAdmissionNo(p, 2027, 106)).toBe('2027-0106');
  });
  it('adds a prefix, drops the year, widens with the counter', () => {
    expect(renderAdmissionNo(partsFromSettings({ prefix: 'GHS', includeYear: true, digits: 3 }), 2027, 7)).toBe('GHS-2027-007');
    expect(renderAdmissionNo(partsFromSettings({ prefix: 'GHS', includeYear: false, digits: 5 }), 2027, 7)).toBe('GHS-00007');
    expect(renderAdmissionNo(partsFromSettings({ prefix: null, includeYear: true, digits: 2 }), 2027, 12345)).toBe('2027-12345');
  });
  it('parses template tokens ({YY}-{SEQ:4}) and rejects a template without a counter', () => {
    const p = parseTemplate('{YY}-{SEQ:4}');
    expect(renderAdmissionNo(p, 2027, 5)).toBe('27-0005');
    expect(parseAdmissionNo(p, '27-0005')).toEqual({ year: 2027, seq: 5 });
    expect(() => parseTemplate('{YYYY}')).toThrow(/SEQ/);
  });
  it('recognises numbers in the format and nothing else', () => {
    const p = partsFromSettings({ prefix: 'GHS', includeYear: true, digits: 4 });
    expect(parseAdmissionNo(p, 'GHS-2027-0106')).toEqual({ year: 2027, seq: 106 });
    expect(parseAdmissionNo(p, 'GHS-2027-12345')).toEqual({ year: 2027, seq: 12345 });
    for (const v of ['2027-0106', 'GHS-2027-106', 'GHS-2027-0106x', 'xGHS-2027-0106', 'GHS-27-0106', '']) expect(parseAdmissionNo(p, v)).toBeNull();
  });
  it('treats a prefix literally (no regex injection)', () => {
    const p = partsFromSettings({ prefix: 'A.B', includeYear: false, digits: 2 });
    expect(parseAdmissionNo(p, 'A.B-01')).toEqual({ year: 0, seq: 1 });
    expect(parseAdmissionNo(p, 'AxB-01')).toBeNull();
  });
  it('counts per year only when the format has a year', () => {
    expect(counterYear(partsFromSettings({ prefix: '', includeYear: true, digits: 4 }), 2027)).toBe(2027);
    expect(counterYear(partsFromSettings({ prefix: 'X', includeYear: false, digits: 4 }), 2027)).toBe(0);
  });
});
