import type { Board } from './board';
import { ROLES, SHIFTS } from './board';
import { compareScores, evaluate, type ScoringContext } from './score';
import type { RosterState } from './state';
import type { Assignment, Score } from './types';

export interface ImproveOptions {
  /** Upper bound on attempted moves. */
  maxIterations: number;
  /** Stop after this many attempts in a row without a strict improvement. */
  patience: number;
  /** Wall-clock budget in milliseconds (Apps Script allows 6 minutes per run). */
  timeLimitMs: number;
}

export const DEFAULT_IMPROVE: ImproveOptions = { maxIterations: 60_000, patience: 15_000, timeLimitMs: 90_000 };

type Op = { kind: 'add' | 'remove'; a: Assignment };

/**
 * Local search on the soft rules. Every move keeps all hard rules (each add
 * is checked before it is applied); a move is kept when the score does not
 * get worse in rule order, so a lower-priority rule never buys a worse
 * higher-priority one. Equal-score moves are sometimes kept to cross plateaus.
 */
export function improve(
  state: RosterState,
  board: Board,
  ctx: ScoringContext,
  random: () => number,
  options: ImproveOptions = DEFAULT_IMPROVE,
): Score {
  // 藥師排班 / 助理排班: only the planned role's people and cells are ever proposed (the rest is fixed).
  const staff = state.scopedStaff;
  const roles = ROLES.filter((r) => !state.input.scope || r === state.input.scope);
  const dates = state.dates;
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(random() * xs.length)];
  const weekendSet = new Set(ctx.weekendDates);
  const isWeekend = (date: string) => weekendSet.has(date);

  /** Applies ops in order; on any illegal add, undoes everything. */
  const apply = (ops: Op[]): Op[] | null => {
    const done: Op[] = [];
    for (const op of ops) {
      if (op.kind === 'add') {
        const role = state.staffById.get(op.a.staffId)!.role;
        if (
          !state.canAssign(op.a.staffId, op.a.date, op.a.shift) ||
          !board.hasRoom(op.a.date, op.a.shift) ||
          board.count(op.a.date, op.a.shift, role) >= state.need(op.a.date, op.a.shift, role).cap
        ) {
          undo(done);
          return null;
        }
        board.add(op.a);
      } else {
        // Overtime sign-ups and hand-set cells are fixed: the search never takes one away.
        if (state.isOvertimeDay(op.a.date) || state.isFixed(op.a)) {
          undo(done);
          return null;
        }
        board.remove(op.a);
      }
      done.push(op);
    }
    return done;
  };
  const undo = (done: Op[]) => {
    for (const op of [...done].reverse()) {
      if (op.kind === 'add') board.remove(op.a);
      else board.add(op.a);
    }
  };

  // Week each date belongs to, and each person's target for it.
  const weekOf = new Map<string, string>();
  for (const t of ctx.targets) for (const d of ctx.weekDates.get(t.weekStart)!) weekOf.set(d, t.weekStart);
  const targetOf = new Map(ctx.targets.map((t) => [`${t.weekStart}/${t.staffId}`, t.target]));
  const daysThatWeek = (staffId: string, weekStart: string) =>
    ctx.weekDates.get(weekStart)!.filter((d) => state.shiftOn(staffId, d)).length;

  /** Targeted add: a shift below its ideal headcount, someone under their week target. */
  const proposeFill = (): Op[] | null => {
    const date = pick(dates);
    const shift = pick(SHIFTS);
    const short = roles.filter((role) => board.count(date, shift, role) < state.need(date, shift, role).ideal);
    if (!short.length) return null;
    const role = pick(short);
    const week = weekOf.get(date);
    const under = staff.filter(
      (s) =>
        s.role === role &&
        s.allowedShifts.includes(shift) &&
        !state.shiftOn(s.id, date) &&
        (!week || daysThatWeek(s.id, week) < (targetOf.get(`${week}/${s.id}`) ?? 0)),
    );
    if (!under.length) return null;
    return [{ kind: 'add', a: { date, shift, staffId: pick(under).id } }];
  };

  const proposeMove = (): Op[] | null => {
    const all = board.assignments().filter((a) => state.inScope(a.staffId));
    const r = random();
    // With a 每期上班天數 target nobody can gain a day, so adds become relocations (the person's total is kept).
    if (state.input.rules.periodDays !== undefined && r < 0.34) return r < 0.17 ? proposeTopUp() : all.length ? proposeRelocate(all) : null;
    if (r < 0.2) return proposeFill();
    if (r < 0.3 || !all.length) {
      // Add someone to a shift.
      return [{ kind: 'add', a: { date: pick(dates), shift: pick(SHIFTS), staffId: pick(staff).id } }];
    }
    const a = pick(all);
    const role = state.staffById.get(a.staffId)!.role;
    if (r < 0.34) return [{ kind: 'remove', a }];
    if (r < 0.5) {
      // Give the shift to someone else in the same role.
      const o = pick(staff.filter((s) => s.role === role && s.id !== a.staffId));
      return o ? [{ kind: 'remove', a }, { kind: 'add', a: { ...a, staffId: o.id } }] : null;
    }
    if (r < 0.6) {
      // Same person, other shift that day.
      const other = a.shift === 'early' ? 'late' : 'early';
      return [{ kind: 'remove', a }, { kind: 'add', a: { ...a, shift: other } }];
    }
    if (r < 0.7) {
      // Two people on the same day in the same role swap early/late: headcounts unchanged.
      const b = pick(
        all.filter((x) => x.date === a.date && x.shift !== a.shift && state.staffById.get(x.staffId)!.role === role),
      );
      return b ? trade(a, b) : null;
    }
    if (r < 0.76) return proposeWeekendBalance();
    if (r < 0.82) {
      // Trade a weekend shift for a weekday shift with someone in the same role.
      const weekendA = isWeekend(a.date);
      const b = pick(
        all.filter(
          (x) =>
            isWeekend(x.date) !== weekendA && x.staffId !== a.staffId && state.staffById.get(x.staffId)!.role === role,
        ),
      );
      return b ? trade(a, b) : null;
    }
    // Two people in the same role trade days.
    const b = pick(all.filter((x) => x.date !== a.date && x.staffId !== a.staffId && state.staffById.get(x.staffId)!.role === role));
    return b ? trade(a, b) : null;
  };

  /** Adds a day for someone still below their 每期上班天數 target. */
  function proposeTopUp(): Op[] | null {
    const short = staff.filter((s) => state.belowPeriodTarget(s.id));
    if (!short.length) return null;
    const s = pick(short);
    return [{ kind: 'add', a: { date: pick(dates), shift: pick(s.allowedShifts), staffId: s.id } }];
  }

  /**
   * Moves one of a person's regular days elsewhere: half the time onto a slot below its minimum / ideal headcount
   * (taking the day from a slot above its ideal), otherwise to any other day. The person's total stays the same.
   */
  function proposeRelocate(all: Assignment[]): Op[] | null {
    const a = pick(all);
    if (state.isOvertimeDay(a.date) || state.isFixed(a)) return null;
    const role = state.staffById.get(a.staffId)!.role;
    const person = state.staffById.get(a.staffId)!;
    if (random() < 0.5) {
      const date = pick(dates);
      const shift = pick(person.allowedShifts);
      if (date === a.date && shift === a.shift) return null;
      return [{ kind: 'remove', a }, { kind: 'add', a: { date, shift, staffId: a.staffId } }];
    }
    // From a slot above its ideal to a short one.
    const over = board.count(a.date, a.shift, role) > state.need(a.date, a.shift, role).ideal;
    if (!over) return null;
    const date = pick(dates);
    const shift = pick(person.allowedShifts);
    const need = state.need(date, shift, role);
    if (board.count(date, shift, role) >= need.ideal) return null;
    return [{ kind: 'remove', a }, { kind: 'add', a: { date, shift, staffId: a.staffId } }];
  }

  /**
   * Targeted weekend fairness: the person in a role furthest above their fair
   * share of weekends trades one weekend shift for a weekday shift of the one
   * furthest below.
   */
  function proposeWeekendBalance(): Op[] | null {
    const role = pick(roles);
    const people = staff.filter((s) => s.role === role);
    const worked = new Map(people.map((s) => [s.id, ctx.weekendDates.filter((d) => state.shiftOn(s.id, d)).length]));
    const avail = people.map((s) => ctx.weekendAvailable.get(s.id) ?? 0);
    const totalAvail = avail.reduce((x, y) => x + y, 0);
    if (!totalAvail) return null;
    const totalWorked = [...worked.values()].reduce((x, y) => x + y, 0);
    const excess = people.map((s, i) => ({ s, e: worked.get(s.id)! - (totalWorked * avail[i]) / totalAvail + random() * 0.01 }));
    excess.sort((x, y) => y.e - x.e);
    const hi = excess[0].s;
    const lo = excess[excess.length - 1].s;
    if (hi.id === lo.id) return null;
    const all = board.assignments().filter((a) => state.inScope(a.staffId));
    const a = pick(all.filter((x) => x.staffId === hi.id && isWeekend(x.date) && lo.allowedShifts.includes(x.shift)));
    const b = a && pick(all.filter((x) => x.staffId === lo.id && !isWeekend(x.date) && hi.allowedShifts.includes(x.shift)));
    return a && b ? trade(a, b) : null;
  }

  /** a's person takes b's shift and b's person takes a's: headcounts unchanged. */
  function trade(a: Assignment, b: Assignment): Op[] {
    return [
      { kind: 'remove', a },
      { kind: 'remove', a: b },
      { kind: 'add', a: { date: b.date, shift: b.shift, staffId: a.staffId } },
      { kind: 'add', a: { date: a.date, shift: a.shift, staffId: b.staffId } },
    ];
  }

  let current = evaluate(state, board, ctx);
  const started = Date.now();
  let sinceImprovement = 0;
  for (let i = 0; i < options.maxIterations && sinceImprovement < options.patience; i++) {
    if ((i & 255) === 0 && Date.now() - started > options.timeLimitMs) break;
    const move = proposeMove();
    const done = move && apply(move);
    if (!done) {
      sinceImprovement++;
      continue;
    }
    const next = evaluate(state, board, ctx);
    const cmp = compareScores(next, current);
    if (cmp < 0) {
      current = next;
      sinceImprovement = 0;
    } else if (cmp === 0 && random() < 0.5) {
      sinceImprovement++;
    } else {
      undo(done);
      sinceImprovement++;
    }
  }
  return current;
}
