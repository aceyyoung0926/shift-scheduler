import { describe, expect, it } from 'vitest';
import { addDays, weekdayIndex } from '../../src/domain/dates';
import type { LeaveRequest } from '../../src/domain/types';
import { checkRoster } from '../../src/scheduler/checker';
import { schedule } from '../../src/scheduler/schedule';
import type { Requirements } from '../../src/scheduler/types';
import { input, leave, MONDAY, person, TEAM } from './fixtures';

const day = (n: number) => addDays(MONDAY, n);
const QUICK = { maxIterations: 20_000, patience: 5_000 };

/** Same numbers every day of the week. */
function every(early: [number, number, number, number], late: [number, number, number, number]): Requirements {
  // [pharmacist min, pharmacist ideal, assistant min, assistant ideal]
  const d = {
    early: { pharmacist: { min: early[0], ideal: early[1] }, assistant: { min: early[2], ideal: early[3] } },
    late: { pharmacist: { min: late[0], ideal: late[1] }, assistant: { min: late[2], ideal: late[3] } },
  };
  return { weekday: d, saturday: d, sunday: d };
}

const daysOf = (assignments: { staffId: string }[], id: string) => assignments.filter((a) => a.staffId === id).length;

describe('soft rule 2: avoid late-then-early', () => {
  it('picks someone else for the early shift after a late one', () => {
    const inp = input({
      days: 1,
      staff: [person('p1', 'pharmacist'), person('p2', 'pharmacist')],
      requirements: every([1, 1, 0, 0], [0, 0, 0, 0]),
      history: [{ date: day(-1), shift: 'late', staffId: 'p1' }],
    });
    const res = schedule(inp, QUICK);
    expect(res.assignments).toEqual([{ date: day(0), shift: 'early', staffId: 'p2' }]);
    expect(res.flags.filter((f) => f.kind === 'lateThenEarly')).toEqual([]);
  });

  it('allows and flags it when it is the only way to reach the minimum (rule 1 beats rule 2)', () => {
    const inp = input({
      days: 1,
      staff: [person('p1', 'pharmacist')],
      requirements: every([1, 1, 0, 0], [0, 0, 0, 0]),
      history: [{ date: day(-1), shift: 'late', staffId: 'p1' }],
    });
    const res = schedule(inp, QUICK);
    expect(res.gaps).toEqual([]);
    expect(res.flags).toContainEqual({ kind: 'lateThenEarly', date: day(0), staffId: 'p1' });
  });

  it('gives up the exact 5-day week to avoid it (owner 2026-12-21: 晚接早 before 每週剛好 5 天)', () => {
    // p1 works early only and was on late the evening before the period. Days 5 and 6 are leave, so the only
    // exact week (5 of 5 free days) starts with a late-then-early on day 0; a 4-day week (inside the band) avoids it.
    const inp = input({
      days: 7,
      staff: [person('p1', 'pharmacist', ['early'])],
      requirements: every([0, 0, 0, 0], [0, 0, 0, 0]),
      leaves: [leave('p1', day(5)), leave('p1', day(6))],
      rules: { maxDaysPerWeek: 6, maxConsecutiveDays: 6, targetDaysPerWeek: 5, minDaysPerWeek: 4 },
      history: [{ date: day(-1), shift: 'late', staffId: 'p1' }],
    });
    const res = schedule(inp, QUICK);
    expect(res.score.lateThenEarly).toBe(0);
    expect(res.score.weekOutOfBand).toBe(0);
    expect(res.score.weekDeviation).toBe(1);
    expect(res.assignments.map((a) => a.date).sort()).toEqual([day(1), day(2), day(3), day(4)]);
  });
});

describe('soft rule 3: five days a week, less 特休/年假', () => {
  const solo = (leaves: LeaveRequest[] = []) =>
    input({
      days: 7,
      staff: [person('p1', 'pharmacist', ['early'])],
      // Ideal wants someone every day, but the week target (rule 3) outranks the ideal (rule 4).
      requirements: every([0, 1, 0, 0], [0, 0, 0, 0]),
      leaves,
    });

  it('works 5 days even though the ideal headcount asks for 7', () => {
    expect(daysOf(schedule(solo(), QUICK).assignments, 'p1')).toBe(5);
  });

  it('works 4 days in a week with one day of 特休', () => {
    const special: LeaveRequest = { ...leave('p1', day(2)), type: 'special' };
    expect(daysOf(schedule(solo([special]), QUICK).assignments, 'p1')).toBe(4);
  });

  it('still works 5 days in a week with one day of 指定休假', () => {
    expect(daysOf(schedule(solo([leave('p1', day(2))]), QUICK).assignments, 'p1')).toBe(5);
  });

  it('flags a week off target when it cannot be helped', () => {
    // Needed every day (minimum 1, rule 1) by the only pharmacist: 6 days > target 5.
    const inp = input({ days: 7, staff: [person('p1', 'pharmacist', ['early'])], requirements: every([1, 1, 0, 0], [0, 0, 0, 0]) });
    const res = schedule(inp, QUICK);
    expect(res.flags).toContainEqual({ kind: 'weekDays', weekStart: day(0), staffId: 'p1', days: 6, target: 5 });
  });
});

describe('soft rule 4: fill up to the ideal headcount', () => {
  it('reaches the ideal when there is enough capacity', () => {
    const inp = input({
      days: 7,
      staff: [1, 2, 3].map((i) => person(`a${i}`, 'assistant', ['early'])),
      requirements: every([0, 0, 1, 2], [0, 0, 0, 0]),
    });
    const res = schedule(inp, QUICK);
    expect(res.score.idealShortfall).toBe(0);
    expect(checkRoster(inp, res.assignments)).toEqual([]);
  });
});

describe('soft rule 6: early/late halves for people who can do both', () => {
  it('splits a flexible person roughly evenly', () => {
    const inp = input({
      days: 14,
      staff: [person('a1', 'assistant'), person('a2', 'assistant'), person('a3', 'assistant')],
      requirements: every([0, 0, 1, 1], [0, 0, 1, 1]),
    });
    const res = schedule(inp, QUICK);
    for (const id of ['a1', 'a2', 'a3']) {
      const early = res.assignments.filter((a) => a.staffId === id && a.shift === 'early').length;
      const late = res.assignments.filter((a) => a.staffId === id && a.shift === 'late').length;
      expect(Math.abs(early - late), id).toBeLessThanOrEqual(1);
    }
  });
});

describe('full-size run: 12 people × 42 days', () => {
  it.each([1, 2, 3])('seed %i: no violations, minimums met, weekends within 1 per role', (seed) => {
    const inp = input({ seed });
    const res = schedule(inp);

    expect(checkRoster(inp, res.assignments)).toEqual([]);
    expect(res.gaps).toEqual([]);
    // 晚接早 outranks the exact week (owner 2026-12-21): none left, at the price of a few 4- or 6-day weeks.
    expect(res.score.lateThenEarly).toBe(0);
    expect(res.score.weekOutOfBand).toBe(0);
    expect(res.score.weekDeviation).toBeLessThanOrEqual(6);
    for (const role of ['pharmacist', 'assistant'] as const) {
      const counts = TEAM.filter((s) => s.role === role).map(
        (s) => res.assignments.filter((a) => a.staffId === s.id && weekdayIndex(a.date) >= 5).length,
      );
      expect(Math.max(...counts) - Math.min(...counts), role).toBeLessThanOrEqual(1);
    }
  });

  it('gives a different roster when asked again with another seed', () => {
    const a = schedule(input({ seed: 11 }), QUICK).assignments;
    const b = schedule(input({ seed: 12 }), QUICK).assignments;
    expect(JSON.stringify(a)).not.toBe(JSON.stringify(b));
  });
});
