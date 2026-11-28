import { addDays, weekdayIndex } from '../domain/dates';
import type { IsoDate } from '../domain/types';
import { ROLES, SHIFTS, type Board } from './board';
import { dayTypeOf, type RosterState } from './state';
import { SCORE_ORDER, type Flag, type Score } from './types';

/** -1 if a is better (lower), 1 if worse, 0 if equal, comparing rule by rule. */
export function compareScores(a: Score, b: Score): number {
  for (const k of SCORE_ORDER) if (a[k] !== b[k]) return a[k] < b[k] ? -1 : 1;
  return 0;
}

const isWeekend = (date: IsoDate) => weekdayIndex(date) >= 5;

/**
 * Per-week day targets: the rule's target minus 特休/年假 days that week,
 * capped by the days the person could work at all. Only whole weeks count.
 */
export function weekTargets(state: RosterState): { weekStart: IsoDate; staffId: string; target: number }[] {
  const { input, dates } = state;
  const out: { weekStart: IsoDate; staffId: string; target: number }[] = [];
  for (let w = 0; w + 7 <= dates.length; w += 7) {
    const week = dates.slice(w, w + 7);
    for (const s of input.staff) {
      const paidLeave = week.filter((d) => {
        const kind = state.leaveOn(s.id, d);
        return kind === 'special' || kind === 'annual';
      }).length;
      const available = week.filter((d) => state.isAvailableDay(s.id, d)).length;
      const target = Math.max(
        0,
        Math.min(input.rules.targetDaysPerWeek - paidLeave, available, input.rules.maxDaysPerWeek),
      );
      out.push({ weekStart: week[0], staffId: s.id, target });
    }
  }
  return out;
}

/** Roster-independent facts the score needs; computed once per run. */
export interface ScoringContext {
  targets: ReturnType<typeof weekTargets>;
  /** Each period date paired with the day before it. */
  datePairs: [IsoDate, IsoDate][];
  /** weekStart -> the 7 dates of that week. */
  weekDates: Map<IsoDate, IsoDate[]>;
  weekendDates: IsoDate[];
  /** staffId -> weekend days the person could work. */
  weekendAvailable: Map<string, number>;
}

export function scoringContext(state: RosterState): ScoringContext {
  const weekendDates = state.dates.filter(isWeekend);
  const targets = weekTargets(state);
  return {
    targets,
    datePairs: state.dates.map((d) => [d, addDays(d, -1)]),
    weekDates: new Map(targets.map((t) => [t.weekStart, Array.from({ length: 7 }, (_, i) => addDays(t.weekStart, i))])),
    weekendDates,
    weekendAvailable: new Map(
      state.input.staff.map((s) => [s.id, weekendDates.filter((d) => state.isAvailableDay(s.id, d)).length]),
    ),
  };
}

/** Scores a roster on the soft rules. */
export function evaluate(state: RosterState, board: Board, ctx: ScoringContext): Score {
  const { input, dates } = state;
  const staff = input.staff;
  const targets = ctx.targets;

  let missingTotal = 0;
  let idealShortfall = 0;
  for (const date of dates) {
    for (const shift of SHIFTS) {
      for (const role of ROLES) {
        const need = input.requirements[dayTypeOf(date)][shift][role];
        const have = board.count(date, shift, role);
        missingTotal += Math.max(0, need.min - have);
        idealShortfall += Math.max(0, need.ideal - have);
      }
    }
  }

  let lateThenEarly = 0;
  for (const s of staff) {
    for (const [date, prev] of ctx.datePairs) {
      if (state.shiftOn(s.id, date) === 'early' && state.shiftOn(s.id, prev) === 'late') lateThenEarly++;
    }
  }

  let weekDeviation = 0;
  for (const t of targets) {
    let days = 0;
    for (const d of ctx.weekDates.get(t.weekStart)!) if (state.shiftOn(t.staffId, d)) days++;
    weekDeviation += Math.abs(days - t.target);
  }

  // Weekend fairness within a role: compare each person's weekend days with
  // their share of the role's total, in proportion to weekend days they were
  // available (so leave does not count against anyone).
  let spread = 0;
  for (const role of ROLES) {
    const people = staff.filter((s) => s.role === role);
    const worked = people.map((s) => ctx.weekendDates.filter((d) => state.shiftOn(s.id, d)).length);
    const avail = people.map((s) => ctx.weekendAvailable.get(s.id) ?? 0);
    const totalWorked = worked.reduce((a, b) => a + b, 0);
    const totalAvail = avail.reduce((a, b) => a + b, 0);
    if (!totalAvail) continue;
    people.forEach((_, i) => {
      const expected = (totalWorked * avail[i]) / totalAvail;
      spread += (worked[i] - expected) ** 2;
    });
  }

  let shiftBalance = 0;
  for (const s of staff) {
    if (s.allowedShifts.length < 2) continue;
    let early = 0;
    let late = 0;
    for (const d of dates) {
      const sh = state.shiftOn(s.id, d);
      if (sh === 'early') early++;
      else if (sh === 'late') late++;
    }
    shiftBalance += (early - late) ** 2;
  }

  return {
    missingTotal,
    lateThenEarly,
    weekDeviation,
    idealShortfall,
    weekendSpread: Math.round(spread * 100),
    shiftBalance,
  };
}

/** Flags for the preview: late-then-early days and weeks off target. */
export function softFlags(state: RosterState, targets: ReturnType<typeof weekTargets>): Flag[] {
  const flags: Flag[] = [];
  for (const s of state.input.staff) {
    for (const date of state.dates) {
      if (state.shiftOn(s.id, date) === 'early' && state.shiftOn(s.id, addDays(date, -1)) === 'late') {
        flags.push({ kind: 'lateThenEarly', date, staffId: s.id });
      }
    }
  }
  for (const t of targets) {
    let days = 0;
    for (let i = 0; i < 7; i++) if (state.shiftOn(t.staffId, addDays(t.weekStart, i))) days++;
    if (days !== t.target) flags.push({ kind: 'weekDays', weekStart: t.weekStart, staffId: t.staffId, days, target: t.target });
  }
  return flags;
}

