import { addDays, weekdayIndex } from '../domain/dates';
import { isRegular, type IsoDate, type RosterEntry, type Staff, type SpecialDay } from '../domain/types';
import { needOn } from './days';
import type { Requirements } from './types';

/**
 * 補排年假 (the 主管's button on the 排班 page): puts 年假 days into an EXISTING draft roster. Nothing is
 * re-scheduled and nobody else moves: a placement only turns one of the person's working days into a day off.
 *
 * Day choice for one person, among `dates` (the period's days inside the 年假季) on which the person works and
 * the removal keeps the day at or above the minimum headcount of that shift and role (`needOn(...).min`, special
 * days applied) — first rule that differs wins:
 *   1. the day with the MOST people working (both shifts, every role, 補班 not counted);
 *   2. not a Monday;
 *   3. not next to another 年假 day of the person (existing or just placed);
 *   4. the earlier date.
 * Pure and deterministic. People take turns one day at a time in staff order, so a scarce good day is not
 * taken by the first person alone; the headcount is recounted after every placement.
 */
export interface AnnualFillInput {
  /** Candidate days: the period's days inside the 年假季. */
  dates: IsoDate[];
  staff: Staff[];
  /** The draft roster of the period (補班 rows are ignored). */
  roster: RosterEntry[];
  /** Days a person is already off whole-day (any blocking leave), `${staffId}/${date}`; the 年假 ones are also in `annualDays`. */
  off: ReadonlySet<string>;
  /** staffId → days that are already that person's 年假 (for the adjacency rule). */
  annualDays: ReadonlyMap<string, IsoDate[]>;
  specialDays: SpecialDay[];
  requirements: Requirements;
  /** staffId → days to place. */
  wanted: ReadonlyMap<string, number>;
}

/**
 * Why a person got fewer days than asked: `noWorkday` = no day of the season ∩ period left on which they work and are
 * not already off; `minHeadcount` = such days exist, but taking them off any of them drops that shift / role below
 * its minimum (Requirements).
 */
export type AnnualShortfallReason = 'noWorkday' | 'minHeadcount';

export interface AnnualFillResult {
  placements: { staffId: string; date: IsoDate }[];
  shortfalls: { staffId: string; wanted: number; placed: number; reason: AnnualShortfallReason }[];
}

export function planAnnualFill(input: AnnualFillInput): AnnualFillResult {
  const special = new Map(input.specialDays.map((d) => [d.date, d]));
  const roleOf = new Map(input.staff.map((s) => [s.id, s.role]));
  const entries = input.roster.filter((e) => isRegular(e) && roleOf.has(e.staffId));
  /** `${date}/${staffId}` → shift the person works (a person is on one shift a day). */
  const works = new Map<string, RosterEntry>();
  for (const e of entries) works.set(`${e.date}/${e.staffId}`, e);
  const alive = () => [...works.values()];

  const headcount = (date: IsoDate) => alive().filter((e) => e.date === date).length;
  const shiftCount = (date: IsoDate, shift: string, role: string) =>
    alive().filter((e) => e.date === date && e.shift === shift && roleOf.get(e.staffId) === role).length;

  const mine = new Map<string, IsoDate[]>([...input.annualDays].map(([id, d]) => [id, [...d]]));
  const left = new Map([...input.wanted].filter(([, n]) => n > 0));
  const placed = new Map<string, number>();
  const placements: AnnualFillResult['placements'] = [];
  const stuck = new Map<string, AnnualShortfallReason>();

  for (;;) {
    let progress = false;
    for (const s of input.staff) {
      if ((left.get(s.id) ?? 0) <= 0 || stuck.has(s.id)) continue;
      const free = input.dates.filter((d) => works.has(`${d}/${s.id}`) && !input.off.has(`${s.id}/${d}`) && special.get(d)?.kind !== 'overtime');
      const valid = free.filter((d) => {
        const e = works.get(`${d}/${s.id}`)!;
        return shiftCount(d, e.shift, s.role) - 1 >= needOn(input.requirements, special.get(d), d, e.shift, s.role).min;
      });
      if (!valid.length) {
        stuck.set(s.id, free.length ? 'minHeadcount' : 'noWorkday');
        continue;
      }
      const own = mine.get(s.id) ?? [];
      const adjacent = (d: IsoDate) => (own.includes(addDays(d, -1)) || own.includes(addDays(d, 1)) ? 1 : 0);
      const best = valid
        .map((d) => ({ d, n: headcount(d), monday: weekdayIndex(d) === 0 ? 1 : 0, adj: adjacent(d) }))
        .sort((a, b) => b.n - a.n || a.monday - b.monday || a.adj - b.adj || a.d.localeCompare(b.d))[0];
      works.delete(`${best.d}/${s.id}`);
      mine.set(s.id, [...own, best.d]);
      placements.push({ staffId: s.id, date: best.d });
      left.set(s.id, left.get(s.id)! - 1);
      placed.set(s.id, (placed.get(s.id) ?? 0) + 1);
      progress = true;
    }
    if (!progress) break;
  }

  return {
    placements: placements.sort((a, b) => a.date.localeCompare(b.date) || a.staffId.localeCompare(b.staffId)),
    shortfalls: [...input.wanted]
      .filter(([id, n]) => n > 0 && (placed.get(id) ?? 0) < n)
      .map(([staffId, wanted]) => ({ staffId, wanted, placed: placed.get(staffId) ?? 0, reason: stuck.get(staffId) ?? 'noWorkday' })),
  };
}
