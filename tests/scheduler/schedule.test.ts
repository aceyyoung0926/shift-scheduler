import { describe, expect, it } from 'vitest';
import { addDays } from '../../src/domain/dates';
import { checkRoster } from '../../src/scheduler/checker';
import { schedule } from '../../src/scheduler/schedule';
import { input, leave, MONDAY, person, requirementsOf, workedBefore } from './fixtures';

const day = (n: number) => addDays(MONDAY, n);

describe('schedule: hard rules', () => {
  it('produces a full 6-week roster with every minimum met and no violations', () => {
    const inp = input();
    const t0 = performance.now();
    const res = schedule(inp);
    const ms = performance.now() - t0;

    expect(res.gaps).toEqual([]);
    expect(checkRoster(inp, res.assignments)).toEqual([]);
    expect(res.flags.filter((f) => f.kind === 'lateThenEarly')).toEqual([]); // not needed with a full team
    expect(ms).toBeLessThan(5000); // Apps Script allows 6 minutes; keep a wide margin
  });

  it('only gives people shifts they can work', () => {
    const res = schedule(input());
    const early = new Set(['a1', 'a2', 'a3', 'a4']);
    const late = new Set(['a5', 'a6']);
    for (const a of res.assignments) {
      if (early.has(a.staffId)) expect(a.shift).toBe('early');
      if (late.has(a.staffId)) expect(a.shift).toBe('late');
    }
  });

  it('respects leave and "not this shift"', () => {
    const inp = input({
      leaves: [0, 1, 2].map((d) => leave('p1', day(d))),
      unavailability: [0, 1, 2].map((d) => ({ periodId: 'P', staffId: 'a7', date: day(d), shift: 'early' as const })),
    });
    const res = schedule(inp);
    expect(res.assignments.filter((a) => a.staffId === 'p1' && a.date <= day(2))).toEqual([]);
    expect(res.assignments.filter((a) => a.staffId === 'a7' && a.date <= day(2) && a.shift === 'early')).toEqual([]);
    expect(checkRoster(inp, res.assignments)).toEqual([]);
  });

  it('makes someone who ended the last period with 5 days in a row rest by day 2', () => {
    // Only one pharmacist, needed on the early shift every day.
    const inp = input({
      days: 7,
      staff: [person('p1', 'pharmacist')],
      requirements: requirementsOf([1, 0], [0, 0]),
      history: workedBefore('p1', 5),
    });
    const res = schedule(inp);
    expect(res.assignments.some((a) => a.date === day(0))).toBe(true); // 6th day in a row is fine
    expect(res.assignments.some((a) => a.date === day(1))).toBe(false); // 7th is not
    expect(res.gaps).toContainEqual({ date: day(1), shift: 'early', role: 'pharmacist', missing: 1 });
    expect(checkRoster(inp, res.assignments)).toEqual([]);
  });

  it('never counts a pharmacist toward the assistant headcount', () => {
    const inp = input({
      days: 7,
      staff: [person('p1', 'pharmacist'), person('p2', 'pharmacist'), person('p3', 'pharmacist')],
      requirements: requirementsOf([1, 1], [0, 0]),
    });
    const res = schedule(inp);
    expect(res.gaps.filter((g) => g.role === 'assistant')).toHaveLength(7);
    expect(res.gaps.filter((g) => g.role === 'pharmacist')).toEqual([]);
  });

  it('reports exactly the unavoidable gaps', () => {
    // One pharmacist, two shifts a day for a week: one shift a day at most, and only 6 days a week.
    const inp = input({ days: 7, staff: [person('p1', 'pharmacist')], requirements: requirementsOf([1, 0], [1, 0]) });
    const res = schedule(inp);
    expect(res.score.missingTotal).toBe(7 + 1);
    expect(res.assignments).toHaveLength(6);
    expect(checkRoster(inp, res.assignments)).toEqual([]);
  });

  it('hands an early-week shift to someone else so the late week can be covered', () => {
    // 3 days a week max. a2 is off days 3–5, so a1 must keep all 3 of their days for those;
    // whoever greedy picks for days 0–2, the result must have no gaps.
    for (let seed = 1; seed <= 10; seed++) {
      const inp = input({
        days: 6,
        staff: [person('a1', 'assistant', ['early']), person('a2', 'assistant', ['early'])],
        requirements: requirementsOf([0, 1], [0, 0]),
        leaves: [3, 4, 5].map((d) => leave('a2', day(d))),
        rules: { maxDaysPerWeek: 3, maxConsecutiveDays: 6, targetDaysPerWeek: 3 },
        seed,
      });
      const res = schedule(inp);
      expect(res.gaps, `seed ${seed}`).toEqual([]);
      expect(checkRoster(inp, res.assignments)).toEqual([]);
    }
  });

  it('is reproducible for a seed and can give a different roster for another seed', () => {
    const quick = { maxIterations: 10_000, patience: 3_000 };
    const a = schedule(input({ seed: 7 }), quick);
    const b = schedule(input({ seed: 7 }), quick);
    expect(a).toEqual(b);
    const others = [8, 9, 10].map((seed) => schedule(input({ seed }), quick).assignments);
    expect(others.some((o) => JSON.stringify(o) !== JSON.stringify(a.assignments))).toBe(true);
  });
});
