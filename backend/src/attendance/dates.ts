import { FieldError } from '../common/errors/api-error';

/** Calendar helpers. Dates are 'YYYY-MM-DD' strings in school time. Every school is in Pakistan, which has one zone and no clock changes. */
export const SCHOOL_TZ = 'Asia/Karachi';
/** A phone clock may run a little ahead of the server. */
export const CLOCK_TOLERANCE_MS = 5 * 60_000;

const fmt = new Intl.DateTimeFormat('en-GB', { timeZone: SCHOOL_TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });

function local(at: Date) {
  const p: Record<string, string> = {};
  for (const part of fmt.formatToParts(at)) p[part.type] = part.value;
  return { date: `${p.year}-${p.month}-${p.day}`, ms: ((Number(p.hour) * 60 + Number(p.minute)) * 60 + Number(p.second)) * 1000 + at.getUTCMilliseconds() };
}

export const schoolDate = (at: Date): string => local(at).date;

/** Present up to and including the cut-off (08:30:00.000), late after it. */
export function scanStatus(at: Date, cutoff: string): 'present' | 'late' {
  const [h, m] = cutoff.split(':').map(Number);
  return local(at).ms <= (h * 60 + m) * 60_000 ? 'present' : 'late';
}

export const toDb = (s: string): Date => new Date(`${s}T00:00:00.000Z`);
export const fromDb = (d: Date): string => d.toISOString().slice(0, 10);

export function isDate(s: unknown): s is string {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = toDb(s);
  return !Number.isNaN(d.getTime()) && fromDb(d) === s;
}

export function monthBounds(month: string): { from: string; to: string } {
  const [y, m] = month.split('-').map(Number);
  return { from: `${month}-01`, to: fromDb(new Date(Date.UTC(y, m, 0))) };
}

export interface DayRules { today: string; weeklyOff: readonly number[]; sessionStart: string; sessionEnd: string }
export type DayProblem = 'future_date' | 'weekly_off' | 'outside_session';
const MESSAGES: Record<DayProblem, string> = {
  future_date: 'Attendance cannot be taken for a future date',
  weekly_off: 'This is a weekly off day, so attendance is not taken',
  outside_session: 'This date is outside the class\'s academic session',
};

/** Why attendance cannot be recorded on this day, or null. */
export function dayProblem(date: string, r: DayRules): DayProblem | null {
  if (date > r.today) return 'future_date';
  if (date < r.sessionStart || date > r.sessionEnd) return 'outside_session';
  return r.weeklyOff.includes(toDb(date).getUTCDay()) ? 'weekly_off' : null;
}
export const dayError = (p: DayProblem): FieldError => ({ field: 'date', code: p, message: MESSAGES[p] });
