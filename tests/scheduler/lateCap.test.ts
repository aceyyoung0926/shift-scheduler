import { describe, expect, it } from 'vitest';
import { addDays } from '../../src/domain/dates';
import type { Staff } from '../../src/domain/types';
import { checkRoster } from '../../src/scheduler/checker';
import { schedule } from '../../src/scheduler/schedule';
import type { Requirements } from '../../src/scheduler/types';
import { input, leave, MONDAY, person, PLAN_REQUIREMENTS, requirementsOf } from './fixtures';

const QUICK = { maxIterations: 20_000, patience: 5_000 };
const lateTotals = (as: { date: string; shift: string }[]) => {
  const m = new Map<string, number>();
  for (const a of as) if (a.shift === 'late') m.set(a.date, (m.get(a.date) ?? 0) + 1);
  return m;
};

// 13 people: 3 pharmacists + 10 assistants (2 early-only, 2 late-only).
const STAFF13: Staff[] = [
  person('p1', 'pharmacist'),
  person('p2', 'pharmacist'),
  person('p3', 'pharmacist'),
  ...Array.from({ length: 10 }, (_, i) => person(`a${i + 1}`, 'assistant', i < 2 ? ['early'] : i < 4 ? ['late'] : ['early', 'late'])),
];

// Ideal headcounts that would happily put 6 on a late shift without the ceiling.
const GREEDY: Requirements = requirementsOf([1, 3], [1, 2]);
for (const t of ['weekday', 'saturday', 'sunday'] as const) GREEDY[t].late.assistant.ideal = 5;

describe('晚班人數上限 in the scheduler', () => {
  it('never puts more than the cap on a late shift (13 staff, heavy leave days)', () => {
    const leaves = [];
    for (let d = 0; d < 42; d++) {
      // 3 people off almost every day, rotating.
      for (let k = 0; k < 3; k++) leaves.push(leave(STAFF13[(d * 2 + k * 4) % 13].id, addDays(MONDAY, d)));
    }
    const inp = input({ staff: STAFF13, requirements: GREEDY, leaves, rules: { maxDaysPerWeek: 6, maxConsecutiveDays: 6, targetDaysPerWeek: 5, lateShiftCap: 4 } });
    const res = schedule(inp, QUICK);
    for (const n of lateTotals(res.assignments).values()) expect(n).toBeLessThanOrEqual(4);
    expect(checkRoster(inp, res.assignments)).toEqual([]);
    // Without the ceiling the same input does overfill, so the test is meaningful.
    const free = schedule({ ...inp, rules: { ...inp.rules, lateShiftCap: undefined } }, QUICK);
    expect(Math.max(...lateTotals(free.assignments).values())).toBeGreaterThan(4);
  });

  it('keeps the ceiling and reports the unmet minimum as a gap', () => {
    // Late minimum 1 + 3 = 4 people, ceiling 3: one person is always missing.
    const inp = input({ days: 14, requirements: requirementsOf([1, 2], [1, 3]), rules: { maxDaysPerWeek: 6, maxConsecutiveDays: 6, targetDaysPerWeek: 5, lateShiftCap: 3 } });
    const res = schedule(inp, QUICK);
    for (const n of lateTotals(res.assignments).values()) expect(n).toBeLessThanOrEqual(3);
    const lateGaps = res.gaps.filter((g) => g.shift === 'late');
    expect(lateGaps.length).toBe(14);
    expect(lateGaps.every((g) => g.missing === 1)).toBe(true);
    expect(res.gaps.filter((g) => g.shift === 'early')).toEqual([]);
  });

  it('is unchanged by a ceiling the plan already respects (plan late ideal is 1 + 3 = 4)', () => {
    const inp = input({ days: 14, rules: { maxDaysPerWeek: 6, maxConsecutiveDays: 6, targetDaysPerWeek: 5, lateShiftCap: 4 } });
    const res = schedule(inp, QUICK);
    expect(res.gaps).toEqual([]);
    expect(checkRoster(inp, res.assignments)).toEqual([]);
  });

  it('does not touch the early shift', () => {
    const inp = input({ days: 14, requirements: GREEDY, rules: { maxDaysPerWeek: 6, maxConsecutiveDays: 6, targetDaysPerWeek: 5, lateShiftCap: 4 } });
    const res = schedule(inp, QUICK);
    const early = new Map<string, number>();
    for (const a of res.assignments) if (a.shift === 'early') early.set(a.date, (early.get(a.date) ?? 0) + 1);
    expect(Math.min(...early.values())).toBeGreaterThanOrEqual(4);
  });

  it('on a 除夕 (early only) the late shift stays empty; on a holiday the minimum still rules', () => {
    const inp = input({
      days: 7,
      requirements: PLAN_REQUIREMENTS,
      specialDays: [
        { date: addDays(MONDAY, 2), kind: 'earlyOnly', note: '除夕', overtimeQuota: 0 },
        { date: addDays(MONDAY, 3), kind: 'holiday', note: '', overtimeQuota: 0 },
      ],
      rules: { maxDaysPerWeek: 6, maxConsecutiveDays: 6, targetDaysPerWeek: 5, lateShiftCap: 4 },
    });
    const res = schedule(inp, QUICK);
    expect(res.assignments.filter((a) => a.date === addDays(MONDAY, 2) && a.shift === 'late')).toEqual([]);
    expect(lateTotals(res.assignments).get(addDays(MONDAY, 3))).toBe(3); // weekday minimum 1 + 2
  });

  it('keeps fixed overtime sign-ups (初一/初二) even when they exceed the ceiling, and adds nobody on top', () => {
    const day = addDays(MONDAY, 1);
    const inp = input({
      days: 7,
      specialDays: [{ date: day, kind: 'overtime', note: '初一', overtimeQuota: 6 }],
      overtime: ['p1', 'a7', 'a8', 'a9', 'a5'].map((staffId) => ({ date: day, shift: 'late' as const, staffId })),
      rules: { maxDaysPerWeek: 6, maxConsecutiveDays: 6, targetDaysPerWeek: 5, lateShiftCap: 4 },
    });
    const res = schedule(inp, QUICK);
    expect(lateTotals(res.assignments).get(day)).toBe(5);
    expect(checkRoster(inp, res.assignments).map((v) => v.rule)).toEqual(['lateOverCap']);
  });
});

describe('checkRoster: 晚班人數上限', () => {
  const inp = input({ rules: { maxDaysPerWeek: 6, maxConsecutiveDays: 6, targetDaysPerWeek: 5, lateShiftCap: 4 } });
  const late = (ids: string[], date = MONDAY) => ids.map((staffId) => ({ date, shift: 'late' as const, staffId }));

  it('reports one day-level violation for an over-full late shift', () => {
    const v = checkRoster(inp, late(['p1', 'a7', 'a8', 'a9', 'a5']));
    expect(v).toEqual([{ rule: 'lateOverCap', date: MONDAY, staffId: '', shift: 'late', message: `${MONDAY} 晚班超過 4 人（現在 5 人）` }]);
  });
  it('is quiet at the cap, on the early shift, and without a cap', () => {
    expect(checkRoster(inp, late(['p1', 'a7', 'a8', 'a9']))).toEqual([]);
    expect(checkRoster(inp, ['p1', 'p2', 'a1', 'a2', 'a3', 'a4', 'a7'].map((staffId) => ({ date: MONDAY, shift: 'early' as const, staffId })))).toEqual([]);
    expect(checkRoster(input(), late(['p1', 'a7', 'a8', 'a9', 'a5']))).toEqual([]);
  });
});
