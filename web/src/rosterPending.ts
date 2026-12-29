import { currentWeekNotes } from '../../src/scheduler/weekNotes';
import type { ChangeOp, ChangedCell, DraftView } from '../../src/app/rosterAdmin';
import type { GridCell, PeriodGrid } from '../../src/app/getPeriodGrid';
import { computePeriodStats } from '../../src/app/periodStats';
import { newViolations } from '../../src/scheduler/checker';
import { reviewRoster } from '../../src/scheduler/review';
import type { Assignment, Violation } from '../../src/scheduler/types';
import type { RosterEntry, ShiftCode } from '../../src/domain/types';
import type { MoveSpec, Slot } from './rosterMove';

/**
 * Staged roster changes on the manager's page (drag-and-drop): pure logic.
 * Drops only change a local pending list; the grid, headcounts, statistics and
 * rule warnings are recomputed here from the server's `checkInput`, and
 * nothing is sent until the manager saves (one batch request).
 */

const same = (a: Slot, b: Slot) => a.date === b.date && a.shift === b.shift;

/**
 * Reduces the stack of drops to the net moves: the same person moved twice
 * becomes one move (A→B, B→C = A→C), a move back to where it started
 * disappears. The order of the survivors is the order of their first drop.
 */
export function netMoves(moves: MoveSpec[]): MoveSpec[] {
  const net: MoveSpec[] = [];
  for (const m of moves) {
    const i = net.findIndex((n) => n.staffId === m.staffId && same(n.to, m.from));
    if (i < 0) {
      net.push({ staffId: m.staffId, from: m.from, to: m.to });
    } else if (same(net[i].from, m.to)) {
      net.splice(i, 1);
    } else {
      net[i] = { staffId: m.staffId, from: net[i].from, to: m.to };
    }
  }
  return net;
}

/** The batch the server saves: every removal first, then every addition (so a slot freed by one move can be taken by another). */
export function changeOps(moves: MoveSpec[]): ChangeOp[] {
  const net = netMoves(moves);
  return [
    ...net.map((m): ChangeOp => ({ date: m.from.date, shift: m.from.shift, from: m.staffId })),
    ...net.map((m): ChangeOp => ({ date: m.to.date, shift: m.to.shift, to: m.staffId })),
  ];
}

const cellRef = (grid: PeriodGrid, shift: ShiftCode, staffId: string, date: string): { cells: GridCell[]; i: number } | null => {
  const i = grid.dates.findIndex((d) => d.date === date);
  const row = grid.shifts.find((s) => s.shift === shift)?.rows.find((r) => r.staffId === staffId);
  return i < 0 || !row ? null : { cells: row.cells, i };
};

/** Regular (non-補班) roster of a grid: what the checker and the statistics look at. */
export function assignmentsOf(grid: PeriodGrid): Assignment[] {
  return grid.shifts.flatMap((s) =>
    s.rows.flatMap((r) => r.cells.flatMap((c, i) => (c.kind === 'on' && !c.makeup ? [{ date: grid.dates[i].date, shift: s.shift, staffId: r.staffId }] : []))),
  );
}

/**
 * Recomputes everything derived from the grid cells (headcounts, the stats
 * rows, gaps / flags / violations / score) on a copy.
 */
export function recompute(view: DraftView): DraftView {
  const out = structuredClone(view);
  const { grid, checkInput: input } = out;
  const assignments = assignmentsOf(grid);
  for (const s of grid.shifts) {
    s.counts = grid.dates.map(() => ({ pharmacist: 0, assistant: 0 }));
    for (const r of s.rows) r.cells.forEach((c, i) => c.kind === 'on' && !c.makeup && s.counts[i][r.role]++);
  }
  const review = reviewRoster(input, assignments);
  const entries: RosterEntry[] = assignments.map((a) => ({ periodId: grid.period.id, ...a, source: 'manual', modifiedAt: null, originalStaffId: null }));
  grid.stats = computePeriodStats({
    dates: grid.dates.map((d) => d.date),
    people: grid.stats.rows.map((r) => ({ staffId: r.staffId, name: r.name, role: r.role, isMe: r.isMe })),
    roster: entries,
    leaves: input.leaves,
    specials: new Map((input.specialDays ?? []).map((d) => [d.date, d])),
    // Not in checkInput, which the scheduler reads: the grid has them for the note.
    paidHolidays: new Map(grid.dates.flatMap((d) => (d.paidHoliday === undefined ? [] : [[d.date, d.paidHoliday] as const]))),
    targetDaysPerWeek: input.rules.targetDaysPerWeek,
    maxDaysPerWeek: input.rules.maxDaysPerWeek,
    minDaysPerWeek: input.rules.minDaysPerWeek,
    periodDays: input.rules.periodDays,
    periodDeductDesignated: input.rules.periodDeductDesignated,
  });
  return { ...out, ...review, weekNotes: currentWeekNotes(input, assignments, out.savedWeekNotes ?? []) };
}

/** The server's draft with the staged moves applied (marked `pending`), everything derived recomputed. */
export function withPending(base: DraftView, moves: MoveSpec[], nowIso: string): DraftView {
  const net = netMoves(moves);
  if (!net.length) return base;
  const view = structuredClone(base);
  for (const m of net) {
    const from = cellRef(view.grid, m.from.shift, m.staffId, m.from.date);
    const to = cellRef(view.grid, m.to.shift, m.staffId, m.to.date);
    if (from) from.cells[from.i] = { kind: 'off', pending: 'from' };
    if (to) to.cells[to.i] = { kind: 'on', manual: { at: nowIso, originalName: null }, pending: 'to' };
  }
  return recompute(view);
}

/** Puts the server's authoritative cells (來源 marks and times) on a draft and drops the pending marks. */
export function settle(view: DraftView, cells: ChangedCell[]): DraftView {
  const out = structuredClone(view);
  for (const s of out.grid.shifts) {
    for (const r of s.rows) r.cells = r.cells.map((c) => (c.kind === 'on' ? { ...c, pending: undefined } : c.kind === 'off' ? { kind: 'off' as const } : c));
  }
  for (const c of cells) {
    const ref = cellRef(out.grid, c.shift, c.staffId, c.date);
    if (ref) ref.cells[ref.i] = c.cell;
  }
  return recompute(out);
}

/** Rule breaks the staged moves introduce compared with the saved roster (live while dragging; never blocking). */
export function pendingWarnings(base: DraftView, shown: DraftView): Violation[] {
  return base === shown ? [] : newViolations(base.violations, shown.violations);
}
