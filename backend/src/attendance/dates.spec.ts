import { percentage } from '../attendance-reports/reports.service';
import { toCsv } from '../attendance-reports/csv';
import { dayProblem, isDate, monthBounds, scanStatus, schoolDate } from './dates';

describe('attendance dates', () => {
  it('uses the school day, not the UTC day', () => {
    expect(schoolDate(new Date('2026-12-21T18:59:59Z'))).toBe('2026-12-21');
    expect(schoolDate(new Date('2026-12-21T19:00:00Z'))).toBe('2026-12-22');
  });
  it('is present up to the cut-off and late after it', () => {
    expect(scanStatus(new Date('2026-12-22T03:30:00.000Z'), '08:30')).toBe('present');
    expect(scanStatus(new Date('2026-12-22T03:30:00.001Z'), '08:30')).toBe('late');
    expect(scanStatus(new Date('2026-12-22T03:30:00.001Z'), '08:45')).toBe('present');
  });
  it('knows real dates and month ends', () => {
    expect(isDate('2028-02-29')).toBe(true);
    for (const bad of ['2026-02-29', '2026-13-01', '22-12-2026', '', null]) expect(isDate(bad)).toBe(false);
    expect(monthBounds('2028-02')).toEqual({ from: '2028-02-01', to: '2028-02-29' });
    expect(monthBounds('2026-12')).toEqual({ from: '2026-12-01', to: '2026-12-31' });
  });
  it('refuses future days, weekly off days and days outside the session', () => {
    const r = { today: '2026-12-22', weeklyOff: [0], sessionStart: '2026-04-01', sessionEnd: '2027-03-31' };
    expect(dayProblem('2026-12-22', r)).toBeNull();
    expect(dayProblem('2026-12-23', r)).toBe('future_date');
    expect(dayProblem('2026-12-20', r)).toBe('weekly_off');
    expect(dayProblem('2026-12-20', { ...r, weeklyOff: [] })).toBeNull();
    expect(dayProblem('2026-03-31', r)).toBe('outside_session');
  });
});

describe('report arithmetic', () => {
  it('counts late as attended and leaves leave days out', () => {
    expect(percentage({ present: 12, late: 2, absent: 1, leave: 5 })).toBe('93.33');
    expect(percentage({ present: 0, late: 0, absent: 3, leave: 0 })).toBe('0.00');
    expect(percentage({ present: 0, late: 0, absent: 0, leave: 4 })).toBeNull();
  });
  it('writes CSV that opens safely in Excel', () => {
    expect(toCsv(['Name', 'Note'], [['عائشہ', '=1+1'], ['Khan, "A"', null]])).toBe('\uFEFFName,Note\r\nعائشہ,\'=1+1\r\n"Khan, ""A""",\r\n');
  });
});
