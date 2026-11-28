import { describe, expect, it } from 'vitest';
import { addDays } from '../../src/domain/dates';
import { checkRoster } from '../../src/scheduler/checker';
import type { Assignment } from '../../src/scheduler/types';
import { input, leave, MONDAY, person, workedBefore } from './fixtures';

const on = (staffId: string, day: number, shift: Assignment['shift'] = 'early'): Assignment => ({
  date: addDays(MONDAY, day),
  shift,
  staffId,
});
const rules = (violations: { rule: string }[]) => violations.map((v) => v.rule);

describe('checkRoster (independent hard-rule checker)', () => {
  it('accepts a clean roster', () => {
    expect(checkRoster(input(), [on('p1', 0), on('a7', 0, 'late')])).toEqual([]);
  });

  it('flags a shift the person may not work', () => {
    expect(rules(checkRoster(input(), [on('a1', 0, 'late')]))).toEqual(['shiftNotAllowed']);
  });

  it('flags work on an effective leave day, but not on cancelled leave', () => {
    const inp = input({ leaves: [leave('p1', MONDAY), leave('p2', MONDAY, 'cancelled')] });
    expect(rules(checkRoster(inp, [on('p1', 0), on('p2', 0, 'late')]))).toEqual(['onLeave']);
  });

  it('flags a "not this shift" day only for that shift', () => {
    const inp = input({ unavailability: [{ periodId: 'P', staffId: 'a7', date: MONDAY, shift: 'early' }] });
    expect(rules(checkRoster(inp, [on('a7', 0, 'early')]))).toEqual(['shiftUnavailable']);
    expect(checkRoster(inp, [on('a7', 0, 'late')])).toEqual([]);
  });

  it('flags two shifts in one day', () => {
    expect(rules(checkRoster(input(), [on('a7', 0, 'early'), on('a7', 0, 'late')]))).toEqual(['twoShiftsInADay']);
  });

  it('flags a 7th day in a Monday–Sunday week', () => {
    const week = [0, 1, 2, 3, 4, 5, 6].map((d) => on('p1', d));
    const v = checkRoster(input({ rules: { maxDaysPerWeek: 6, maxConsecutiveDays: 99, targetDaysPerWeek: 5 } }), week);
    expect(rules(v)).toEqual(['tooManyDaysInWeek']);
    expect(v[0].date).toBe(addDays(MONDAY, 6));
  });

  it('counts consecutive days across the previous period', () => {
    // Worked the last 5 days of the previous period: day 1 is the 6th, day 2 the 7th.
    const inp = input({ history: workedBefore('p1', 5) });
    expect(checkRoster(inp, [on('p1', 0)])).toEqual([]);
    expect(rules(checkRoster(inp, [on('p1', 0), on('p1', 1)]))).toEqual(['tooManyConsecutiveDays']);
  });

  it('flags days outside employment and unknown people', () => {
    const inp = input({ staff: [person('n1', 'assistant', ['early'], { startDate: addDays(MONDAY, 3) })] });
    expect(rules(checkRoster(inp, [on('n1', 0), on('n1', 3), on('ghost', 0)]))).toEqual(['notEmployed', 'unknownStaff']);
  });
});
