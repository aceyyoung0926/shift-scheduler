import { addDays } from '../domain/dates';
import type { IsoDate, Role } from '../domain/types';
import { ROLES, SHIFTS, type Board } from './board';
import { countsAsWeekend } from './days';
import { holidaysInWeek, type RosterState } from './state';
import { SCORE_ORDER, type Flag, type Score } from './types';

/** -1 if a is better (lower), 1 if worse, 0 if equal, comparing rule by rule. */
export function compareScores(a: Score, b: Score): number {
  for (const k of SCORE_ORDER) if (a[k] !== b[k]) return a[k] < b[k] ? -1 : 1;
  return 0;
}

/**
 * Per-week day targets: the rule's target minus 特休/年假 days that week and minus one per overtime day (國定假日:
 * 初一 / 初二) in that week (owner 2026-12-21: the week of 初一 + 初二 has 5 − 2 = 3 regular days),
 * capped by the days the person could work at all and by the week limit less
 * any overtime days they signed up for. Overtime days themselves do not count
 * toward the target (plan §3.6). Only whole weeks count.
 */
export function weekTargets(state: RosterState): { weekStart: IsoDate; staffId: string; target: number; min: number }[] {
  const { input, dates } = state;
  const out: { weekStart: IsoDate; staffId: string; target: number; min: number }[] = [];
  for (let w = 0; w + 7 <= dates.length; w += 7) {
    const week = dates.slice(w, w + 7);
    const regular = week.filter((d) => !state.isOvertimeDay(d));
    for (const s of input.staff) {
      const paidLeave = regular.filter((d) => {
        const kind = state.leaveOn(s.id, d);
        return kind === 'special' || kind === 'annual';
      }).length;
      const available = regular.filter((d) => state.isAvailableDay(s.id, d)).length;
      const overtime = week.filter((d) => state.isOvertimeDay(d) && state.signedUpOn(s.id, d)).length;
      const holidays = holidaysInWeek(state.specialByDate, week[0]);
      const target = Math.max(
        0,
        Math.min(input.rules.targetDaysPerWeek - holidays - paidLeave, available, input.rules.maxDaysPerWeek - overtime),
      );
      out.push({ weekStart: week[0], staffId: s.id, target, min: weekMin(state, target) });
    }
  }
  return out;
}

/** The flexible lower bound of a week: the target less the slack the 每週上班下限 allows (the target itself when the input sets none). */
export function weekMin(state: RosterState, target: number): number {
  const min = state.input.rules.minDaysPerWeek;
  return min === undefined ? target : Math.max(0, target - Math.max(0, state.input.rules.targetDaysPerWeek - min));
}

/** Roster-independent facts the score needs; computed once per run. */
export interface ScoringContext {
  targets: ReturnType<typeof weekTargets>;
  /** Each period date paired with the day before it. */
  datePairs: [IsoDate, IsoDate][];
  /** weekStart -> the dates of that week that count toward the target (overtime days left out). */
  weekDates: Map<IsoDate, IsoDate[]>;
  weekendDates: IsoDate[];
  /** staffId -> weekend days the person could work. */
  weekendAvailable: Map<string, number>;
}

export function scoringContext(state: RosterState): ScoringContext {
  const weekendDates = state.dates.filter((d) => countsAsWeekend(state.specialByDate.get(d), d));
  const targets = weekTargets(state);
  return {
    targets,
    datePairs: state.dates.map((d) => [d, addDays(d, -1)]),
    weekDates: new Map(
      targets.map((t) => [
        t.weekStart,
        Array.from({ length: 7 }, (_, i) => addDays(t.weekStart, i)).filter((d) => !state.isOvertimeDay(d)),
      ]),
    ),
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

  let totalDeviation = 0;
  for (const s of staff) {
    const target = state.periodTarget(s.id);
    if (target !== null) totalDeviation += Math.abs(state.regularDays(s.id) - target);
  }

  let missingTotal = 0;
  let idealShortfall = 0;
  for (const date of dates) {
    for (const shift of SHIFTS) {
      for (const role of ROLES) {
        const need = state.need(date, shift, role);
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
  let weekOutOfBand = 0;
  const banded = input.rules.minDaysPerWeek !== undefined;
  for (const t of targets) {
    let days = 0;
    for (const d of ctx.weekDates.get(t.weekStart)!) if (state.shiftOn(t.staffId, d)) days++;
    weekDeviation += Math.abs(days - t.target);
    if (banded) weekOutOfBand += Math.max(0, t.min - days);
  }

  // Weekend fairness within a role: compare each person's weekend days with
  // their share of the role's total, in proportion to weekend days they were
  // available (so leave does not count against anyone).
  let spread = 0;
  for (const w of weekendShares(state, ctx)) spread += (w.worked - w.expected) ** 2;

  let shiftBalance = 0;
  for (const b of shiftCounts(state)) shiftBalance += (b.early - b.late) ** 2;

  return {
    totalDeviation,
    missingTotal,
    weekOutOfBand,
    lateThenEarly,
    weekDeviation,
    idealShortfall,
    weekendSpread: Math.round(spread * 100),
    shiftBalance,
  };
}

/**
 * Weekend fairness within a role (the score's `weekendSpread`): each person's weekend days next to their share of
 * the role's total, in proportion to the weekend days they were available (leave does not count against anyone).
 */
export function weekendShares(state: RosterState, ctx: ScoringContext): { staffId: string; role: Role; worked: number; expected: number }[] {
  const out: { staffId: string; role: Role; worked: number; expected: number }[] = [];
  for (const role of ROLES) {
    const people = state.input.staff.filter((s) => s.role === role);
    const worked = people.map((s) => ctx.weekendDates.filter((d) => state.shiftOn(s.id, d)).length);
    const avail = people.map((s) => ctx.weekendAvailable.get(s.id) ?? 0);
    const totalWorked = worked.reduce((a, b) => a + b, 0);
    const totalAvail = avail.reduce((a, b) => a + b, 0);
    if (!totalAvail) continue;
    people.forEach((s, i) => out.push({ staffId: s.id, role, worked: worked[i], expected: (totalWorked * avail[i]) / totalAvail }));
  }
  return out;
}

/** Early and late days of each person who may work both (the score's `shiftBalance`). */
export function shiftCounts(state: RosterState): { staffId: string; early: number; late: number }[] {
  return state.input.staff
    .filter((s) => s.allowedShifts.length >= 2)
    .map((s) => {
      let early = 0;
      let late = 0;
      for (const d of state.dates) {
        const sh = state.shiftOn(s.id, d);
        if (sh === 'early') early++;
        else if (sh === 'late') late++;
      }
      return { staffId: s.id, early, late };
    });
}

/** Flags for the preview: late-then-early days and weeks off target. */
export function softFlags(state: RosterState, ctx: ScoringContext): Flag[] {
  const flags: Flag[] = [];
  for (const s of state.input.staff) {
    for (const date of state.dates) {
      if (state.shiftOn(s.id, date) === 'early' && state.shiftOn(s.id, addDays(date, -1)) === 'late') {
        flags.push({ kind: 'lateThenEarly', date, staffId: s.id });
      }
    }
  }
  for (const t of ctx.targets) {
    let days = 0;
    for (const d of ctx.weekDates.get(t.weekStart)!) if (state.shiftOn(t.staffId, d)) days++;
    // With a weekly band only a week below its lower bound is worth showing; the legal ceiling is a hard rule.
    if (days < t.min || (state.input.rules.minDaysPerWeek === undefined && days !== t.target)) {
      flags.push({ kind: 'weekDays', weekStart: t.weekStart, staffId: t.staffId, days, target: t.target });
    }
  }
  return flags;
}

