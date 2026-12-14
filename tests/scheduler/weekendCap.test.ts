import { describe, expect, it } from 'vitest';
import { addDays, weekdayIndex } from '../../src/domain/dates';
import type { Staff } from '../../src/domain/types';
import { checkRoster } from '../../src/scheduler/checker';
import { schedule } from '../../src/scheduler/schedule';
import type { Requirements } from '../../src/scheduler/types';
import { input, leave, MONDAY, person, PLAN_REQUIREMENTS, requirementsOf } from './fixtures';

const QUICK = { maxIterations: 20_000, patience: 5_000 };
const RULES = { maxDaysPerWeek: 6, maxConsecutiveDays: 6, targetDaysPerWeek: 5, lateShiftCap: 4, weekendEarlyCap: 4, weekendLateCap: 3 };

const totals = (as: { date: string; shift: string }[], shift: string) => {
  const m = new Map<string, number>();
  for (const a of as) if (a.shift === shift) m.set(a.date, (m.get(a.date) ?? 0) + 1);
  return m;
};
const isWeekend = (d: string) => weekdayIndex(d) >= 5;

// 13 people: 3 pharmacists + 10 assistants (2 early-only, 2 late-only).
const STAFF13: Staff[] = [
  person('p1', 'pharmacist'),
  person('p2', 'pharmacist'),
  person('p3', 'pharmacist'),
  ...Array.from({ length: 10 }, (_, i) => person(`a${i + 1}`, 'assistant', i < 2 ? ['early'] : i < 4 ? ['late'] : ['early', 'late'])),
];

// Ideal headcounts that would happily put 6–7 on a weekend shift without the caps.
const GREEDY: Requirements = requirementsOf([1, 3], [1, 2]);
for (const t of ['weekday', 'saturday', 'sunday'] as const) {
  GREEDY[t].early.assistant.ideal = 6;
  GREEDY[t].late.assistant.ideal = 5;
}

describe('週末早／晚班人數上限 in the scheduler', () => {
  it('never puts more than 4 early / 3 late on a Saturday or Sunday (13 staff, heavy leave days)', () => {
    const leaves = [];
    for (let d = 0; d < 42; d++) for (let k = 0; k < 3; k++) leaves.push(leave(STAFF13[(d * 2 + k * 4) % 13].id, addDays(MONDAY, d)));
    const inp = input({ staff: STAFF13, requirements: GREEDY, leaves, rules: RULES });
    const res = schedule(inp, QUICK);
    for (const [d, n] of totals(res.assignments, 'early')) expect(n).toBeLessThanOrEqual(isWeekend(d) ? 4 : Infinity);
    for (const [d, n] of totals(res.assignments, 'late')) expect(n).toBeLessThanOrEqual(isWeekend(d) ? 3 : 4);
    expect(checkRoster(inp, res.assignments).filter((v) => v.rule === 'weekendOverCap' || v.rule === 'lateOverCap')).toEqual([]);
    // Without the weekend caps the same input does overfill, so the test is meaningful.
    const free = schedule({ ...inp, rules: { ...RULES, weekendEarlyCap: undefined, weekendLateCap: undefined } }, QUICK);
    const early = [...totals(free.assignments, 'early')].filter(([d]) => isWeekend(d)).map(([, n]) => n);
    const late = [...totals(free.assignments, 'late')].filter(([d]) => isWeekend(d)).map(([, n]) => n);
    expect(Math.max(...early) > 4 || Math.max(...late) > 3).toBe(true);
  });

  it('weekdays keep the old rules: the early shift is uncapped, the late shift stays at 4', () => {
    const inp = input({ staff: STAFF13, requirements: GREEDY, rules: RULES, days: 14 });
    const res = schedule(inp, QUICK);
    const early = [...totals(res.assignments, 'early')].filter(([d]) => !isWeekend(d)).map(([, n]) => n);
    expect(Math.max(...early)).toBeGreaterThan(4);
    const late = [...totals(res.assignments, 'late')].filter(([d]) => !isWeekend(d)).map(([, n]) => n);
    expect(Math.max(...late)).toBe(4);
  });

  it('keeps the weekend cap hard and reports the unmet minimum as a gap', () => {
    // Weekend late minimum 1 + 3 = 4 people against a cap of 3: one person is always missing on Sat / Sun.
    const inp = input({ days: 14, requirements: requirementsOf([1, 2], [1, 3]), rules: RULES });
    const res = schedule(inp, QUICK);
    for (const [d, n] of totals(res.assignments, 'late')) expect(n).toBeLessThanOrEqual(isWeekend(d) ? 3 : 4);
    const lateGaps = res.gaps.filter((g) => g.shift === 'late');
    expect(lateGaps.map((g) => weekdayIndex(g.date)).every((w) => w >= 5)).toBe(true);
    expect(lateGaps.length).toBe(4); // two weekends × (Sat + Sun)
    expect(res.gaps.filter((g) => g.shift === 'early')).toEqual([]);
  });

  it('keeps a weekend holiday inside the weekend caps and a weekday holiday outside them', () => {
    const sat = addDays(MONDAY, 5);
    const wed = addDays(MONDAY, 2);
    const inp = input({
      days: 7,
      requirements: PLAN_REQUIREMENTS,
      specialDays: [
        { date: sat, kind: 'holiday', note: '', overtimeQuota: 0 },
        { date: wed, kind: 'holiday', note: '', overtimeQuota: 0 },
      ],
      rules: { ...RULES, weekendEarlyCap: 2, weekendLateCap: 2 },
    });
    // Holiday takes the day type's minimum (Sat 1+2 = 3 people) but the cap of 2 stays hard → gaps, never 3.
    const res = schedule(inp, QUICK);
    expect(totals(res.assignments, 'early').get(sat)!).toBeLessThanOrEqual(2);
    expect(totals(res.assignments, 'late').get(sat)!).toBeLessThanOrEqual(2);
    // The weekday holiday is not affected by the weekend caps: its minimum (1 + 3 early) is reached.
    expect(totals(res.assignments, 'early').get(wed)).toBe(4);
  });

  it('counts fixed overtime sign-ups and never adds anybody on top of a full weekend shift', () => {
    const sat = addDays(MONDAY, 5);
    const inp = input({
      days: 7,
      specialDays: [{ date: sat, kind: 'overtime', note: '初一', overtimeQuota: 6 }],
      overtime: ['p1', 'a7', 'a8', 'a9', 'a5'].map((staffId) => ({ date: sat, shift: 'early' as const, staffId })),
      rules: RULES,
    });
    const res = schedule(inp, QUICK);
    expect(totals(res.assignments, 'early').get(sat)).toBe(5);
    expect(checkRoster(inp, res.assignments).filter((v) => v.rule === 'weekendOverCap').map((v) => v.date)).toEqual([sat]);
  });
});

describe('checkRoster: 週末早／晚班人數上限', () => {
  const SAT = addDays(MONDAY, 5);
  const SUN = addDays(MONDAY, 6);
  const inp = input({ rules: RULES });
  const on = (shift: 'early' | 'late', ids: string[], date: string) => ids.map((staffId) => ({ date, shift, staffId }));
  const six = ['p1', 'p2', 'a1', 'a2', 'a3', 'a4'];

  it('reports one day-level finding per over-full weekend shift, early 5th person and late 4th person', () => {
    const v = checkRoster(inp, [...on('early', six.slice(0, 5), SAT), ...on('late', ['p3', 'a5', 'a6', 'a7'], SUN)]).filter((x) => x.rule === 'weekendOverCap');
    expect(v).toEqual([
      { rule: 'weekendOverCap', date: SAT, staffId: '', shift: 'early', message: `${SAT} 週六早班超過 4 人（現在 5 人）` },
      { rule: 'weekendOverCap', date: SUN, staffId: '', shift: 'late', message: `${SUN} 週日晚班超過 3 人（現在 4 人）` },
    ]);
  });
  it('is quiet at the caps', () => {
    const v = checkRoster(inp, [...on('early', six.slice(0, 4), SAT), ...on('late', ['p3', 'a5', 'a6'], SAT)]);
    expect(v.filter((x) => x.rule === 'weekendOverCap' || x.rule === 'lateOverCap')).toEqual([]);
  });
  it('does not touch weekdays: 5 early is fine, 4 late is at the weekday cap, 5 late is lateOverCap', () => {
    const v = checkRoster(inp, [...on('early', six.slice(0, 5), MONDAY), ...on('late', ['p3', 'a5', 'a6', 'a7'], MONDAY)]);
    expect(v.filter((x) => x.rule === 'weekendOverCap' || x.rule === 'lateOverCap')).toEqual([]);
    const w = checkRoster(inp, on('late', ['p3', 'a5', 'a6', 'a7', 'a8'], MONDAY));
    expect(w.map((x) => x.rule)).toEqual(['lateOverCap']);
  });
  it('is off without the caps', () => {
    const v = checkRoster(input(), on('early', six, SAT));
    expect(v.filter((x) => x.rule === 'weekendOverCap')).toEqual([]);
  });
});
