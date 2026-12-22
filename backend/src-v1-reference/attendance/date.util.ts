/** Small timezone helpers built on Intl (no date libraries). Dates are 'YYYY-MM-DD' strings in the school's zone. */

export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const MAX_TEACHER_BACKDATE_DAYS = 7;

interface LocalParts { date: string; hour: number; minute: number; second: number; ms: number }

const fmtCache = new Map<string, Intl.DateTimeFormat>();
function formatter(tz: string): Intl.DateTimeFormat {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    fmtCache.set(tz, f);
  }
  return f;
}

export function localParts(instant: Date, tz: string): LocalParts {
  const p: Record<string, string> = {};
  for (const part of formatter(tz).formatToParts(instant)) p[part.type] = part.value;
  const ms = ((instant.getTime() % 1000) + 1000) % 1000;
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) % 24, minute: Number(p.minute), second: Number(p.second), ms };
}

export const localDateString = (instant: Date, tz: string): string => localParts(instant, tz).date;

export function parseHHmm(v: string): number {
  const m = /^(\d{2}):(\d{2})$/.exec(v);
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) throw new Error(`Invalid HH:mm value: ${v}`);
  return Number(m[1]) * 60 + Number(m[2]);
}

/** present when local time is at or before the cut-off (08:30:00.000 is present, 08:30:00.001 is late). */
export function classifyScan(scannedAt: Date, cutoffHHmm: string, tz: string): 'present' | 'late' {
  const p = localParts(scannedAt, tz);
  const elapsedMs = ((p.hour * 60 + p.minute) * 60 + p.second) * 1000 + p.ms;
  return elapsedMs <= parseHHmm(cutoffHHmm) * 60_000 ? 'present' : 'late';
}

export function isValidDateString(s: string): boolean {
  if (!DATE_RE.test(s)) return false;
  const d = new Date(`${s}T00:00:00.000Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** Value for a Postgres @db.Date column: UTC midnight of the local calendar date. */
export const dateToDb = (s: string): Date => new Date(`${s}T00:00:00.000Z`);
export const dbToDate = (d: Date): string => d.toISOString().slice(0, 10);

export function addDays(s: string, n: number): string {
  const d = dateToDb(s);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Teacher window: not in the future, not older than 7 days. Returns the violation or null. */
export function teacherDateViolation(date: string, today: string): 'future' | 'too_old' | null {
  if (date > today) return 'future';
  if (date < addDays(today, -MAX_TEACHER_BACKDATE_DAYS)) return 'too_old';
  return null;
}
