import { addDays, datesFrom, mondayOf, weekdayIndex } from '../domain/dates';
import { BLOCKING_LEAVE_STATUSES, type IsoDate, type Role } from '../domain/types';
import { needOn } from './days';
import type { SchedulerInput } from './types';

/**
 * Auto placement of 年假 (預排休 剩餘年假天數): pure, deterministic (no random, ties broken by the rules
 * below), so a re-run on the same data gives the same days.
 *
 * Ranking of the candidate days of one person (first rule that differs wins):
 *   1. surplus, highest first: people of the person's role who are free that day (employed, no leave of
 *      any blocking status, at least one shift they may work and are not marked 不排) minus the day's
 *      minimum for the role (Σ over both shifts of `needOn(...).min`, so 國定假日 / 除夕 / 加班日 rules apply).
 *      Only days with surplus >= 1 are valid, so taking the person off never opens a gap by itself.
 *      The surplus is recounted after every placement, so two people do not pile onto the same day.
 *   2. weekday before Saturday / Sunday;
 *   3. fewer leave days of the person already in the same Monday–Sunday week;
 *   4. farther from the person's nearest other 年假 day (manual or placed);
 *   5. earlier date.
 * Never a day that already has leave of the person, an overtime day, a day the person cannot work, a day
 * over the daily leave cap of the role (`dailyCap`, same caps as registration), or a 補班 day (those arrive
 * as 不排 marks).  People take turns one day at a time (staff order), so a scarce good day is shared fairly.
 */
export interface AnnualPlacement {
  staffId: string;
  date: IsoDate;
}

export interface AnnualShortfall {
  staffId: string;
  /** Days that were asked for. */
  wanted: number;
  placed: number;
}

export interface AnnualResult {
  placements: AnnualPlacement[];
  shortfalls: AnnualShortfall[];
}


export function allocateAnnualLeave(
  input: SchedulerInput,
  /** staffId -> days still to place (already net of the manual 年假). */
  toPlace: ReadonlyMap<string, number>,
  dailyCap: (role: Role, date: IsoDate) => number,
): AnnualResult {
  const dates = datesFrom(input.startDate, input.days);
  const special = new Map((input.specialDays ?? []).map((d) => [d.date, d]));
  const staffById = new Map(input.staff.map((s) => [s.id, s]));
  const blocking = input.leaves.filter((l) => BLOCKING_LEAVE_STATUSES.includes(l.status));
  /** `${staffId}/${date}` -> whole-day leave (kept current as days are placed). */
  const off = new Set(blocking.map((l) => `${l.staffId}/${l.date}`));
  const annual = new Map<string, IsoDate[]>();
  for (const l of blocking) if (l.type === 'annual') annual.set(l.staffId, [...(annual.get(l.staffId) ?? []), l.date]);
  const unavailable = new Set(input.unavailability.map((u) => `${u.staffId}/${u.date}/${u.shift}`));

  const employed = (id: string, date: IsoDate) => {
    const s = staffById.get(id)!;
    return (!s.startDate || date >= s.startDate) && (!s.endDate || date <= s.endDate);
  };
  /** Can the person work some shift that day (a late shift is closed on an early-only day)? */
  const canWork = (id: string, date: IsoDate) => {
    const s = staffById.get(id)!;
    const closedLate = special.get(date)?.kind === 'earlyOnly';
    return s.allowedShifts.some((sh) => !(closedLate && sh === 'late') && !unavailable.has(`${id}/${date}/${sh}`));
  };
  const free = (id: string, date: IsoDate) => employed(id, date) && !off.has(`${id}/${date}`) && canWork(id, date);

  const minOf = (role: Role, date: IsoDate) =>
    (['early', 'late'] as const).reduce((n, sh) => n + needOn(input.requirements, special.get(date), date, sh, role).min, 0);
  const surplus = (role: Role, date: IsoDate) =>
    input.staff.filter((s) => s.role === role && free(s.id, date)).length - minOf(role, date);
  const leaveOn = (role: Role, date: IsoDate) =>
    input.staff.filter((s) => s.role === role && off.has(`${s.id}/${date}`)).length;

  const weekLeaves = (id: string, date: IsoDate) => {
    const monday = mondayOf(date);
    let n = 0;
    for (let i = 0; i < 7; i++) if (off.has(`${id}/${addDays(monday, i)}`)) n++;
    return n;
  };
  const gapToNearest = (id: string, date: IsoDate) => {
    const mine = annual.get(id) ?? [];
    if (!mine.length) return Infinity;
    return Math.min(...mine.map((d) => Math.abs(Date.parse(d) - Date.parse(date)) / 86_400_000));
  };

  const left = new Map([...toPlace].filter(([id, n]) => n > 0 && staffById.has(id)));
  const placed = new Map<string, number>();
  const placements: AnnualPlacement[] = [];
  const stuck = new Set<string>();

  for (;;) {
    let progress = false;
    for (const s of input.staff) {
      if ((left.get(s.id) ?? 0) <= 0 || stuck.has(s.id)) continue;
      const valid = dates.filter(
        (d) =>
          special.get(d)?.kind !== 'overtime' &&
          free(s.id, d) &&
          surplus(s.role, d) >= 1 &&
          leaveOn(s.role, d) < dailyCap(s.role, d),
      );
      if (!valid.length) {
        stuck.add(s.id);
        continue;
      }
      const key = (d: IsoDate) => ({
        d,
        surplus: surplus(s.role, d),
        weekend: weekdayIndex(d) >= 5 ? 1 : 0,
        week: weekLeaves(s.id, d),
        gap: gapToNearest(s.id, d),
      });
      const best = valid
        .map(key)
        .sort((a, b) => b.surplus - a.surplus || a.weekend - b.weekend || a.week - b.week || (a.gap === b.gap ? 0 : b.gap > a.gap ? 1 : -1) || a.d.localeCompare(b.d))[0];
      off.add(`${s.id}/${best.d}`);
      annual.set(s.id, [...(annual.get(s.id) ?? []), best.d]);
      placements.push({ staffId: s.id, date: best.d });
      left.set(s.id, left.get(s.id)! - 1);
      placed.set(s.id, (placed.get(s.id) ?? 0) + 1);
      progress = true;
    }
    if (!progress) break;
  }

  const shortfalls = [...toPlace]
    .filter(([id, n]) => n > 0 && staffById.has(id) && (placed.get(id) ?? 0) < n)
    .map(([staffId, wanted]) => ({ staffId, wanted, placed: placed.get(staffId) ?? 0 }));
  return { placements: placements.sort((a, b) => a.date.localeCompare(b.date) || a.staffId.localeCompare(b.staffId)), shortfalls };
}

