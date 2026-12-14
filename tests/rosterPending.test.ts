import { describe, expect, it } from 'vitest';
import { defaultRequirementRows, loadRequirements } from '../src/app/requirements';
import type { DraftView } from '../src/app/rosterAdmin';
import type { GridCell, PeriodGrid } from '../src/app/getPeriodGrid';
import { computePeriodStats } from '../src/app/periodStats';
import { createPendingStack } from '../web/src/pendingStack';
import type { MoveSpec } from '../web/src/rosterMove';
import { assignmentsOf, changeOps, netMoves, pendingWarnings, settle, withPending } from '../web/src/rosterPending';
import { InMemoryRepository } from '../src/adapters/memory/InMemoryRepository';

const START = '2027-01-11'; // a Monday
const dates = Array.from({ length: 7 }, (_, i) => `2027-01-${11 + i}`);
const on: GridCell = { kind: 'on' };
const off: GridCell = { kind: 'off' };
const row = (staffId: string, role: 'pharmacist' | 'assistant', cells: GridCell[]) => ({ staffId, name: staffId, shortName: staffId, role, isMe: false, cells });
const slot = (i: number, shift: 'early' | 'late' = 'early') => ({ date: dates[i], shift });
const move = (staffId: string, from: ReturnType<typeof slot>, to: ReturnType<typeof slot>): MoveSpec => ({ staffId, from, to });

// p1 works early on Mon, Tue, Wed; a1 works early Mon. Every week needs a person, so a1/p1 moves change the checker output.
function draft(): DraftView {
  const grid = {
    period: { id: START, startDate: START, endDate: dates[6], status: 'scheduling' },
    periods: [],
    dates: dates.map((date, i) => ({ date, weekday: i, isToday: false, special: null })),
    shifts: [
      { shift: 'early', rows: [row('p1', 'pharmacist', [on, on, on, off, off, off, off]), row('a1', 'assistant', [on, off, off, off, off, off, off])], counts: [], mins: null, times: [] },
      { shift: 'late', rows: [row('p1', 'pharmacist', [off, off, off, off, off, off, off]), row('a1', 'assistant', [off, off, off, off, off, off, off])], counts: [], mins: null, times: [] },
    ],
    stats: { weeks: [START], rows: [{ staffId: 'p1', name: 'p1', role: 'pharmacist', isMe: false }, { staffId: 'a1', name: 'a1', role: 'assistant', isMe: false }] },
  } as unknown as PeriodGrid;
  const staff = ['p1', 'a1'].map((id) => ({
    id, name: id, shortName: id, role: id[0] === 'p' ? ('pharmacist' as const) : ('assistant' as const), allowedShifts: ['early', 'late'] as ('early' | 'late')[], email: '', startDate: null, endDate: null,
  }));
  const repo = new InMemoryRepository({ staff: [], periods: [], roster: [], requirements: defaultRequirementRows().map((r) => ({ ...r, min: 1, ideal: 1 })) });
  const checkInput = {
    startDate: START, days: 7, staff, requirements: loadRequirements(repo), leaves: [], unavailability: [], history: [], specialDays: [], overtime: [],
    rules: { maxDaysPerWeek: 5, maxConsecutiveDays: 6, targetDaysPerWeek: 4, periodDays: undefined },
  };
  return { grid, checkInput, gaps: [], flags: [], violations: [], score: {}, staff: [], pendingLeaves: 0 } as unknown as DraftView;
}

describe('staged roster moves', () => {
  it('reduces the stack to net moves: same person moved twice, and moved back', () => {
    expect(netMoves([move('p1', slot(0), slot(3)), move('p1', slot(3), slot(4))])).toEqual([move('p1', slot(0), slot(4))]);
    expect(netMoves([move('p1', slot(0), slot(3)), move('p1', slot(3), slot(0))])).toEqual([]);
    const two = [move('p1', slot(0), slot(3)), move('a1', slot(0), slot(2))];
    expect(netMoves(two)).toEqual(two);
    // a shift-type change then a day move is one move
    expect(netMoves([move('p1', slot(0), slot(0, 'late')), move('p1', slot(0, 'late'), slot(5, 'late'))])).toEqual([move('p1', slot(0), slot(5, 'late'))]);
  });

  it('sends every removal before every addition (one batch)', () => {
    expect(changeOps([move('p1', slot(0), slot(3)), move('a1', slot(0), slot(2))])).toEqual([
      { date: dates[0], shift: 'early', from: 'p1' },
      { date: dates[0], shift: 'early', from: 'a1' },
      { date: dates[3], shift: 'early', to: 'p1' },
      { date: dates[2], shift: 'early', to: 'a1' },
    ]);
    expect(changeOps([])).toEqual([]);
  });

  it('applies the moves locally: cells marked pending, headcounts and statistics recomputed, base untouched', () => {
    const base = draft();
    const snapshot = JSON.stringify(base);
    const view = withPending(base, [move('p1', slot(0), slot(3))], '2027-01-10T00:00:00Z');
    const early = view.grid.shifts[0];
    expect(early.rows[0].cells.map((c) => c.kind)).toEqual(['off', 'on', 'on', 'on', 'off', 'off', 'off']);
    expect(early.rows[0].cells[0]).toMatchObject({ kind: 'off', pending: 'from' });
    expect(early.rows[0].cells[3]).toMatchObject({ kind: 'on', pending: 'to', manual: { originalName: null } });
    expect(early.counts.map((c) => c.pharmacist)).toEqual([0, 1, 1, 1, 0, 0, 0]);
    expect(early.counts.map((c) => c.assistant)).toEqual([1, 0, 0, 0, 0, 0, 0]);
    expect(view.grid.stats.rows[0].totalDays).toBe(3);
    expect(JSON.stringify(base)).toBe(snapshot);
    expect(withPending(base, [], 'x')).toBe(base);
    expect(withPending(base, [move('p1', slot(0), slot(3)), move('p1', slot(3), slot(0))], 'x')).toBe(base);
  });

  it('shows what the moves break before saving, and nothing when nothing changed', () => {
    const base = draft();
    // p1 off on Monday leaves the Monday early shift without a pharmacist
    const view = withPending(base, [move('p1', slot(0), slot(4))], 'x');
    expect(view.gaps.some((g) => g.date === dates[0] && g.shift === 'early' && g.role === 'pharmacist')).toBe(true);
    expect(pendingWarnings(base, base)).toEqual([]);
    const v = (rule: string, date: string) => ({ rule, date, staffId: 'p1', message: rule }) as never;
    const shown = { ...view, violations: [v('onLeave', dates[1]), v('tooManyDaysInWeek', dates[2])] };
    expect(pendingWarnings({ ...base, violations: [v('onLeave', dates[1])] }, shown).map((x) => x.rule)).toEqual(['tooManyDaysInWeek']);
  });

  it('settle takes the server cells and drops the pending marks', () => {
    const view = withPending(draft(), [move('p1', slot(0), slot(3))], 'x');
    const saved = settle(view, [
      { shift: 'early', staffId: 'p1', date: dates[0], cell: { kind: 'off' } },
      { shift: 'early', staffId: 'p1', date: dates[3], cell: { kind: 'on', manual: { at: '2027-01-10T01:00:00Z', originalName: null } } },
    ]);
    expect(JSON.stringify(saved.grid)).not.toContain('pending');
    expect(saved.grid.shifts[0].rows[0].cells[3]).toEqual({ kind: 'on', manual: { at: '2027-01-10T01:00:00Z', originalName: null } });
    expect(assignmentsOf(saved.grid)).toContainEqual({ date: dates[3], shift: 'early', staffId: 'p1' });
  });

  it('recomputed statistics equal the server function on the same roster', () => {
    const view = withPending(draft(), [move('p1', slot(0), slot(3))], 'x');
    const expected = computePeriodStats({
      dates, people: [{ staffId: 'p1', name: 'p1', role: 'pharmacist', isMe: false }],
      roster: [1, 2, 3].map((i) => ({ periodId: START, date: dates[i], shift: 'early' as const, staffId: 'p1', source: 'manual' as const })),
      leaves: [], specials: new Map(), targetDaysPerWeek: 4, maxDaysPerWeek: 5,
    }).rows[0];
    expect(view.grid.stats.rows[0]).toEqual(expected);
  });
});

describe('pending stack: undo, discard, leave guard', () => {
  it('undoes one drop at a time and counts net changes', () => {
    const s = createPendingStack();
    s.push(move('p1', slot(0), slot(3)));
    s.push(move('p1', slot(3), slot(4)));
    s.push(move('a1', slot(0), slot(2)));
    expect(s.count()).toBe(2);
    expect(s.undo()).toBe(true);
    expect(s.count()).toBe(1);
    expect(s.moves).toHaveLength(2);
    s.undo();
    s.undo();
    expect(s.undo()).toBe(false);
    expect(s.count()).toBe(0);
  });

  it('runs a leaving action at once when nothing is staged', () => {
    const s = createPendingStack();
    let ran = 0;
    expect(s.ask(() => ran++)).toBe(true);
    expect(ran).toBe(1);
    expect(s.shouldWarnOnUnload()).toBe(false);
  });

  it('parks the action while changes are staged; it runs only after the decision, and cancel drops it', () => {
    const s = createPendingStack();
    s.push(move('p1', slot(0), slot(3)));
    expect(s.shouldWarnOnUnload()).toBe(true);
    let ran = 0;
    expect(s.ask(() => ran++)).toBe(false);
    expect(ran).toBe(0);
    expect(s.asking).toBe(true);
    s.cancel();
    expect(s.asking).toBe(false);
    expect(ran).toBe(0);
    expect(s.count()).toBe(1);
    s.ask(() => ran++);
    s.resolve(true); // 放棄並繼續
    expect(ran).toBe(1);
    expect(s.count()).toBe(0);
    expect(s.shouldWarnOnUnload()).toBe(false);
  });

  it('a move undone back to the start no longer warns on unload', () => {
    const s = createPendingStack();
    s.push(move('p1', slot(0), slot(3)));
    s.push(move('p1', slot(3), slot(0)));
    expect(s.shouldWarnOnUnload()).toBe(false);
  });
});
