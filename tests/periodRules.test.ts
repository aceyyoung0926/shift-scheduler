import { describe, expect, it } from 'vitest';
import { periodWorkDays, weekMinDays, type Rules } from '../src/app/rules';

const rules = (vals: Record<string, number | string>): Rules => ({
  num: (n) => (vals[n] === undefined || vals[n] === '' ? ({ '每期上班天數': 30, '每週上班目標': 5, '每週上班下限': 4 } as Record<string, number>)[n] : Number(vals[n])),
  text: (n) => String(vals[n] ?? ''),
});

describe('每期上班天數', () => {
  it('is 30 for a six-week period and scales with the number of weeks', () => {
    expect(periodWorkDays(rules({}), 42)).toBe(30);
    expect(periodWorkDays(rules({}), 28)).toBe(20); // 4 weeks
    expect(periodWorkDays(rules({}), 35)).toBe(25); // 5 weeks = 5 × weeks
    expect(periodWorkDays(rules({ '每期上班天數': 24 }), 42)).toBe(24);
  });
  it('falls back to 30 on a bad value (zero, negative, fraction, text)', () => {
    for (const bad of [0, -3, 2.5, 'abc']) expect(periodWorkDays(rules({ '每期上班天數': bad }), 42)).toBe(30);
  });
});

describe('每週上班下限', () => {
  it('defaults to 4, falls back on a bad value and never exceeds the weekly target', () => {
    expect(weekMinDays(rules({}))).toBe(4);
    expect(weekMinDays(rules({ '每週上班下限': -1 }))).toBe(4);
    expect(weekMinDays(rules({ '每週上班下限': 3 }))).toBe(3);
    expect(weekMinDays(rules({ '每週上班下限': 9 }))).toBe(5);
  });
});
