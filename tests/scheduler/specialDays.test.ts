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

const special = (n: number, kind: SpecialDay['kind'], quota = { pharmacist: 1, assistant: 2 }): SpecialDay => ({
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

describe('late-only day (只開晚班)', () => {
  it('schedules no early shift and the late shift at its minimum', () => {
    const res = schedule(input({ days: 7, specialDays: [special(3, 'lateOnly')] }), QUICK);
    expect(on(res.assignments, day(3), 'early')).toEqual([]);
    expect(roleCount(on(res.assignments, day(3), 'late'), 'p')).toBe(1);
    expect(roleCount(on(res.assignments, day(3), 'late'), 'a')).toBe(2);
    expect(res.gaps).toEqual([]);
  });

  it('warns about anyone put on its early shift by hand', () => {
    const v = checkRoster(input({ days: 7, specialDays: [special(3, 'lateOnly')] }), [
      { date: day(3), shift: 'early', staffId: 'p1' },
      { date: day(3), shift: 'late', staffId: 'p2' },
    ]);
    expect(v.map((x) => `${x.rule}/${x.staffId}`)).toEqual(['shiftClosed/p1']);
  });
});

describe('overtime day (加班日)', () => {
  it('places only the people who signed up; a short sign-up is a gap', () => {
    const overtime: Assignment[] = [
      { date: day(6), shift: 'early', staffId: 'p1' },
      { date: day(6), shift: 'early', staffId: 'a7' },
    ];
    const res = schedule(input({ days: 7, specialDays: [special(6, 'overtime')], overtime }), QUICK);
    expect(on(res.assignments, day(6))).toEqual(expect.arrayContaining(overtime));
    expect(on(res.assignments, day(6))).toHaveLength(2);
    expect(res.gaps).toEqual([
      { date: day(6), shift: 'early', role: 'assistant', missing: 1 },
      { date: day(6), shift: 'late', role: 'pharmacist', missing: 1 },
      { date: day(6), shift: 'late', role: 'assistant', missing: 2 },
    ]);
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
        specialDays: [special(0, 'overtime', { pharmacist: 1, assistant: 0 })],
        overtime: [{ date: day(0), shift: 'early', staffId: 'p1' }],
      }),
      QUICK,
    );
    expect(on(res.assignments, day(0))).toEqual([{ date: day(0), shift: 'early', staffId: 'p1' }]);
    expect(on(res.assignments, day(1))).toEqual([{ date: day(1), shift: 'early', staffId: 'p2' }]);
    expect(checkRoster(input({ days: 3, staff, history: workedBefore('p1', 5) }), res.assignments)).toEqual([]);
  });

  it('does not count toward the 5-day week target, but does toward the 6-day limit', () => {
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
    // Target 4 regular days (6-day limit less 2 overtime days) + 2 overtime days.
    expect(p1).toHaveLength(6);
    expect(res.flags.filter((f) => f.kind === 'weekDays' && f.staffId === 'p1')).toEqual([]);
    // Nobody else is put on the overtime days.
    expect(on(res.assignments, day(5)).concat(on(res.assignments, day(6))).map((a) => a.staffId)).toEqual(['p1', 'p1']);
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
