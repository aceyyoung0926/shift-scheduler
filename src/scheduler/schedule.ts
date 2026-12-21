import { addDays } from '../domain/dates';
import type { IsoDate, ShiftCode } from '../domain/types';
import { Board, ROLES, SHIFTS, type Slot } from './board';
import { DEFAULT_IMPROVE, improve, type ImproveOptions } from './improve';
import { compareScores, evaluate, scoringContext, softFlags } from './score';
import { RosterState } from './state';
import { gapsOf } from './review';
import type { Assignment, ScheduleResult, SchedulerInput } from './types';

/** Small seeded PRNG (mulberry32): reproducible tie-breaking. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Builds a roster that never breaks a hard rule: first reaching each shift's
 * minimum wherever possible (constructive pass + repair), then improving the
 * soft rules in priority order by local search. What cannot be filled is
 * reported as a gap.
 */
export function schedule(input: SchedulerInput, options: Partial<ImproveOptions> = {}): ScheduleResult {
  const state = new RosterState(input);
  const board = new Board(state);
  const random = seededRandom(input.seed ?? 1);
  const staff = state.scopedStaff;
  const roles = ROLES.filter((r) => !input.scope || r === input.scope);

  const slotsOf = (date: IsoDate): Slot[] =>
    SHIFTS.flatMap((shift) =>
      roles.map((role) => ({ date, shift, role, min: state.need(date, shift, role).min })),
    ).filter((s) => s.min > 0);

  // The late-shift ceiling is hard: a slot with no room has no candidates, so it stays a gap.
  const candidates = (slot: Slot) =>
    board.hasRoom(slot.date, slot.shift) ? staff.filter((s) => s.role === slot.role && state.canAssign(s.id, slot.date, slot.shift)) : [];

  // Lower is better: spread the work, avoid late-then-early, keep the
  // single-shift specialists for their shift.
  const cost = (staffId: string, slot: Slot) => {
    const s = state.staffById.get(staffId)!;
    let c = 0;
    if (slot.shift === 'early' && state.shiftOn(staffId, addDays(slot.date, -1)) === 'late') c += 1000;
    c += state.daysInWeek(staffId, slot.date) * 10;
    c += state.streakBefore(staffId, slot.date) * 4;
    c += (board.totals.get(staffId) ?? 0) * 1;
    if (s.allowedShifts.length > 1) c += 2;
    return c + random();
  };

  // 0. Overtime sign-ups go in first and stay fixed, so regular days are
  //    planned around them (they count toward the week and streak limits).
  //    A sign-up that would break a hard rule is left out.
  //    With a scope, the other role's sign-ups are already among the kept cells (or were taken off by hand).
  for (const o of [...(input.overtime ?? [])].sort((a, b) => a.date.localeCompare(b.date))) {
    if (state.inScope(o.staffId) && state.canAssign(o.staffId, o.date, o.shift)) board.add({ date: o.date, shift: o.shift, staffId: o.staffId });
  }
  // 0b. Hand-set cells of the previous draft are kept as they are, even one that breaks a rule (the preview
  //     reports it, as for any manual edit); everything else is planned around them.
  for (const f of [...(input.fixed ?? [])].sort((a, b) => a.date.localeCompare(b.date))) {
    if (!state.staffById.has(f.staffId) || state.shiftOn(f.staffId, f.date) === f.shift) continue;
    board.add({ date: f.date, shift: f.shift, staffId: f.staffId });
  }

  // 1. Constructive pass, day by day; within a day, always serve the slot
  //    with the fewest remaining candidates first.
  for (const date of state.dates) {
    const open = slotsOf(date);
    for (;;) {
      const needy = open
        .filter((s) => board.count(s.date, s.shift, s.role) < s.min)
        .map((s) => ({ slot: s, cands: candidates(s) }))
        .filter((x) => x.cands.length > 0)
        .sort((a, b) => a.cands.length - b.cands.length);
      if (!needy.length) break;
      const { slot, cands } = needy[0];
      const best = cands.map((s) => ({ id: s.id, c: cost(s.id, slot) })).sort((a, b) => a.c - b.c)[0];
      board.add({ date: slot.date, shift: slot.shift, staffId: best.id });
    }
  }

  // 2. Repair: for a slot still short, free someone by taking one of their
  //    nearby shifts away, either from a slot above its minimum or handing it
  //    to a substitute who can take it.
  const surplus = (a: Assignment) => {
    const role = state.staffById.get(a.staffId)!.role;
    return board.count(a.date, a.shift, role) > state.need(a.date, a.shift, role).min;
  };
  const RELIEVABLE = new Set(['tooManyDaysInWeek', 'tooManyConsecutiveDays', 'twoShiftsInADay', 'periodDaysOver', 'holidayWeekOver']);
  for (let round = 0; round < 3; round++) {
    let progress = false;
    for (const date of state.dates) {
      for (const slot of slotsOf(date)) {
        while (board.count(date, slot.shift, slot.role) < slot.min) {
          if (!tryRelieve(slot)) break;
          progress = true;
        }
      }
    }
    if (!progress) break;
  }

  function tryRelieve(slot: Slot): boolean {
    if (!board.hasRoom(slot.date, slot.shift)) return false;
    for (const s of staff) {
      if (s.role !== slot.role) continue;
      const blockers = state.blockers(s.id, slot.date, slot.shift);
      if (!blockers.length || !blockers.every((b) => RELIEVABLE.has(b))) continue;
      const own = board
        .assignments()
        .filter((a) => a.staffId === s.id && !state.isOvertimeDay(a.date) && !state.isFixed(a) && Math.abs(Date.parse(a.date) - Date.parse(slot.date)) <= 6 * 86_400_000);
      for (const a of own) {
        const wasSurplus = surplus(a);
        board.remove(a);
        if (state.canAssign(s.id, slot.date, slot.shift)) {
          board.add({ date: slot.date, shift: slot.shift, staffId: s.id });
          if (wasSurplus) return true;
          const sub = staff.find(
            (o) => o.id !== s.id && o.role === s.role && state.canAssign(o.id, a.date, a.shift),
          );
          if (sub) {
            board.add({ date: a.date, shift: a.shift, staffId: sub.id });
            return true;
          }
          board.remove({ date: slot.date, shift: slot.shift, staffId: s.id });
        }
        board.add(a);
      }
    }
    return false;
  }

  // 2b. 每期上班天數: everyone is brought up to their exact target (the ceiling was kept all along).
  topUpPeriodDays(state, board, random);

  // 3. Soft rules.
  const ctx = scoringContext(state);
  improve(state, board, ctx, random, { ...DEFAULT_IMPROVE, ...options });

  // 4. Report.
  return { assignments: board.assignments(), gaps: gapsOf(board), flags: softFlags(state, ctx), score: evaluate(state, board, ctx) };
}

/**
 * Runs `schedule` with `tries` consecutive seeds (from `input.seed`) and keeps the best score in rule order, sharing
 * the time budget. 藥師排班 / 助理排班 search a much smaller roster, so a few restarts fit where one whole run did
 * and keep a one-role run from coming out worse than the whole period by bad luck of the seed.
 */
export function scheduleBestOf(input: SchedulerInput, tries: number, options: Partial<ImproveOptions> = {}): ScheduleResult & { seed: number } {
  const budget = options.timeLimitMs ?? DEFAULT_IMPROVE.timeLimitMs;
  const started = Date.now();
  let best: (ScheduleResult & { seed: number }) | null = null;
  for (let i = 0; i < Math.max(1, tries); i++) {
    const left = budget - (Date.now() - started);
    if (best && left < budget / (2 * tries)) break;
    const seed = (input.seed ?? 1) + i;
    const res = schedule({ ...input, seed }, { ...options, timeLimitMs: Math.max(1, Math.floor(left / (tries - i))) });
    if (!best || compareScores(res.score, best.score) < 0) best = { ...res, seed };
  }
  return best!;
}

/**
 * Brings every person who is below their 每期上班天數 target up to it, one day per person per round, each day on
 * the slot furthest below its ideal headcount (past the ideal only when nothing else is open). Only hard-rule
 * legal slots are used; someone with no legal slot left stays short and shows up as a violation.
 */
export function topUpPeriodDays(state: RosterState, board: Board, random: () => number): void {
  const staff = state.scopedStaff.filter((s) => state.periodTarget(s.id) !== null);
  for (let progress = true; progress; ) {
    progress = false;
    for (const s of staff) {
      if (!state.belowPeriodTarget(s.id)) continue;
      let best: { date: IsoDate; shift: ShiftCode; c: number } | null = null;
      for (const date of state.dates) {
        if (state.isOvertimeDay(date)) continue;
        for (const shift of SHIFTS) {
          if (!board.hasRoom(date, shift) || !state.canAssign(s.id, date, shift)) continue;
          const need = state.need(date, shift, s.role);
          const have = board.count(date, shift, s.role);
          if (have >= need.cap) continue;
          let c = (have - (have < need.min ? need.min : need.ideal)) * 5 + state.daysInWeek(s.id, date) * 10 + state.streakBefore(s.id, date) * 4;
          if (shift === 'early' && state.shiftOn(s.id, addDays(date, -1)) === 'late') c += 1000;
          if (s.allowedShifts.length > 1) c += 1;
          c += random();
          if (!best || c < best.c) best = { date, shift, c };
        }
      }
      if (best) {
        board.add({ date: best.date, shift: best.shift, staffId: s.id });
        progress = true;
      }
    }
  }
}
