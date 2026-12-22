import { addDays, dateToDb } from '../date.util';
import Decimal from 'decimal.js';

/**
 * Weekly off days as JS weekday numbers (0 = Sunday ... 6 = Saturday).
 * The schema has no holiday / weekly-off model yet, so Sunday is the default weekly off.
 * Change this constant (or later read it from settings) to alter the rule in one place.
 */
export const DEFAULT_WEEKLY_OFF_DAYS: readonly number[] = [0];

export const isWeeklyOff = (date: string, off: readonly number[] = DEFAULT_WEEKLY_OFF_DAYS): boolean =>
  off.includes(dateToDb(date).getUTCDay());

/** Inclusive list of YYYY-MM-DD strings. */
export function dateRange(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

export const daysBetweenInclusive = (from: string, to: string): number =>
  Math.round((dateToDb(to).getTime() - dateToDb(from).getTime()) / 86_400_000) + 1;

export const monthBounds = (month: string): { from: string; to: string } => {
  const from = `${month}-01`;
  const d = dateToDb(from);
  d.setUTCMonth(d.getUTCMonth() + 1, 0);
  return { from, to: d.toISOString().slice(0, 10) };
};

const D = Decimal.clone({ rounding: Decimal.ROUND_HALF_UP });

/**
 * attendance % = (present + late) / (working days - leave) * 100, rounded half-up to 2 decimals.
 * Leave is removed from both numerator and denominator. Returns null when nothing is left to measure.
 */
export function attendancePercent(present: number, late: number, workingDays: number, leave: number): string | null {
  const denom = workingDays - leave;
  if (denom <= 0) return null;
  return new D(present + late).div(denom).times(100).toFixed(2, Decimal.ROUND_HALF_UP);
}

export const REPORT_NOTES: readonly string[] = [
  'Working day: a date that is not a weekly off (Sunday by default) and has at least one attendance record for the class and section. School-wide closures therefore never reduce anyone\'s percentage.',
  'Attendance % = (present + late) / (working days - leave) x 100, rounded half-up to 2 decimals. Leave is excluded from both the numerator and the denominator.',
  'not_recorded means no record exists for the student on a working day. It is pending review and is never counted as absent, but it stays in the denominator until the teacher records or closes the day.',
  'Records dated on a weekly off are not counted in any total (see excluded_records).',
];
