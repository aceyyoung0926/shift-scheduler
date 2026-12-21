import { describe, expect, it } from 'vitest';
import { addDays, datesFrom } from '../../src/domain/dates';
import type { LeaveRequest, Staff } from '../../src/domain/types';
import { checkRoster } from '../../src/scheduler/checker';
import { reviewRoster } from '../../src/scheduler/review';
import { schedule } from '../../src/scheduler/schedule';
import { RosterState } from '../../src/scheduler/state';
import type { Assignment, SchedulerInput } from '../../src/scheduler/types';
import { input, leave, person } from './fixtures';

const START = '2027-01-11'; // the real period: 2027-01-11 – 2027-02-21
const OPTS = { maxIterations: 40_000, patience: 12_000 };
const RULES = { maxDaysPerWeek: 6, maxConsecutiveDays: 6, targetDaysPerWeek: 5, minDaysPerWeek: 4, lateShiftCap: 4, periodDays: 30, periodDeductDesignated: false };
// The six-week team tests keep 6 指定休假 per person, which only the old reading (特休／年假 only) leaves room for; the
// every-leave-day reading has its own tests in periodTarget.test.ts.

// Shaped like the real team: 3 pharmacists, 9 assistants (3 early-only incl. the s12 shape, 1 late-only).
const TEAM12: Staff[] = [
  person('s01', 'pharmacist'), person('s02', 'pharmacist'), person('s03', 'pharmacist'),
  person('s04', 'assistant'), person('s05', 'assistant'), person('s06', 'assistant', ['early']), person('s07', 'assistant'),
  person('s08', 'assistant', ['early']), person('s09', 'assistant', ['late']), person('s10', 'assistant'),
  person('s11', 'assistant', ['early']), person('s12', 'assistant', ['early']),
];
const SPECIAL: SchedulerInput['specialDays'] = [
  { date: '2027-02-05', kind: 'earlyOnly', note: '除夕', overtimeQuota: 0 },
  { date: '2027-02-06', kind: 'overtime', note: '初一', overtimeQuota: 3 },
  { date: '2027-02-07', kind: 'overtime', note: '初二', overtimeQuota: 3 },
];
const OT_DAYS = new Set(['2027-02-06', '2027-02-07']);
const NONE: ReadonlySet<string> = new Set();

/** Six 指定休假 per person (pseudo-random from the seed), 年假 for s03 and s09. */
function leavesFor(seed: number, ot: Assignment[]): LeaveRequest[] {
  let r = seed * 7919;
  const rnd = () => (r = (r * 1103515245 + 12345) % 2147483648) / 2147483648;
  const out = new Map<string, LeaveRequest>();
  for (const s of TEAM12) {
    const days = new Set<number>();
    while (days.size < 6) days.add(Math.floor(rnd() * 42));
    for (const d of days) out.set(`${s.id}${d}`, leave(s.id, addDays(START, d)));
  }
  for (const id of ['s03', 's09']) {
    for (const d of [20, 21]) out.set(`${id}${d}`, { ...leave(id, addDays(START, d)), type: 'annual' });
  }
  return [...out.values()].filter((l) => !ot.some((o) => o.date === l.date && o.staffId === l.staffId));
}

/** Regular days / 加班 days / total per person. */
function counts(assignments: Assignment[], id: string, otDays: ReadonlySet<string> = OT_DAYS) {
  const mine = assignments.filter((a) => a.staffId === id);
  const overtime = mine.filter((a) => otDays.has(a.date)).length;
  return { regular: mine.length - overtime, overtime, total: mine.length };
}
const weekDays = (assignments: Assignment[], id: string, otDays: ReadonlySet<string> = OT_DAYS) =>
  Array.from({ length: 6 }, (_, w) => datesFrom(addDays(START, w * 7), 7).filter((d) => !otDays.has(d) && assignments.some((a) => a.staffId === id && a.date === d)).length);

describe('每期上班天數: exact regular days per person, 加班 on top (s12 shape)', () => {
  const OT: Assignment[] = [
    { date: '2027-02-06', shift: 'early', staffId: 's12' }, // 初一
    { date: '2027-02-06', shift: 'early', staffId: 's04' },
  ];
  const TARGET: Record<string, number> = { s03: 26, s09: 26 }; // 30 − 2 (初一／初二) − 2 年假; everyone else 28

  it.each([1, 2, 3])('seed %i: every person works exactly 30 − 2 − 特休／年假 regular days, 加班 days are extra', (seed) => {
    const inp = input({ startDate: START, staff: TEAM12, leaves: leavesFor(seed, OT), specialDays: SPECIAL, overtime: OT, rules: RULES, seed });
    const res = schedule(inp, OPTS);
    const rows = TEAM12.map((s) => ({ id: s.id, ...counts(res.assignments, s.id) }));
    for (const r of rows) expect(r.regular, `${r.id} regular`).toBe(TARGET[r.id] ?? 28);
    // s12: 28 regular + 1 加班 = 29 is correct, not a bug (the 加班 on 初一 changes nothing).
    expect(rows.find((r) => r.id === 's12')).toMatchObject({ regular: 28, overtime: 1, total: 29 });
    expect(rows.find((r) => r.id === 's04')).toMatchObject({ regular: 28, overtime: 1, total: 29 });
    const violations = checkRoster(inp, res.assignments);
    expect(violations).toEqual([]);
    // Weekly counts stay inside the flexible 4–6 band (less 年假 weeks).
    for (const s of TEAM12) for (const n of weekDays(res.assignments, s.id)) expect(n).toBeLessThanOrEqual(6);
  });

  it('the review of the result shows no per-period or weekly finding', () => {
    const inp = input({ startDate: START, staff: TEAM12, leaves: leavesFor(1, OT), specialDays: SPECIAL, overtime: OT, rules: RULES });
    const res = schedule(inp, OPTS);
    expect(reviewRoster(inp, res.assignments).violations).toEqual([]);
  });
});

describe('the total is hard even when the minimum cannot be met', () => {
  it('two pharmacists cannot cover 84 shifts: each still works exactly 30, the rest is reported as a gap', () => {
    const staff = [person('p1', 'pharmacist'), person('p2', 'pharmacist'), ...TEAM12.filter((s) => s.role === 'assistant')];
    const inp = input({ startDate: START, staff, rules: RULES });
    const res = schedule(inp, OPTS);
    for (const id of ['p1', 'p2']) expect(counts(res.assignments, id, NONE).regular).toBe(30);
    expect(res.gaps.filter((g) => g.role === 'pharmacist').reduce((n, g) => n + g.missing, 0)).toBe(84 - 60);
    expect(checkRoster(inp, res.assignments).filter((v) => v.rule === 'periodDaysOver' || v.rule === 'periodDaysUnder')).toEqual([]);
  });
});

describe('weekly counts are flexible, the period total is not', () => {
  it('a thin week makes some people work 6 days and others 4, totals stay 30, no gaps, streaks ≤ 6', () => {
    // Week 3 (2027-01-25..31): four early-only assistants are off 3 days each, so they can work only 4 that week.
    const thin = ['s06', 's08', 's11', 's12'];
    const leaves: LeaveRequest[] = [];
    for (const id of thin) for (const d of [14, 15, 16]) leaves.push(leave(id, addDays(START, d)));
    // The rest of each person's six 指定休假 fall in other weeks, staggered so nobody shares a day.
    TEAM12.forEach((s, i) => {
      const weeks = s.role === 'pharmacist' ? [0, 1, 2, 3, 4, 5] : thin.includes(s.id) ? [0, 1, 4] : [0, 0, 1, 4, 5, 5];
      weeks.forEach((w, k) => {
        // Pharmacists never share a day off (one of them must be there for each shift).
        const day = addDays(START, w * 7 + (s.role === 'pharmacist' ? (i * 2 + w) % 7 : (i + 2 * k) % 7));
        if (!leaves.some((l) => l.staffId === s.id && l.date === day)) leaves.push(leave(s.id, day));
      });
    });
    const inp = input({ startDate: START, staff: TEAM12, leaves, rules: RULES, specialDays: [] });
    const res = schedule(inp, OPTS);
    for (const s of TEAM12) expect(counts(res.assignments, s.id, NONE).regular, s.id).toBe(30);
    expect(res.gaps).toEqual([]);
    expect(checkRoster(inp, res.assignments)).toEqual([]);
    const weeks = TEAM12.map((s) => weekDays(res.assignments, s.id, NONE));
    // A thin person can work only 4 that week (target 4, band 3–4); everyone else stays within 4–6.
    for (const [i, w] of weeks.entries()) for (const n of w) { expect(n).toBeGreaterThanOrEqual(thin.includes(TEAM12[i].id) ? 3 : 4); expect(n).toBeLessThanOrEqual(6); }
    for (const id of thin) expect(weekDays(res.assignments, id, NONE)[2]).toBeLessThanOrEqual(4);
    // Someone covers the thin week with a 6-day week.
    expect(weeks.some((w) => w[2] === 6)).toBe(true);
  });
});

describe('checkRoster: 每期上班天數 and the weekly band', () => {
  const inp = (over: Partial<SchedulerInput> = {}) =>
    input({ startDate: START, days: 14, staff: [person('p1', 'pharmacist'), person('a1', 'assistant')], rules: { ...RULES, periodDays: 8, minDaysPerWeek: 4 }, specialDays: [], ...over });
  const work = (id: string, from: number, n: number): Assignment[] => Array.from({ length: n }, (_, i) => ({ date: addDays(START, from + i), shift: 'early' as const, staffId: id }));

  it('is quiet at exactly the target with 4–6 day weeks, and stays quiet for an empty roster', () => {
    expect(checkRoster(inp(), [...work('p1', 0, 4), ...work('p1', 7, 4), ...work('a1', 0, 4), ...work('a1', 7, 4)])).toEqual([]);
    expect(checkRoster(inp(), [])).toEqual([]);
  });

  it('warns on the day that goes over, and for a person who is short', () => {
    const v = checkRoster(inp(), [...work('p1', 0, 6), ...work('p1', 7, 3), ...work('a1', 0, 4), ...work('a1', 7, 3)]);
    expect(v.filter((x) => x.rule === 'periodDaysOver')).toEqual([
      { rule: 'periodDaysOver', date: addDays(START, 9), staffId: 'p1', shift: 'early', message: `${addDays(START, 9)} P1：超過每期 8 天` },
    ]);
    expect(v.filter((x) => x.rule === 'periodDaysUnder').map((x) => [x.staffId, x.message])).toEqual([['a1', 'A1：本期只排 7 天，少於每期 8 天']]);
  });

  it('flags a week outside the band (below 4), not a 6-day or 4-day week', () => {
    // p1: 6 + 2 (a 2-day week is below the band), a1: 4 + 4.
    const v = checkRoster(inp({ rules: { ...RULES, periodDays: 8 } }), [...work('p1', 0, 6), ...work('p1', 7, 2), ...work('a1', 0, 4), ...work('a1', 7, 4)]);
    expect(v.map((x) => [x.rule, x.staffId])).toEqual([['weekDaysUnder', 'p1']]);
    expect(v[0].message).toContain('這週只排 2 天，低於每週下限 4 天');
  });

  it('加班 days are never counted: 28 regular + 1 加班 is quiet, and 特休／年假 lower the target', () => {
    const s = new RosterState(input({ startDate: START, staff: TEAM12, leaves: [{ ...leave('s03', START), type: 'annual' }, { ...leave('s03', addDays(START, 1)), type: 'special' }, leave('s03', addDays(START, 2))], specialDays: SPECIAL, rules: RULES }));
    expect(s.periodTarget('s03')).toBe(26); // 30 − 2 (特休, 年假) − 2 (初一／初二); 指定休假 is switched off here
    expect(s.periodTarget('s01')).toBe(28);
    const o = new RosterState(input({ startDate: START, staff: TEAM12, specialDays: SPECIAL, rules: RULES, overtime: [{ date: '2027-02-06', shift: 'early', staffId: 's12' }] }));
    o.assign({ date: '2027-02-06', shift: 'early', staffId: 's12' });
    expect(o.regularDays('s12')).toBe(0);
    expect(o.blockers('s12', '2027-02-06', 'early')).not.toContain('periodDaysOver');
  });

  it('no per-period rule in the input = no finding (existing inputs are unchanged)', () => {
    const plain = input({ startDate: START, days: 14, staff: [person('p1', 'pharmacist')] });
    expect(checkRoster(plain, work('p1', 0, 6)).map((x) => x.rule)).not.toContain('periodDaysOver');
  });
});
