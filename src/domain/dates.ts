import type { IsoDate } from './types';

// Pure calendar arithmetic on YYYY-MM-DD strings. UTC is used internally only
// as a timezone-free calendar; callers decide what "today" is via Clock.

const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isIsoDate(value: string): boolean {
  if (!ISO_RE.test(value)) return false;
  return toIso(parse(value)) === value;
}

function parse(date: IsoDate): Date {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function toIso(d: Date): IsoDate {
  return d.toISOString().slice(0, 10);
}

// Calendar arithmetic is hot in the scheduler's inner loop; results are
// memoized (pure function, small domain).
const addDaysMemo = new Map<string, IsoDate>();

export function addDays(date: IsoDate, days: number): IsoDate {
  const key = `${date}|${days}`;
  let out = addDaysMemo.get(key);
  if (out === undefined) {
    const d = parse(date);
    d.setUTCDate(d.getUTCDate() + days);
    out = toIso(d);
    if (addDaysMemo.size > 50_000) addDaysMemo.clear();
    addDaysMemo.set(key, out);
  }
  return out;
}

/** 0 = Monday … 6 = Sunday. */
const weekdayMemo = new Map<IsoDate, number>();

export function weekdayIndex(date: IsoDate): number {
  let wd = weekdayMemo.get(date);
  if (wd === undefined) {
    wd = (parse(date).getUTCDay() + 6) % 7;
    if (weekdayMemo.size > 50_000) weekdayMemo.clear();
    weekdayMemo.set(date, wd);
  }
  return wd;
}

/** Monday of the week containing `date` (weeks run Monday–Sunday). */
export function mondayOf(date: IsoDate): IsoDate {
  return addDays(date, -weekdayIndex(date));
}

export function datesFrom(start: IsoDate, count: number): IsoDate[] {
  return Array.from({ length: count }, (_, i) => addDays(start, i));
}
