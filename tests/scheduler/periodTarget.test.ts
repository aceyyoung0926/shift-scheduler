import { describe, expect, it } from 'vitest';
import { computePeriodStats } from '../../src/app/periodStats';
import { addDays, datesFrom } from '../../src/domain/dates';
import type { LeaveType, RosterEntry, SpecialDay } from '../../src/domain/types';
import { checkRoster } from '../../src/scheduler/checker';
import { schedule } from '../../src/scheduler/schedule';
import { RosterState } from '../../src/scheduler/state';
import type { Assignment, SchedulerInput } from '../../src/scheduler/types';
import { input, leave, person } from './fixtures';

// 每期上班天數 = 30 − every leave day − 2 when the period holds 初一／初二 (owner, 2026-12-14). 加班 is extra.
const START = '2027-01-11';
const RULES = { maxDaysPerWeek: 6, maxConsecutiveDays: 6, targetDaysPerWeek: 5, minDaysPerWeek: 4, lateShiftCap: 4, periodDays: 30 };
const CNY: SpecialDay[] = [
  { date: '2027-02-05', kind: 'earlyOnly', note: '除夕', overtimeQuota: 0 },
  { date: '2027-02-06', kind: 'overtime', note: '初一', overtimeQuota: 3 },
  { date: '2027-02-07', kind: 'overtime', note: '初二', overtimeQuota: 3 },
];
const typed = (staffId: string, day: number, type: LeaveType) => ({ ...leave(staffId, addDays(START, day)), type });
const staff = [person('p1', 'pharmacist'), person('a1', 'assistant')];
const target = (over: Partial<SchedulerInput>, id = 'a1') => new RosterState(input({ startDate: START, staff, specialDays: CNY, rules: RULES, ...over })).periodTarget(id);

describe('每期上班天數 target', () => {
  const owner = [typed('a1', 3, 'special'), typed('a1', 4, 'special'), typed('a1', 10, 'annual')];

  it('the owner example: 特休 2 + 年假 1 in a period with 初一／初二 → 30 − 2 − 1 − 2 = 25', () => {
    expect(target({ leaves: owner })).toBe(25);
    expect(target({ leaves: owner }, 'p1')).toBe(28); // nobody else's leave counts
  });

  it('the same example in the stats table (正規／目標)', () => {
    const dates = datesFrom(START, 42);
    const specials = new Map(CNY.map((d) => [d.date, d]));
    const row = computePeriodStats({
      dates,
      people: [{ staffId: 'a1', name: 'A1', role: 'assistant', isMe: false }],
      roster: [] as RosterEntry[],
      leaves: owner.map((l) => ({ ...l, status: 'approved' as const })),
      specials,
      targetDaysPerWeek: 5,
      maxDaysPerWeek: 6,
      periodDays: 30,
    }).rows[0];
    expect(row.targetDays).toBe(25);
    expect(row.leaveByKind).toEqual({ designated: 0, special: 2, annual: 1 }); // 預排休 counts 指定休假 only
  });

  it('every kind lowers it, 指定休假 too; the Rules switch can turn that part off', () => {
    const three = [typed('a1', 3, 'designated'), typed('a1', 4, 'designated'), typed('a1', 5, 'annual')];
    expect(target({ leaves: three })).toBe(25);
    expect(target({ leaves: three, rules: { ...RULES, periodDeductDesignated: false } })).toBe(27);
  });

  it('a period without 初一／初二 deducts nothing for them', () => {
    expect(target({ leaves: owner, specialDays: [] })).toBe(27);
    expect(target({ specialDays: [{ date: '2027-02-05', kind: 'earlyOnly', note: '除夕', overtimeQuota: 0 }] })).toBe(30);
  });

  it('加班 on 初一／初二 never changes it (no extra deduction, none given back)', () => {
    const ot = [{ date: '2027-02-06', shift: 'early' as const, staffId: 'a1' }];
    const s = new RosterState(input({ startDate: START, staff, specialDays: CNY, rules: RULES, leaves: owner, overtime: ot }));
    s.assign(ot[0]);
    expect(s.periodTarget('a1')).toBe(25);
    expect(s.regularDays('a1')).toBe(0);
  });

  it('is exact in a solved roster: every person works their own target, 加班 on top, no findings', () => {
    const team = [
      person('p1', 'pharmacist'), person('p2', 'pharmacist'), person('p3', 'pharmacist'),
      person('a1', 'assistant'), person('a2', 'assistant'), person('a3', 'assistant'), person('a4', 'assistant'), person('a5', 'assistant'),
    ];
    const leaves = [typed('a1', 3, 'special'), typed('a1', 4, 'special'), typed('a1', 10, 'annual'), typed('a2', 12, 'designated'), typed('p1', 20, 'designated')];
    const inp = input({ startDate: START, staff: team, leaves, specialDays: CNY, rules: RULES });
    const res = schedule(inp, { maxIterations: 40_000, patience: 12_000 });
    const regular = (id: string) => res.assignments.filter((a: Assignment) => a.staffId === id && !['2027-02-06', '2027-02-07'].includes(a.date)).length;
    expect(regular('a1')).toBe(25);
    expect(regular('a2')).toBe(27);
    expect(regular('p1')).toBe(27);
    expect(regular('a3')).toBe(28);
    expect(checkRoster(inp, res.assignments).filter((v) => v.rule === 'periodDaysOver' || v.rule === 'periodDaysUnder')).toEqual([]);
  });
});

describe('Rules 每期上班天數：扣指定休假', () => {
  it('defaults to 否 (#98 reading); only the literal 是 deducts 指定休假', async () => {
    const { periodDeductsDesignated, loadRules, RULE_DEFAULTS } = await import('../../src/app/rules');
    const { InMemoryRepository } = await import('../../src/adapters/memory/InMemoryRepository');
    const rules = (v?: string) => loadRules(new InMemoryRepository({ staff: [], periods: [], roster: [], rules: v === undefined ? {} : { '每期上班天數：扣指定休假': v } }));
    expect(RULE_DEFAULTS['每期上班天數：扣指定休假']).toBe('否');
    expect(periodDeductsDesignated(rules())).toBe(false);
    expect(periodDeductsDesignated(rules(''))).toBe(false);
    expect(periodDeductsDesignated(rules('x'))).toBe(false);
    expect(periodDeductsDesignated(rules('是'))).toBe(true);
  });
});

describe('the week of 國定假日 (加班日 初一／初二, owner 2026-12-21)', () => {
  const WEEK = datesFrom('2027-02-01', 7);
  const team = [
    person('p1', 'pharmacist'), person('p2', 'pharmacist'), person('p3', 'pharmacist'),
    person('a1', 'assistant'), person('a2', 'assistant'), person('a3', 'assistant'), person('a4', 'assistant'), person('a5', 'assistant'),
  ];
  // 加班 sign-ups on both days (quota 3 a shift): they come on top of the 3 regular days.
  const overtime: Assignment[] = [
    { date: '2027-02-06', shift: 'early', staffId: 'a1' },
    { date: '2027-02-06', shift: 'early', staffId: 'p1' },
    { date: '2027-02-06', shift: 'late', staffId: 'a2' },
    { date: '2027-02-07', shift: 'early', staffId: 'a1' },
    { date: '2027-02-07', shift: 'early', staffId: 'p2' },
    { date: '2027-02-07', shift: 'late', staffId: 'a3' },
  ];
  const leaves = [typed('a1', 3, 'special'), typed('a1', 4, 'special'), typed('a2', 10, 'annual')];

  it('blocks a 4th regular day that week (5 − 2 = 3); 除夕 is an ordinary regular day', () => {
    const s = new RosterState(input({ startDate: START, staff: team, specialDays: CNY, rules: RULES }));
    for (const d of WEEK.slice(0, 3)) s.assign({ date: d, shift: 'early', staffId: 'a4' });
    expect(s.holidayWeekCap('2027-02-05')).toBe(3);
    expect(s.blockers('a4', '2027-02-04', 'early')).toContain('holidayWeekOver');
    expect(s.blockers('a5', '2027-02-05', 'early')).toEqual([]); // 除夕 counts like any day
    expect(s.holidayWeekCap('2027-01-25')).toBe(Infinity); // other weeks: only the 6-day limit
  });

  it('solved roster: every person ≤ 3 regular days in 2/1–2/7, 加班 on top (≤ 5), period total 28 − 特休／年假', () => {
    const inp = input({ startDate: START, staff: team, leaves, specialDays: CNY, rules: RULES, overtime });
    const res = schedule(inp, { maxIterations: 40_000, patience: 12_000 });
    const ot = new Set(['2027-02-06', '2027-02-07']);
    for (const s of team) {
      const mine = res.assignments.filter((a) => a.staffId === s.id);
      const inWeek = mine.filter((a) => WEEK.includes(a.date));
      expect(inWeek.filter((a) => !ot.has(a.date)).length, s.id).toBeLessThanOrEqual(3);
      expect(new Set(inWeek.map((a) => a.date)).size, s.id).toBeLessThanOrEqual(5);
    }
    const regular = (id: string) => res.assignments.filter((a) => a.staffId === id && !ot.has(a.date)).length;
    expect(regular('a1')).toBe(26); // 28 − 特休 2
    expect(regular('a2')).toBe(27); // 28 − 年假 1
    expect(regular('p3')).toBe(28);
    // a1 signed up for both days: 3 regular + 2 加班 that week.
    expect(res.assignments.filter((a) => a.staffId === 'a1' && WEEK.includes(a.date))).toHaveLength(5);
    expect(checkRoster(inp, res.assignments).filter((v) => ['holidayWeekOver', 'periodDaysOver', 'periodDaysUnder'].includes(v.rule))).toEqual([]);
  });

  it('the checker reports a manual 4th regular day that week', () => {
    const inp = input({ startDate: START, staff: team, specialDays: CNY, rules: RULES });
    const four = WEEK.slice(0, 4).map((date) => ({ date, shift: 'early' as const, staffId: 'p3' }));
    const v = checkRoster(inp, four).filter((x) => x.rule === 'holidayWeekOver');
    expect(v.map((x) => [x.date, x.message])).toEqual([['2027-02-04', '2027-02-04 P3：國定假日那週正規班超過 3 天']]);
  });
});

describe('hand-set cells (fixed) on a re-run', () => {
  const team = [
    person('p1', 'pharmacist'), person('p2', 'pharmacist'), person('p3', 'pharmacist'),
    person('a1', 'assistant'), person('a2', 'assistant'), person('a3', 'assistant'), person('a4', 'assistant'), person('a5', 'assistant'),
  ];
  it('are kept, never moved, and count toward the week, the period and the shift headcount', () => {
    // a1 by hand on all of Mon–Wed late in the week of 初一／初二: that already uses the 3 regular days.
    const fixed: Assignment[] = ['2027-02-01', '2027-02-02', '2027-02-03'].map((date) => ({ date, shift: 'late' as const, staffId: 'a1' }));
    const inp = input({ startDate: START, staff: team, specialDays: CNY, rules: RULES, fixed });
    const res = schedule(inp, { maxIterations: 20_000, patience: 6_000 });
    for (const f of fixed) expect(res.assignments).toContainEqual(f);
    const week = datesFrom('2027-02-01', 5);
    expect(res.assignments.filter((a) => a.staffId === 'a1' && week.includes(a.date))).toHaveLength(3);
    expect(res.assignments.filter((a) => a.staffId === 'a1' && !['2027-02-06', '2027-02-07'].includes(a.date))).toHaveLength(28);
    expect(checkRoster(inp, res.assignments).filter((v) => v.staffId === 'a1')).toEqual([]);
  });
});

describe('每人每週天數偏離目標的說明 (week notes)', () => {
  it('explains each person-week off target, the 自動排班 reason survives a reload, a later hand change says 手動調整', async () => {
    const { explainWeekDeviations, currentWeekNotes, weekNoteLine } = await import('../../src/scheduler/weekNotes');
    const team = [person('p1', 'pharmacist'), person('a1', 'assistant')];
    const inp = input({ startDate: START, days: 14, staff: team, specialDays: [], rules: { ...RULES, periodDays: 10 } });
    // a1: 6 days in week 1, 4 in week 2 (on target in total).
    const w1 = datesFrom(START, 6).map((date) => ({ date, shift: 'early' as const, staffId: 'a1' }));
    const w2 = datesFrom(addDays(START, 7), 4).map((date) => ({ date, shift: 'early' as const, staffId: 'a1' }));
    const p1 = datesFrom(START, 14).filter((_, i) => i % 7 < 5).map((date) => ({ date, shift: 'early' as const, staffId: 'p1' }));
    const roster = [...w1, ...w2, ...p1];
    const notes = explainWeekDeviations(inp, roster);
    expect(notes.map((n) => [n.staffId, n.week, n.days, n.target])).toEqual([['a1', 1, 6, 5], ['a1', 2, 4, 5]]);
    expect(notes[0].reason).toContain('補第 2 週少排的天數');
    expect(notes[1].reason).toContain('挪到第 1 週補');
    const shown = currentWeekNotes(inp, roster, notes);
    expect(shown.map((n) => n.reason)).toEqual(notes.map((n) => n.reason));
    expect(weekNoteLine(shown[1])).toMatch(/^A1　第 2 週（1\/18–1\/24）排 4 天／目標 5：/);
    // A hand change later: p1 loses a day in week 2 → that new deviation is 手動調整.
    const edited = roster.filter((a) => !(a.staffId === 'p1' && a.date === addDays(START, 7)));
    expect(currentWeekNotes(inp, edited, notes).find((n) => n.staffId === 'p1')).toMatchObject({ days: 4, target: 5, reason: '手動調整' });
  });

  it('names 晚接早 as the reason a week was left short (晚接早 outranks the exact week, owner 2026-12-21)', async () => {
    const { explainWeekDeviations } = await import('../../src/scheduler/weekNotes');
    // p1 (early only) worked late the evening before; the 4-day week leaves day 0 free to avoid late-then-early.
    const inp = input({
      startDate: START,
      days: 7,
      staff: [person('p1', 'pharmacist', ['early'])],
      specialDays: [],
      leaves: [leave('p1', addDays(START, 5)), leave('p1', addDays(START, 6))],
      rules: { maxDaysPerWeek: 6, maxConsecutiveDays: 6, targetDaysPerWeek: 5, minDaysPerWeek: 4 },
      history: [{ date: addDays(START, -1), shift: 'late', staffId: 'p1' }],
    });
    const roster = datesFrom(addDays(START, 1), 4).map((date) => ({ date, shift: 'early' as const, staffId: 'p1' }));
    const [note] = explainWeekDeviations(inp, roster);
    expect(note).toMatchObject({ staffId: 'p1', days: 4, target: 5 });
    expect(note.reason).toContain('1/11 避開晚班隔天接早班');
  });
});
