import { describe, expect, it } from 'vitest';
import {
  FakeIdentityVerifier,
  FixedClock,
  InMemoryRepository,
  MemoryTokenService,
} from '../src/adapters/memory/InMemoryRepository';
import type { Viewer } from '../src/app/auth';
import { getPeriodGrid } from '../src/app/getPeriodGrid';
import { computePeriodStats, type StatsInput } from '../src/app/periodStats';
import { datesFrom } from '../src/domain/dates';
import type { LeaveRequest, LeaveType, RosterEntry, ShiftCode, SpecialDay, Staff } from '../src/domain/types';

// Period: 2027-01-11 (Mon) .. 2027-02-21 (Sun), six whole weeks.
const DATES = datesFrom('2027-01-11', 42);

const on = (staffId: string, date: string, shift: ShiftCode = 'late'): RosterEntry => ({
  periodId: 'P1',
  date,
  shift,
  staffId,
  source: 'auto',
});
const leave = (staffId: string, date: string, type: LeaveType, status: LeaveRequest['status'] = 'approved'): LeaveRequest => ({
  id: `${staffId}-${date}`,
  periodId: 'P1',
  staffId,
  date,
  type,
  status,
  submittedAt: '2027-01-01T00:00:00Z',
  cancelledAt: null,
});
const special = (date: string, kind: SpecialDay['kind']): SpecialDay => ({ date, kind, note: '', overtimeQuota: 3 });

function stats(roster: RosterEntry[], extra: Partial<StatsInput> = {}) {
  return computePeriodStats({
    dates: DATES,
    people: [{ staffId: 'a1', name: 'Ada', role: 'assistant', isMe: false }],
    roster,
    leaves: [],
    specials: new Map(),
    targetDaysPerWeek: 5,
    maxDaysPerWeek: 6,
    ...extra,
  }).rows[0];
}

/** The first n days of week w (0-based), Monday first. */
const weekDays = (w: number, n: number) => DATES.slice(w * 7, w * 7 + n);

describe('computePeriodStats', () => {
  it('splits the period into Monday–Sunday weeks and counts days per week', () => {
    const roster = [...weekDays(0, 5), ...weekDays(1, 4), ...weekDays(2, 6)].map((d) => on('a1', d));
    const row = stats(roster);
    expect(row.weeks.map((w) => w.weekStart)).toEqual(['2027-01-11', '2027-01-18', '2027-01-25', '2027-02-01', '2027-02-08', '2027-02-15']);
    expect(row.weeks.map((w) => w.days)).toEqual([5, 4, 6, 0, 0, 0]);
    expect(row.totalDays).toBe(15);
  });

  it('marks ≤4 red and 6 orange; Sunday and the next Monday fall in different weeks', () => {
    // Sun 01-17 belongs to week 0, Mon 01-18 to week 1.
    const roster = [...weekDays(0, 4), '2027-01-17', ...weekDays(1, 4), ...weekDays(2, 6)].map((d) => on('a1', d));
    const row = stats(roster);
    expect(row.weeks.slice(0, 3).map((w) => [w.days, w.mark])).toEqual([
      [5, null],
      [4, 'low'],
      [6, 'high'],
    ]);
  });

  it('lowers the target by 特休／年假, so those weeks are not red', () => {
    const roster = [...weekDays(0, 4), ...weekDays(1, 3), ...weekDays(2, 4)].map((d) => on('a1', d));
    const leaves = [
      leave('a1', DATES[5], 'special'),
      leave('a1', DATES[12], 'annual'),
      leave('a1', DATES[13], 'annual'),
      leave('a1', DATES[19], 'designated', 'active'), // 指定休假 does not lower a WEEK's target (only the period total)
    ];
    const row = stats(roster, { leaves });
    expect(row.weeks.slice(0, 3).map((w) => [w.days, w.target, w.mark])).toEqual([
      [4, 4, null],
      [3, 3, null],
      [4, 5, 'low'],
    ]);
  });

  it('counts early shifts and Saturday/Sunday days', () => {
    const roster = [
      on('a1', '2027-01-11', 'early'),
      on('a1', '2027-01-12', 'early'),
      on('a1', '2027-01-16', 'late'), // Sat
      on('a1', '2027-01-17', 'early'), // Sun
    ];
    const row = stats(roster);
    expect(row.earlyShifts).toBe(3);
    expect(row.weekendDays).toBe(2);
    expect(row.holidayDays).toBe(0);
  });

  it('counts holiday work separately, not as weekend days', () => {
    const specials = new Map([
      ['2027-02-13', special('2027-02-13', 'holiday')], // Sat
      ['2027-02-15', special('2027-02-15', 'holiday')], // Mon
    ]);
    const row = stats([on('a1', '2027-02-13'), on('a1', '2027-02-14'), on('a1', '2027-02-15')], { specials });
    expect(row.weekendDays).toBe(1);
    expect(row.holidayDays).toBe(2);
  });

  it('counts overtime days separately; they do not help reach the target but do count toward the limit', () => {
    // Week of 02-08: Sat 02-13 and Sun 02-14 are overtime days.
    const specials = new Map([
      ['2027-02-13', special('2027-02-13', 'overtime')],
      ['2027-02-14', special('2027-02-14', 'overtime')],
    ]);
    const fourPlusTwo = [...weekDays(4, 4), '2027-02-13', '2027-02-14'].map((d) => on('a1', d));
    const row = stats(fourPlusTwo, { specials });
    expect(row.overtimeDays).toBe(2);
    expect(row.weekendDays).toBe(0);
    expect(row.totalDays).toBe(6);
    expect(row.weeks[4]).toMatchObject({ days: 6, mark: 'high' });

    // Two overtime days lower that week's target to 5 − 2 = 3 regular days.
    expect(row.weeks[4].target).toBe(3);
    const threePlusOne = [...weekDays(4, 3), '2027-02-13'].map((d) => on('a1', d));
    expect(stats(threePlusOne, { specials }).weeks[4]).toMatchObject({ days: 4, mark: null });
    const twoPlusOne = [...weekDays(4, 2), '2027-02-13'].map((d) => on('a1', d));
    expect(stats(twoPlusOne, { specials }).weeks[4]).toMatchObject({ days: 3, mark: 'low' });
  });

  it('counts a day once even if someone was put on both shifts', () => {
    const row = stats([on('a1', '2027-01-11', 'early'), on('a1', '2027-01-11', 'late')]);
    expect(row.totalDays).toBe(1);
    expect(row.weeks[0].days).toBe(1);
    expect(row.earlyShifts).toBe(1);
  });
});

describe('regular days against 每期上班天數 (加班 on top) and the 請假 column', () => {
  const OT = new Map([['2027-02-06', special('2027-02-06', 'overtime')], ['2027-02-07', special('2027-02-07', 'overtime')]]);
  // 28 regular days (30 less the two 加班日 初一／初二): Mon–Fri of weeks 0–5 except week 3 (02-01..), which has
  // 5 − 2 = 3 regular days (owner 2026-12-21).
  const regular28 = Array.from({ length: 6 }, (_, w) => weekDays(w, w === 3 ? 3 : 5)).flat();

  it('28 regular + 2 加班 = 30 total is on target; 加班 days never count, and each 加班日 lowers the target by one', () => {
    const roster = [...regular28, '2027-02-06', '2027-02-07'].map((d) => on('a1', d));
    const row = stats(roster, { specials: OT, periodDays: 30 });
    expect(row).toMatchObject({ totalDays: 30, regularDays: 28, targetDays: 28, totalMark: null, overtimeDays: 2 });
    // The week of 初一／初二: target 3, at most 3 regular days; 3 + 2 加班 = 5 is fine.
    expect(row.weeks[3]).toMatchObject({ days: 5, target: 3, mark: null });
  });

  it('a 4th regular day in the week of 初一／初二 is orange (above 5 − 2 = 3)', () => {
    const roster = [...regular28, '2027-02-04'].map((d) => on('a1', d));
    expect(stats(roster, { specials: OT, periodDays: 30 }).weeks[3]).toMatchObject({ days: 4, mark: 'high' });
  });

  it('除夕 (只開早班) and kind 國定假日 do not lower the targets', () => {
    const specials = new Map([
      ['2027-02-05', special('2027-02-05', 'earlyOnly')],
      ['2027-01-15', special('2027-01-15', 'holiday')],
    ]);
    const row = stats([], { specials, periodDays: 30 });
    expect(row.targetDays).toBe(30);
    expect(row.weeks.map((w) => w.target)).toEqual([5, 5, 5, 5, 5, 5]);
  });

  it('marks fewer regular days red (low) and more orange (high); every leave kind lowers the target', () => {
    const base = regular28.map((d) => on('a1', d));
    expect(stats(base.slice(1), { specials: OT, periodDays: 30 })).toMatchObject({ regularDays: 27, targetDays: 28, totalMark: 'low' });
    expect(stats([...base, on('a1', '2027-02-13')], { specials: OT, periodDays: 30 })).toMatchObject({ regularDays: 29, totalMark: 'high' });
    const leaves = [leave('a1', '2027-03-01', 'annual'), leave('a1', '2027-03-02', 'special'), leave('a1', '2027-03-03', 'designated')];
    expect(stats(base, { specials: OT, periodDays: 30, leaves }).targetDays).toBe(25); // 年假 + 特休 + 指定休假 + 初一／初二
    expect(stats(base, { specials: OT, periodDays: 30, leaves, periodDeductDesignated: false }).targetDays).toBe(26); // the Rules switch back to 特休／年假 only
    expect(stats(base, { specials: OT }).targetDays).toBeNull(); // no per-period rule given
    expect(stats(base, { specials: OT }).totalMark).toBeNull();
  });

  it('a week is red only below the flexible band, not merely different from 5', () => {
    const roster = [...weekDays(0, 4), ...weekDays(1, 6), ...weekDays(2, 3)].map((d) => on('a1', d));
    const row = stats(roster, { minDaysPerWeek: 4 });
    expect(row.weeks.slice(0, 3).map((w) => [w.days, w.mark])).toEqual([[4, null], [6, 'high'], [3, 'low']]);
    // 特休 in week 2 lowers the floor with the target (5 − 2 = 3, band 2–6).
    const lowered = stats(roster, { minDaysPerWeek: 4, leaves: [leave('a1', DATES[14], 'special'), leave('a1', DATES[15], 'annual')] });
    expect(lowered.weeks[2].mark).toBeNull();
  });

  it('請假 counts whole-day leave of the three kinds, effective only (cancelled / pending / rejected left out)', () => {
    const leaves = [
      leave('a1', DATES[1], 'designated', 'active'),
      leave('a1', DATES[2], 'designated', 'approved'),
      leave('a1', DATES[8], 'special'),
      leave('a1', DATES[9], 'annual'),
      leave('a1', DATES[10], 'annual'),
      leave('a1', DATES[11], 'designated', 'cancelled'),
      leave('a1', DATES[12], 'special', 'pending'),
      leave('a1', DATES[13], 'annual', 'rejected'),
      leave('a2', DATES[3], 'designated'), // someone else
    ];
    const row = stats([], { leaves });
    expect(row.leaveByKind).toEqual({ designated: 2, special: 1, annual: 2 });
    expect(stats([]).leaveByKind).toEqual({ designated: 0, special: 0, annual: 0 });
  });

  it('counts 補排／auto 年假 rows like any 年假, and the kinds never overlap', () => {
    const leaves = [
      leave('a1', DATES[8], 'special'),
      { ...leave('a1', DATES[9], 'annual'), auto: true },
      leave('a1', DATES[10], 'annual'),
      leave('a1', DATES[11], 'designated'),
    ];
    const row = stats([], { leaves, periodDays: 30 });
    expect(row.leaveByKind).toEqual({ designated: 1, special: 1, annual: 2 });
    expect(row.targetDays).toBe(30 - 4); // every leave day lowers the target
  });
});

describe('periodGrid stats', () => {
  const person = (id: string, name: string, role: Staff['role']): Staff => ({
    id,
    name,
    shortName: name[0],
    role,
    allowedShifts: ['early', 'late'],
    email: `${id}@example.com`,
    startDate: null,
    endDate: null,
  });

  const deps = () => ({
    repo: new InMemoryRepository({
      staff: [person('a1', 'Ada', 'assistant'), person('p1', 'Pia', 'pharmacist')],
      periods: [{ id: 'P1', startDate: '2027-01-11', endDate: '2027-02-21', status: 'published' }],
      roster: [on('a1', '2027-01-11', 'early'), on('p1', '2027-01-11', 'late'), on('a1', '2027-01-12')],
      leaves: [leave('a1', '2027-01-13', 'special'), leave('a1', '2027-01-14', 'annual', 'pending')],
      rules: { '每週上班目標': '5', '每週上班上限': '6' },
    }),
    clock: new FixedClock('2027-01-13'),
    identity: new FakeIdentityVerifier(),
    tokens: new MemoryTokenService(),
  });

  const colleague: Viewer = { email: 'a1@example.com', staffId: 'a1', name: 'Ada', isAdmin: false, isOwner: false };
  const other: Viewer = { email: 'p1@example.com', staffId: 'p1', name: 'Pia', isAdmin: false, isOwner: false };
  const manager: Viewer = { email: 'boss@example.com', staffId: null, name: '店長', isAdmin: true, isOwner: false };

  it('lists pharmacists first and gives colleagues and the manager the same numbers', () => {
    const forMe = getPeriodGrid(deps(), colleague).stats;
    const forOther = getPeriodGrid(deps(), other).stats;
    const forBoss = getPeriodGrid(deps(), manager).stats;
    expect(forMe.rows.map((r) => r.staffId)).toEqual(['p1', 'a1']);
    const strip = (s: typeof forMe) => s.rows.map(({ isMe: _isMe, ...r }) => r);
    expect(strip(forOther)).toEqual(strip(forMe));
    expect(strip(forBoss)).toEqual(strip(forMe));
    expect(forMe.rows.find((r) => r.staffId === 'a1')).toMatchObject({ isMe: true, totalDays: 2, earlyShifts: 1 });
    // Only the approved 特休 lowers the target; the pending 年假 does not.
    expect(forMe.rows.find((r) => r.staffId === 'a1')!.weeks[0].target).toBe(4);
  });
});
