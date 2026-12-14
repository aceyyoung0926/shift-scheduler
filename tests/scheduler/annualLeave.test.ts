import { describe, expect, it } from 'vitest';
import { addDays } from '../../src/domain/dates';
import { allocateAnnualLeave } from '../../src/scheduler/annualLeave';
import type { LeaveRequest, Staff } from '../../src/domain/types';
import { input, leave, MONDAY, person, requirementsOf } from './fixtures';

// 2 pharmacists + 4 assistants; every shift needs 1 pharmacist + 1 assistant, so a normal day needs 2 of each.
const STAFF: Staff[] = [person('p1', 'pharmacist'), person('p2', 'pharmacist'), person('p3', 'pharmacist'), person('a1', 'assistant'), person('a2', 'assistant'), person('a3', 'assistant'), person('a4', 'assistant')];
const REQ = requirementsOf([1, 1], [1, 1]);
const cap = (role: string) => (role === 'pharmacist' ? 1 : 3);
const day = (n: number) => addDays(MONDAY, n); // 0 = Monday 2027-03-01
const annual = (staffId: string, date: string, status: LeaveRequest['status'] = 'approved'): LeaveRequest => ({ ...leave(staffId, date, status), type: 'annual' });
const base = (over = {}) => input({ staff: STAFF, requirements: REQ, days: 14, ...over });
const datesOf = (r: ReturnType<typeof allocateAnnualLeave>, id: string) => r.placements.filter((p) => p.staffId === id).map((p) => p.date);

describe('年假 auto placement: ranking', () => {
  it('picks the day with the most spare people, then a weekday, then the earliest', () => {
    // a2 is off Mon–Sat of week 1: those days have 3 assistants for a need of 2 (surplus 1); the rest have surplus 2.
    const leaves = [0, 1, 2, 3, 4, 5].map((d) => leave('a2', day(d)));
    const r = allocateAnnualLeave(base({ leaves }), new Map([['a1', 1]]), cap);
    // Sun (day 6) has surplus 2 too but is a weekend: the first weekday with surplus 2 is Mon of week 2.
    expect(datesOf(r, 'a1')).toEqual([day(7)]);
    expect(r.shortfalls).toEqual([]);
  });

  it('spreads a person\'s several days: the second goes far from the first', () => {
    const r = allocateAnnualLeave(base(), new Map([['a1', 2]]), cap);
    const [d1, d2] = datesOf(r, 'a1');
    expect(d1).toBe(day(0));
    // Day 0 is now at surplus 1; among the surplus-2 weekdays the one farthest from day 0 in the same week is Friday... but
    // week 2 has no leave of a1 yet (fewer leave days in the week wins before distance), so the second day is in week 2, farthest = Friday day 11.
    expect(d2).toBe(day(11));
  });

  it('recounts the surplus after each placement so two people do not pile onto one day', () => {
    const r = allocateAnnualLeave(base(), new Map([['a1', 1], ['a2', 1], ['a3', 1]]), cap);
    // 4 assistants need 2: after a1 takes Monday its surplus is 1, so a2 takes Tuesday (still 2) and a3 Wednesday.
    expect(r.placements).toEqual([{ staffId: 'a1', date: day(0) }, { staffId: 'a2', date: day(1) }, { staffId: 'a3', date: day(2) }]);
  });

  it('treats an early-only day as having spare people (no late shift to staff) and never uses an overtime day', () => {
    const specialDays = [
      { date: day(2), kind: 'earlyOnly' as const, note: '除夕', overtimeQuota: 0 },
      { date: day(1), kind: 'overtime' as const, note: '初一', overtimeQuota: 2 },
    ];
    // 3 pharmacists: an ordinary day needs 2 (surplus 1); an early-only day needs 1 (surplus 2) → it wins. The overtime day (need 0) never does.
    const r = allocateAnnualLeave(base({ specialDays }), new Map([['p1', 1]]), cap);
    expect(datesOf(r, 'p1')).toEqual([day(2)]);
    const many = allocateAnnualLeave(base({ specialDays }), new Map([['a1', 14]]), cap);
    expect(many.placements.map((p) => p.date)).not.toContain(day(1));
  });

  it('is deterministic', () => {
    const a = allocateAnnualLeave(base(), new Map([['a1', 2], ['p1', 1]]), cap);
    const b = allocateAnnualLeave(base({ seed: 99 }), new Map([['p1', 1], ['a1', 2]]), cap);
    expect(b).toEqual(a);
  });
});

describe('年假 auto placement: what it respects', () => {
  it('skips a day the person already has leave, and counts manual 年假 as their own other days', () => {
    const r = allocateAnnualLeave(base({ leaves: [annual('a1', day(0))] }), new Map([['a1', 1]]), cap);
    expect(datesOf(r, 'a1')).not.toContain(day(0));
  });

  it('never exceeds the daily leave cap (pending leave of others counts too)', () => {
    // a2 is off every day (pending): 3 assistants are free for a need of 2, so a day is valid on surplus alone.
    const leaves = Array.from({ length: 14 }, (_, d) => leave('a2', day(d), 'pending'));
    const full = allocateAnnualLeave(base({ leaves }), new Map([['a1', 3]]), () => 1);
    expect(full.placements).toEqual([]);
    expect(full.shortfalls).toEqual([{ staffId: 'a1', wanted: 3, placed: 0 }]);
    expect(allocateAnnualLeave(base({ leaves }), new Map([['a1', 3]]), () => 2).placements).toHaveLength(3);
  });

  it('skips days the person cannot work (不排 both shifts, outside employment dates, a late-only person on an early-only day)', () => {
    const unavailability = [{ periodId: 'P', staffId: 'a1', date: day(0), shift: 'early' as const }, { periodId: 'P', staffId: 'a1', date: day(0), shift: 'late' as const }];
    const staff = STAFF.map((s) => (s.id === 'a1' ? { ...s, startDate: day(1) } : s));
    const r = allocateAnnualLeave(base({ unavailability, staff }), new Map([['a1', 14]]), cap);
    expect(r.placements.map((p) => p.date)).not.toContain(day(0));
    const late = STAFF.map((s) => (s.id === 'a2' ? { ...s, allowedShifts: ['late' as const] } : s));
    const sp = [{ date: day(3), kind: 'earlyOnly' as const, note: '', overtimeQuota: 0 }];
    expect(allocateAnnualLeave(base({ staff: late, specialDays: sp }), new Map([['a2', 14]]), cap).placements.map((p) => p.date)).not.toContain(day(3));
  });

  it('never opens a gap: a day already at its minimum is not valid; warns with how many were placed', () => {
    // Only 2 assistants exist and each shift needs one → surplus 0 every day.
    const tight = base({ staff: STAFF.filter((s) => s.id !== 'a3' && s.id !== 'a4') });
    const r = allocateAnnualLeave(tight, new Map([['a1', 2]]), cap);
    expect(r.placements).toEqual([]);
    expect(r.shortfalls).toEqual([{ staffId: 'a1', wanted: 2, placed: 0 }]);
  });

  it('places as many as possible and reports the rest', () => {
    // a2 and a3 and a4 are off all but two days, so only those days have a spare assistant.
    const leaves = ['a2', 'a3'].flatMap((id) => Array.from({ length: 14 }, (_, d) => leave(id, day(d)))).filter((l) => l.date !== day(8));
    const r = allocateAnnualLeave(base({ leaves }), new Map([['a1', 3]]), () => 5);
    expect(r.placements.length).toBeLessThan(3);
    expect(r.shortfalls[0]).toMatchObject({ staffId: 'a1', wanted: 3 });
  });
});
