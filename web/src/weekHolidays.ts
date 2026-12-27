// The phone's week view shows published days without their special day (the weekRoster answer has it only on
// unpublished days). The six-week grid has it for every day, so the week borrows it from there: the copy on this
// device first, then one background request.

import type { PeriodGrid } from '../../src/app/getPeriodGrid';
import type { WeekRoster } from '../../src/app/getWeekRoster';
import type { NoteDay } from './holidayNote';
import { gridKey, gridKeysFor, type RosterCache } from './offline';

/** How long a stored grid is trusted for its holidays (the 重新整理 button always asks again). */
const FRESH_MS = 24 * 3_600_000;

const covers = (p: { startDate: string; endDate: string }, date: string) => p.startDate <= date && date <= p.endDate;

/** The published days, whose special day has to come from a grid. */
const missing = (week: WeekRoster): string[] => week.days.filter((d) => !d.unpublished).map((d) => d.date);

/** The period of `date`, as far as the stored current grid knows it. */
function periodOf(cache: RosterCache, date: string): string | undefined {
  return cache.load<PeriodGrid>(gridKey(undefined))?.data.periods.find((p) => covers(p, date))?.id;
}

/** The week's days with their special day, from what this device has. */
export function weekNoteDays(week: WeekRoster, cache: RosterCache): NoteDay[] {
  const known = new Map<string, NoteDay>();
  for (const date of missing(week)) {
    if (known.has(date)) continue;
    const id = periodOf(cache, date);
    const grid = id && cache.load<PeriodGrid>(gridKey(id))?.data;
    if (grid) for (const d of grid.dates) known.set(d.date, d);
  }
  return week.days.map((d) => {
    const from = d.unpublished ?? known.get(d.date);
    return { date: d.date, special: from?.special ?? null, ...(from?.paidHoliday === undefined ? {} : { paidHoliday: from.paidHoliday }) };
  });
}

/**
 * Reads the grids the week needs and stores them. `alive` = still the same person signed in (nothing is stored
 * otherwise). Rejects when the network does; the caller then simply keeps what is on screen.
 */
export async function loadWeekHolidays(
  week: WeekRoster,
  cache: RosterCache,
  fetchGrid: (periodId: string | undefined) => Promise<PeriodGrid>,
  now: () => number,
  alive: () => boolean,
  force = false,
): Promise<void> {
  const dates = missing(week);
  if (!dates.length) return;
  const since = now();
  const fresh = (key: string) => {
    const hit = cache.load<PeriodGrid>(key);
    return !!hit && (force ? hit.savedAt >= since : now() - hit.savedAt < FRESH_MS);
  };
  const read = async (id: string | undefined) => {
    const grid = await fetchGrid(id);
    if (alive()) for (const k of gridKeysFor(id, grid)) cache.save(k, grid, now());
  };
  if (!fresh(gridKey(undefined))) await read(undefined); // also says which periods there are
  for (const id of new Set(dates.map((d) => periodOf(cache, d)))) {
    if (id && alive() && !fresh(gridKey(id))) await read(id);
  }
}
