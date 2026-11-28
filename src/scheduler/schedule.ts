import { addDays } from '../domain/dates';
import type { IsoDate, Role, ShiftCode } from '../domain/types';
import { dayTypeOf, RosterState } from './state';
import type { Assignment, Flag, Gap, ScheduleResult, SchedulerInput } from './types';

const SHIFTS: readonly ShiftCode[] = ['early', 'late'];
const ROLES: readonly Role[] = ['pharmacist', 'assistant'];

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

interface Slot {
  date: IsoDate;
  shift: ShiftCode;
  role: Role;
  min: number;
}

/**
 * Working roster: who is on each (date, shift), kept in step with the
 * hard-rule state.
 */
class Board {
  private readonly bySlot = new Map<string, string[]>();
  readonly totals = new Map<string, number>();

  constructor(readonly state: RosterState) {}

  private key(date: IsoDate, shift: ShiftCode) {
    return `${date}/${shift}`;
  }

  on(date: IsoDate, shift: ShiftCode): string[] {
    return this.bySlot.get(this.key(date, shift)) ?? [];
  }

  count(date: IsoDate, shift: ShiftCode, role: Role): number {
    return this.on(date, shift).filter((id) => this.state.staffById.get(id)!.role === role).length;
  }

  add(a: Assignment): void {
    const k = this.key(a.date, a.shift);
    this.bySlot.set(k, [...this.on(a.date, a.shift), a.staffId]);
    this.totals.set(a.staffId, (this.totals.get(a.staffId) ?? 0) + 1);
    this.state.assign(a);
  }

  remove(a: Assignment): void {
    const k = this.key(a.date, a.shift);
    this.bySlot.set(k, this.on(a.date, a.shift).filter((id) => id !== a.staffId));
    this.totals.set(a.staffId, (this.totals.get(a.staffId) ?? 1) - 1);
    this.state.unassign(a);
  }

  assignments(): Assignment[] {
    const out: Assignment[] = [];
    for (const date of this.state.dates) {
      for (const shift of SHIFTS) for (const staffId of this.on(date, shift)) out.push({ date, shift, staffId });
    }
    return out;
  }
}

/**
 * T8 scheduler: builds a roster that never breaks a hard rule and reaches each
 * shift's minimum headcount wherever possible; whatever cannot be filled is
 * reported as a gap. Structured so T9 can add soft-rule local search on top.
 */
export function schedule(input: SchedulerInput): ScheduleResult {
  const state = new RosterState(input);
  const board = new Board(state);
  const random = seededRandom(input.seed ?? 1);
  const staff = input.staff;

  const slotsOf = (date: IsoDate): Slot[] =>
    SHIFTS.flatMap((shift) =>
      ROLES.map((role) => ({ date, shift, role, min: input.requirements[dayTypeOf(date)][shift][role].min })),
    ).filter((s) => s.min > 0);

  const candidates = (slot: Slot) =>
    staff.filter((s) => s.role === slot.role && state.canAssign(s.id, slot.date, slot.shift));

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
    return board.count(a.date, a.shift, role) > input.requirements[dayTypeOf(a.date)][a.shift][role].min;
  };
  const RELIEVABLE = new Set(['tooManyDaysInWeek', 'tooManyConsecutiveDays', 'twoShiftsInADay']);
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
    for (const s of staff) {
      if (s.role !== slot.role) continue;
      const blockers = state.blockers(s.id, slot.date, slot.shift);
      if (!blockers.length || !blockers.every((b) => RELIEVABLE.has(b))) continue;
      const own = board
        .assignments()
        .filter((a) => a.staffId === s.id && Math.abs(Date.parse(a.date) - Date.parse(slot.date)) <= 6 * 86_400_000);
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

  // 3. Report.
  const assignments = board.assignments();
  const gaps: Gap[] = state.dates.flatMap((date) =>
    slotsOf(date)
      .map((s) => ({ date, shift: s.shift, role: s.role, missing: s.min - board.count(date, s.shift, s.role) }))
      .filter((g) => g.missing > 0),
  );
  const flags: Flag[] = assignments
    .filter((a) => a.shift === 'early' && state.shiftOn(a.staffId, addDays(a.date, -1)) === 'late')
    .map((a) => ({ kind: 'lateThenEarly', date: a.date, staffId: a.staffId }));

  return {
    assignments,
    gaps,
    flags,
    score: { missingTotal: gaps.reduce((n, g) => n + g.missing, 0), lateThenEarly: flags.length },
  };
}
