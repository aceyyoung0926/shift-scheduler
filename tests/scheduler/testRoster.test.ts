import { describe, expect, it } from 'vitest';
import { addDays } from '../../src/domain/dates';
import { checkRoster } from '../../src/scheduler/checker';
import { schedule } from '../../src/scheduler/schedule';
import { allPass, splitByGroup, testRoster } from '../../src/scheduler/testRoster';
import type { Assignment } from '../../src/scheduler/types';
import { input, leave, MONDAY, person, requirementsOf } from './fixtures';

const on = (staffId: string, day: number, shift: Assignment['shift'] = 'early'): Assignment => ({ date: addDays(MONDAY, day), shift, staffId });
const rules = (fs: { rule: string }[]) => fs.map((f) => f.rule);

// A tiny week: 1 pharmacist on each shift, everybody may work both shifts; 7 days, target 5, limit 6.
const STAFF = [person('p1', 'pharmacist'), person('p2', 'pharmacist'), person('p3', 'pharmacist')];
const small = (over: Parameters<typeof input>[0] = {}) =>
  input({ days: 7, staff: STAFF, requirements: requirementsOf([1, 0], [1, 0]), rules: { maxDaysPerWeek: 6, maxConsecutiveDays: 6, targetDaysPerWeek: 5 }, ...over });

/** p1 early Mon–Fri, p2 late Mon–Fri, p3 early+late Sat/Sun only (2 + 2 = 4 days, short of target 5). */
function fullWeek(): Assignment[] {
  const out: Assignment[] = [];
  for (let d = 0; d < 5; d++) out.push(on('p1', d, 'early'), on('p2', d, 'late'));
  out.push(on('p3', 5, 'early'), on('p3', 6, 'early'), on('p1', 5, 'late'), on('p2', 6, 'late'));
  return out;
}

describe('testRoster (測試排班)', () => {
  it('lists nothing for a roster that meets every rule', () => {
    const roster: Assignment[] = [];
    for (let d = 0; d < 7; d++) roster.push(on(['p1', 'p2', 'p3'][d % 3], d, 'early'));
    const inp = small({ requirements: requirementsOf([1, 0], [0, 0]), rules: { maxDaysPerWeek: 6, maxConsecutiveDays: 6, targetDaysPerWeek: 3 } });
    // Hard rules and headcounts all met (weekly notes / fairness may still remind: soft).
    const r = testRoster(inp, roster);
    expect(r.violations).toEqual([]);
    expect(r.gaps).toEqual([]);
  });

  it('reports a hard rule as 違反規則 with the cell to jump to and a replacement that breaks nothing', () => {
    const roster = fullWeek();
    const inp = small({ leaves: [leave('p1', addDays(MONDAY, 1))] });
    const r = testRoster(inp, roster);
    const v = r.violations.find((f) => f.rule === 'onLeave')!;
    expect(v).toMatchObject({ level: 'violation', ruleName: '休假衝突', date: addDays(MONDAY, 1), shift: 'early', staffId: 'p1', name: 'P1' });
    expect(v.at).toEqual({ date: addDays(MONDAY, 1), shift: 'early', staffId: 'p1' });
    expect(v.fix).toContain('可以換成：P3');
  });

  it('uses the same checker as 自動排班 (every checker violation but the soft weekly band is listed)', () => {
    const roster = [...fullWeek(), on('p3', 0, 'early'), on('p3', 0, 'late')];
    const inp = small({ staff: [...STAFF.slice(0, 2), person('p3', 'pharmacist', ['late'])] });
    const hard = checkRoster(inp, roster).filter((v) => v.rule !== 'weekDaysUnder');
    expect(rules(testRoster(inp, roster).violations).sort()).toEqual(rules(hard).sort());
    expect(rules(hard)).toContain('shiftNotAllowed');
    expect(rules(hard)).toContain('twoShiftsInADay');
  });

  it('reports a shift below its minimum as 缺口 (藥師最少人數) and names who could fill it', () => {
    const roster = fullWeek().filter((a) => !(a.staffId === 'p2' && a.date === addDays(MONDAY, 2)));
    const r = testRoster(small(), roster);
    expect(r.gaps).toHaveLength(1);
    expect(r.gaps[0]).toMatchObject({ rule: 'gap', ruleName: '藥師最少人數', date: addDays(MONDAY, 2), shift: 'late', role: 'pharmacist' });
    expect(r.gaps[0].at).toEqual({ date: addDays(MONDAY, 2), shift: 'late' });
    expect(r.gaps[0].fix).toContain('P3');
  });

  it('lists late-then-early and weeks off target as 提醒, with 「手動調整」 when no 自動排班 reason was stored', () => {
    const roster = fullWeek();
    const r = testRoster(small(), roster);
    const lte = r.reminders.filter((f) => f.rule === 'lateThenEarly');
    // p1 works late on Saturday then nothing; p2 late Fri then nothing on Sat; p1 Sat late → Sun nothing. None of these.
    expect(lte).toEqual([]);
    const week = r.reminders.filter((f) => f.rule === 'weekTarget');
    expect(week.map((f) => f.staffId).sort()).toEqual(['p1', 'p2', 'p3']);
    expect(week.find((f) => f.staffId === 'p3')!.message).toContain('手動調整');
    // A reason stored by the last run stays.
    const saved = [{ staffId: 'p3', weekStart: MONDAY, days: 2, target: 5, reason: '人手已足，整期天數固定' }];
    expect(testRoster(small(), roster, saved).reminders.find((f) => f.staffId === 'p3' && f.rule === 'weekTarget')!.message).toContain('人手已足');
  });

  it('flags a late shift followed by an early shift', () => {
    const roster = [...fullWeek().filter((a) => !(a.staffId === 'p1' && a.date === addDays(MONDAY, 1))), on('p2', 1, 'early')].filter(
      (a) => !(a.staffId === 'p2' && a.date === addDays(MONDAY, 1) && a.shift === 'late'),
    );
    roster.push(on('p1', 1, 'late'));
    const r = testRoster(small(), roster);
    // p2: Mon late → Tue early.
    expect(r.reminders.some((f) => f.rule === 'lateThenEarly' && f.staffId === 'p2' && f.date === addDays(MONDAY, 1))).toBe(true);
  });

  it('flags work on a pending leave day as 提醒 (the scheduler treats it as no leave)', () => {
    const r = testRoster(small({ leaves: [leave('p1', MONDAY, 'pending')] }), fullWeek());
    expect(r.violations.some((f) => f.rule === 'onLeave')).toBe(false);
    expect(r.reminders.find((f) => f.rule === 'pendingLeave')).toMatchObject({ staffId: 'p1', date: MONDAY, shift: 'early' });
  });

  it('reports more people than a 國定假日 allows (minimum and no more) as 違反規則', () => {
    const roster = [...fullWeek(), on('p3', 2, 'early')];
    const inp = small({ specialDays: [{ date: addDays(MONDAY, 2), kind: 'holiday', note: '', overtimeQuota: 0 }] });
    const v = testRoster(inp, roster).violations.find((f) => f.rule === 'roleOverCap')!;
    expect(v).toMatchObject({ date: addDays(MONDAY, 2), shift: 'early', ruleName: '特殊日只排最少人數' });
    expect(v.message).toContain('只排 1 人（現在 2 人）');
    expect(v.at).toEqual({ date: addDays(MONDAY, 2), shift: 'early' });
  });

  it('a holiday week over 5 − N regular days is a violation; the period total reports under with open days to fill', () => {
    // 初一 on Wednesday: that week's cap is 5 − 1 = 4; p1 works Mon, Tue, Thu, Fri, Sat early = 5.
    const roster = [on('p1', 0), on('p1', 1), on('p1', 3), on('p1', 4), on('p1', 5)];
    const inp = small({
      staff: [STAFF[0]],
      requirements: requirementsOf([0, 0], [0, 0]),
      specialDays: [{ date: addDays(MONDAY, 2), kind: 'overtime', note: '初一', overtimeQuota: 2 }],
      rules: { maxDaysPerWeek: 6, maxConsecutiveDays: 6, targetDaysPerWeek: 5, periodDays: 6 },
    });
    const r = testRoster(inp, roster);
    expect(r.violations.find((f) => f.rule === 'holidayWeekOver')).toMatchObject({ staffId: 'p1', date: addDays(MONDAY, 5), ruleName: '國定假日那週正規班上限' });
    // periodDays 6 − 1 (初一) = 5 → exactly met, nothing under.
    expect(r.violations.some((f) => f.rule === 'periodDaysUnder')).toBe(false);
    const under = testRoster({ ...inp, rules: { ...inp.rules, periodDays: 7 } }, roster.slice(0, 3)).violations.find((f) => f.rule === 'periodDaysUnder')!;
    expect(under.fix).toMatch(/再排 3 天/);
    expect(under.at.staffId).toBe('p1');
  });

  it('allPass only when there is nothing at all', () => {
    expect(allPass({ violations: [], gaps: [], reminders: [] })).toBe(true);
    expect(allPass(testRoster(small(), fullWeek()))).toBe(false);
  });

  it('a fresh 自動排班 result has no 違反規則 (the scheduler and the test agree)', () => {
    const inp = input({ days: 14, rules: { maxDaysPerWeek: 6, maxConsecutiveDays: 6, targetDaysPerWeek: 5, periodDays: 10, minDaysPerWeek: 4 } });
    const res = schedule(inp, { timeLimitMs: 300 });
    expect(testRoster(inp, res.assignments).violations.filter((v) => v.rule !== 'periodDaysUnder')).toEqual([]);
  });
});

describe('testRoster split into 藥師 / 助理 / 共同', () => {
  it('every finding lands in its role, total-people caps in 共同', () => {
    const staff = [person('p1', 'pharmacist'), person('a1', 'assistant'), person('a2', 'assistant')];
    const inp = input({
      days: 7,
      staff,
      requirements: requirementsOf([1, 1], [1, 1]),
      rules: { maxDaysPerWeek: 6, maxConsecutiveDays: 6, targetDaysPerWeek: 5, lateShiftCap: 2 },
      leaves: [leave('a1', addDays(MONDAY, 0))],
    });
    // p1 early every day (7 in a row: streak + week limit), a1 on leave Monday, a2 + a1 + p1 on Tuesday late (3 > cap 2).
    const roster: Assignment[] = [];
    for (let d = 0; d < 7; d++) roster.push(on('p1', d, d === 1 ? 'late' : 'early'));
    roster.push(on('a1', 0, 'early'), on('a1', 1, 'late'), on('a2', 1, 'late'));
    const groups = splitByGroup(testRoster(inp, roster));
    const all = (t: ReturnType<typeof testRoster>) => [...t.violations, ...t.gaps, ...t.reminders];
    expect(all(groups.pharmacist).every((f) => f.role === 'pharmacist')).toBe(true);
    expect(all(groups.assistant).every((f) => f.role === 'assistant')).toBe(true);
    expect(rules(groups.pharmacist.violations)).toContain('tooManyConsecutiveDays');
    expect(rules(groups.assistant.violations)).toContain('onLeave');
    expect(rules(groups.common.violations)).toEqual(['lateOverCap']);
    expect(groups.assistant.gaps.length).toBeGreaterThan(0);
    expect(groups.pharmacist.gaps.length).toBeGreaterThan(0);
  });
});
