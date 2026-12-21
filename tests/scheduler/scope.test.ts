import { describe, expect, it } from 'vitest';
import { checkRoster } from '../../src/scheduler/checker';
import { schedule } from '../../src/scheduler/schedule';
import type { Assignment } from '../../src/scheduler/types';
import { input, TEAM } from './fixtures';

const FAST = { maxIterations: 4000, patience: 1500 };
const roleOf = new Map(TEAM.map((s) => [s.id, s.role]));
const key = (a: Assignment) => `${a.date}/${a.shift}/${a.staffId}`;
const ofRole = (xs: Assignment[], role: string) => xs.filter((a) => roleOf.get(a.staffId) === role).map(key).sort();

describe('schedule: 藥師排班 / 助理排班 (scope)', () => {
  const full = schedule(input({ seed: 3 }), FAST).assignments;

  for (const [scope, other] of [
    ['pharmacist', 'assistant'],
    ['assistant', 'pharmacist'],
  ] as const) {
    it(`${scope}: the other role's cells come back exactly as given and no hard rule breaks`, () => {
      const kept = full.filter((a) => roleOf.get(a.staffId) === other);
      const inp = input({ seed: 9, scope, fixed: kept });
      const res = schedule(inp, FAST);
      expect(ofRole(res.assignments, other)).toEqual(kept.map(key).sort());
      expect(res.gaps.filter((g) => g.role === scope)).toEqual([]);
      expect(checkRoster(inp, res.assignments)).toEqual([]);
    });
  }

  it('an assistant run counts the kept pharmacists against the total-people caps', () => {
    const rules = { maxDaysPerWeek: 6, maxConsecutiveDays: 6, targetDaysPerWeek: 5, lateShiftCap: 3 };
    const kept = schedule(input({ seed: 3, rules }), FAST).assignments.filter((a) => roleOf.get(a.staffId) === 'pharmacist');
    const inp = input({ seed: 5, rules, scope: 'assistant', fixed: kept });
    const res = schedule(inp, FAST);
    const late = new Map<string, number>();
    for (const a of res.assignments) if (a.shift === 'late') late.set(a.date, (late.get(a.date) ?? 0) + 1);
    expect(Math.max(...late.values())).toBeLessThanOrEqual(3);
    expect(checkRoster(inp, res.assignments).filter((v) => v.rule === 'lateOverCap')).toEqual([]);
  });

  it('a pharmacist run on an empty roster places pharmacists only', () => {
    const res = schedule(input({ scope: 'pharmacist' }), FAST);
    expect(res.assignments.every((a) => roleOf.get(a.staffId) === 'pharmacist')).toBe(true);
    expect(res.gaps.filter((g) => g.role === 'pharmacist')).toEqual([]);
  });
});
