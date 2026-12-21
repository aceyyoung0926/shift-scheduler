import { describe, expect, it } from 'vitest';
import { addDays } from '../../src/domain/dates';
import type { SpecialDay } from '../../src/domain/types';
import { checkRoster } from '../../src/scheduler/checker';
import { reviewRoster } from '../../src/scheduler/review';
import { schedule } from '../../src/scheduler/schedule';
import type { Assignment } from '../../src/scheduler/types';
import { input, MONDAY, person, PLAN_REQUIREMENTS, workedBefore } from './fixtures';

const day = (n: number) => addDays(MONDAY, n);
const QUICK = { maxIterations: 20_000, patience: 5_000 };

const special = (n: number, kind: SpecialDay['kind'], quota = 3): SpecialDay => ({
  date: day(n),
  kind,
  note: '',
  overtimeQuota: quota,
});

const on = (as: Assignment[], date: string, shift?: string) =>
  as.filter((a) => a.date === date && (!shift || a.shift === shift));

const roleCount = (as: Assignment[], role: 'p' | 'a') => as.filter((a) => a.staffId.startsWith(role)).length;

describe('holiday (國定假日)', () => {
  it('gets exactly the minimum of its weekday type, never the ideal', () => {
    const res = schedule(input({ days: 7, specialDays: [special(2, 'holiday')] }), QUICK);
    const wed = day(2);
    // Weekday minimum: early 1+3, late 1+2 (ideal would be 1+4 / 1+3).
    expect(roleCount(on(res.assignments, wed, 'early'), 'p')).toBe(1);
    expect(roleCount(on(res.assignments, wed, 'early'), 'a')).toBe(3);
    expect(roleCount(on(res.assignments, wed, 'late'), 'p')).toBe(1);
    expect(roleCount(on(res.assignments, wed, 'late'), 'a')).toBe(2);
    expect(res.gaps).toEqual([]);
  });

  it('uses the weekend minimum when it falls on a Saturday', () => {
    const res = schedule(input({ days: 7, specialDays: [special(5, 'holiday')] }), QUICK);
    // Saturday minimum: early 1+2, late 1+2.
    expect(roleCount(on(res.assignments, day(5), 'early'), 'a')).toBe(2);
    expect(roleCount(on(res.assignments, day(5), 'late'), 'a')).toBe(2);
  });

  it('does not count toward weekend fairness', () => {
    const staff = [person('p1', 'pharmacist'), person('p2', 'pharmacist')];
    // p1 works the Saturday, p2 no weekend day at all.
    const roster: Assignment[] = [{ date: day(5), shift: 'early', staffId: 'p1' }];
    const plain = reviewRoster(input({ days: 7, staff }), roster);
    const holiday = reviewRoster(input({ days: 7, staff, specialDays: [special(5, 'holiday')] }), roster);
    expect(plain.score.weekendSpread).toBeGreaterThan(0);
    expect(holiday.score.weekendSpread).toBe(0);
  });
});

describe('early-only day (只開早班)', () => {
  it('schedules no late shift and the early shift at its minimum', () => {
    const res = schedule(input({ days: 7, specialDays: [special(4, 'earlyOnly')] }), QUICK);
    expect(on(res.assignments, day(4), 'late')).toEqual([]);
    expect(roleCount(on(res.assignments, day(4), 'early'), 'p')).toBe(1);
    expect(roleCount(on(res.assignments, day(4), 'early'), 'a')).toBe(3);
    expect(res.gaps).toEqual([]);
  });

  it('warns about anyone put on its late shift by hand', () => {
    const v = checkRoster(input({ days: 7, specialDays: [special(4, 'earlyOnly')] }), [
      { date: day(4), shift: 'late', staffId: 'p1' },
    ]);
    expect(v.map((x) => x.rule)).toEqual(['shiftClosed']);
  });
});

describe('overtime day (加班日)', () => {
  it('places only the people who signed up, with no minimum or role requirement', () => {
    const overtime: Assignment[] = [
      { date: day(6), shift: 'early', staffId: 'p1' },
      { date: day(6), shift: 'early', staffId: 'a7' },
    ];
    const res = schedule(input({ days: 7, specialDays: [special(6, 'overtime')], overtime }), QUICK);
    expect(on(res.assignments, day(6))).toEqual(expect.arrayContaining(overtime));
    expect(on(res.assignments, day(6))).toHaveLength(2);
    // Nobody on the late shift and no assistant minimum: still no gap.
    expect(res.gaps.filter((g) => g.date === day(6))).toEqual([]);
  });

  it('keeps every sign-up, even a shift of only pharmacists', () => {
    const overtime: Assignment[] = ['p1', 'p2', 'p3'].map((staffId) => ({ date: day(6), shift: 'early', staffId }));
    const res = schedule(input({ days: 7, specialDays: [special(6, 'overtime')], overtime }), QUICK);
    expect(on(res.assignments, day(6))).toHaveLength(3);
    expect(res.gaps.filter((g) => g.date === day(6))).toEqual([]);
  });

  it('counts toward the consecutive-day limit', () => {
    // p1 worked the 5 days before; the overtime Monday is day 6 of the streak.
    const staff = [person('p1', 'pharmacist'), person('p2', 'pharmacist')];
    const res = schedule(
      input({
        days: 3,
        staff,
        requirements: { ...PLAN_REQUIREMENTS, weekday: { early: { pharmacist: { min: 1, ideal: 1 }, assistant: { min: 0, ideal: 0 } }, late: { pharmacist: { min: 0, ideal: 0 }, assistant: { min: 0, ideal: 0 } } } },
        history: workedBefore('p1', 5),
        specialDays: [special(0, 'overtime', 1)],
        overtime: [{ date: day(0), shift: 'early', staffId: 'p1' }],
      }),
      QUICK,
    );
    expect(on(res.assignments, day(0))).toEqual([{ date: day(0), shift: 'early', staffId: 'p1' }]);
    expect(on(res.assignments, day(1))).toEqual([{ date: day(1), shift: 'early', staffId: 'p2' }]);
    expect(checkRoster(input({ days: 3, staff, history: workedBefore('p1', 5) }), res.assignments)).toEqual([]);
  });

  it('lowers the week target by one per overtime day (5 − 2 = 3 regular days) and sign-ups come on top', () => {
    // Saturday and Sunday are overtime days; p1 signed up for both.
    const res = schedule(
      input({
        days: 7,
        specialDays: [special(5, 'overtime'), special(6, 'overtime')],
        overtime: [
          { date: day(5), shift: 'early', staffId: 'p1' },
          { date: day(6), shift: 'late', staffId: 'p1' },
        ],
      }),
    );
    const p1 = res.assignments.filter((a) => a.staffId === 'p1');
    // Owner 2026-12-21: a week with 2 overtime days (國定假日) has 5 − 2 = 3 regular days, + 2 overtime days = 5.
    expect(p1).toHaveLength(5);
    expect(p1.filter((a) => a.date < day(5))).toHaveLength(3);
    expect(res.flags.filter((f) => f.kind === 'weekDays' && f.staffId === 'p1')).toEqual([]);
    // Nobody else is put on the overtime days.
    expect(on(res.assignments, day(5)).concat(on(res.assignments, day(6))).map((a) => a.staffId)).toEqual(['p1', 'p1']);
  });

  it('places a sign-up whatever 可上班別 or 不排 says, and both shifts of the same day', () => {
    const base = input({ days: 7, specialDays: [special(6, 'overtime')] });
    const staff = base.staff.map((s) => (s.id === 'p1' ? { ...s, allowedShifts: ['early' as const] } : s));
    const overtime: Assignment[] = [
      { date: day(6), shift: 'early', staffId: 'p1' },
      { date: day(6), shift: 'late', staffId: 'p1' }, // p1 normally never works the late shift
      { date: day(6), shift: 'late', staffId: 'a7' },
    ];
    const unavailability = [{ periodId: 'x', staffId: 'a7', date: day(6), shift: 'late' as const }];
    const inp = { ...base, staff, overtime, unavailability };
    const res = schedule(inp, QUICK);
    expect(on(res.assignments, day(6))).toEqual(expect.arrayContaining(overtime));
    expect(on(res.assignments, day(6))).toHaveLength(3);
    expect(checkRoster(inp, overtime)).toEqual([]);
  });

  it('still reports a second shift the person did not sign up for', () => {
    const inp = input({ days: 7, specialDays: [special(6, 'overtime')], overtime: [{ date: day(6), shift: 'early', staffId: 'p1' }] });
    const v = checkRoster(inp, [
      { date: day(6), shift: 'early', staffId: 'p1' },
      { date: day(6), shift: 'late', staffId: 'p1' },
    ]);
    expect(v.map((x) => x.rule).sort()).toEqual(['notSignedUp', 'twoShiftsInADay']);
  });

  it('warns about anyone put on it by hand without signing up', () => {
    const inp = input({ days: 7, specialDays: [special(6, 'overtime')], overtime: [{ date: day(6), shift: 'early', staffId: 'p1' }] });
    const v = checkRoster(inp, [
      { date: day(6), shift: 'early', staffId: 'p1' },
      { date: day(6), shift: 'late', staffId: 'p2' },
    ]);
    expect(v.map((x) => `${x.rule}/${x.staffId}`)).toEqual(['notSignedUp/p2']);
  });
});
