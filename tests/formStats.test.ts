import { describe, expect, it } from 'vitest';
import {
  FakeIdentityVerifier,
  FixedClock,
  InMemoryRepository,
  MemoryTokenService,
} from '../src/adapters/memory/InMemoryRepository';
import { handleRequest } from '../src/app/api';
import { MANAGER_EMAIL_RULE, OWNER_EMAIL_RULE, type Viewer } from '../src/app/auth';
import { attendanceTotals, leaveTotals, sickTotals } from '../src/app/formStats';
import { attendanceStatsCsv, getYearStats, leaveStatsCsv, type YearStats } from '../src/app/yearStats';
import type { AttendanceForm, LeaveForm, LeaveKind, LeaveRequest, Period, Staff } from '../src/domain/types';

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

let seq = 0;
const leaveForm = (staffId: string, kind: LeaveKind, dates: string[], extra: Partial<LeaveForm> = {}): LeaveForm => ({
  id: `L${++seq}`,
  staffId,
  kind,
  date: dates[0],
  days: dates.map((date) => ({ date, shifts: ['early'], substitute: null })),
  from: null,
  to: null,
  hours: 0,
  dayCount: dates.length,
  reason: 'r',
  hasProof: false,
  status: 'approved',
  returnedBy: null,
  overdue: false,
  proxy: false,
  submittedAt: '2027-01-01T00:00:00Z',
  updatedAt: '2027-01-01T00:00:00Z',
  decidedBy: null,
  decidedAt: null,
  note: '',
  managerApprovedBy: 'boss@example.com',
  managerApprovedAt: '2027-01-01T00:00:00Z',
  rosterChanges: [],
  pay: 'full',
  deductAttendance: false,
  ownerApprovedBy: 'owner@example.com',
  ownerApprovedAt: '2027-01-01T00:00:00Z',
  ...extra,
});
const partial = (staffId: string, kind: LeaveKind, date: string, hours: number, extra: Partial<LeaveForm> = {}) =>
  leaveForm(staffId, kind, [date], { from: '08:00', to: `${String(8 + hours).padStart(2, '0')}:00`, hours, dayCount: hours / 8, ...extra });

const att = (staffId: string, date: string, m: { late?: number; early?: number; makeup?: number; makeupDate?: string }, status: AttendanceForm['status'] = 'approved'): AttendanceForm => ({
  id: `A${++seq}`,
  staffId,
  date,
  shifts: ['early'],
  shiftStart: '07:30',
  shiftEnd: '16:00',
  lateArrival: m.late ? '08:00' : null,
  lateMinutes: m.late ?? 0,
  earlyLeave: m.early ? '15:00' : null,
  earlyMinutes: m.early ?? 0,
  makeupDate: m.makeup ? (m.makeupDate ?? date) : null,
  makeupFrom: m.makeup ? '16:00' : null,
  makeupTo: m.makeup ? '17:00' : null,
  makeupMinutes: m.makeup ?? 0,
  reasonKind: 'traffic',
  reason: '',
  hasProof: false,
  status,
  returnedBy: null,
  overdue: false,
  proxy: false,
  submittedAt: '2027-01-01T00:00:00Z',
  updatedAt: '2027-01-01T00:00:00Z',
  decidedBy: null,
  decidedAt: null,
  note: '',
});

describe('leaveTotals', () => {
  it('splits a form across months by date and keeps partial hours apart', () => {
    const forms = [
      leaveForm('a1', 'personal', ['2027-01-30', '2027-01-31', '2027-02-01'], { pay: 'none', deductAttendance: true }),
      partial('a1', 'personal', '2027-02-10', 4, { pay: 'none', deductAttendance: true }),
    ];
    const jan = leaveTotals([], forms, '2027-01-01', '2027-01-31', 8);
    const feb = leaveTotals([], forms, '2027-02-01', '2027-02-28', 8);
    expect(jan.byKind.personal).toEqual({ days: 2, hours: 0 });
    expect(feb.byKind.personal).toEqual({ days: 1, hours: 4 });
    expect(feb.pay).toEqual({ halfPayDays: 0, noPayDays: 1.5, deductDays: 1.5 });
  });

  it('adds 休假登記 days to the kinds, 特休 shared with 請假單', () => {
    const t = leaveTotals(
      [
        { date: '2027-03-01', type: 'special' },
        { date: '2027-03-02', type: 'designated' },
        { date: '2027-04-01', type: 'annual' },
      ],
      [leaveForm('a1', 'special', ['2027-03-05'])],
      '2027-03-01',
      '2027-03-31',
      8,
    );
    expect(t.byKind.special).toEqual({ days: 2, hours: 0 });
    expect(t.byKind.designated).toEqual({ days: 1, hours: 0 });
    expect(t.byKind.annual).toEqual({ days: 0, hours: 0 });
  });

  it('counts only forms the 主管 approved; 補休 also as hours used', () => {
    const t = leaveTotals(
      [],
      [
        leaveForm('a1', 'compTime', ['2027-03-01']),
        partial('a1', 'compTime', '2027-03-02', 3),
        leaveForm('a1', 'compTime', ['2027-03-03'], { status: 'ownerPending' }),
        leaveForm('a1', 'compTime', ['2027-03-04'], { status: 'voided' }),
      ],
      '2027-03-01',
      '2027-03-31',
      8,
    );
    expect(t.byKind.compTime).toEqual({ days: 1, hours: 3 });
    expect(t.compTimeHours).toBe(11);
  });

  it('leaves 病假 out of the kinds but not out of pay and 全勤', () => {
    const t = leaveTotals([], [leaveForm('a1', 'sick', ['2027-03-01'], { pay: 'half', deductAttendance: true })], '2027-03-01', '2027-03-31', 8);
    expect(Object.values(t.byKind).every((a) => a.days === 0 && a.hours === 0)).toBe(true);
    expect(t.pay).toEqual({ halfPayDays: 1, noPayDays: 0, deductDays: 1 });
  });
});

describe('sickTotals', () => {
  const days = (start: number, n: number) => Array.from({ length: n }, (_, i) => `2027-05-${String(start + i).padStart(2, '0')}`);

  it('marks a year under 10 days, judged on the whole year even when one month is shown', () => {
    const forms = [leaveForm('a1', 'sick', days(3, 9)), partial('a1', 'sick', '2027-06-01', 4)];
    const june = sickTotals(forms, '2027-06-01', '2027-06-30', 2027, 8);
    expect(june).toEqual({ range: { days: 0, hours: 4 }, yearDays: 9.5, underTen: true });
  });

  it('is not under 10 at 10 days', () => {
    expect(sickTotals([leaveForm('a1', 'sick', days(3, 10))], '2027-01-01', '2027-12-31', 2027, 8).underTen).toBe(false);
  });
});

describe('attendanceTotals', () => {
  it('nets make-up time against late and early minutes but never the counts', () => {
    const t = attendanceTotals(
      [
        att('a1', '2027-03-01', { late: 10 }),
        att('a1', '2027-03-02', { late: 5, early: 20 }),
        att('a1', '2027-03-03', { makeup: 30 }),
        att('a1', '2027-03-04', { late: 99 }, 'managerPending'),
        att('a1', '2027-03-05', { early: 99 }, 'rejected'),
      ],
      '2027-03-01',
      '2027-03-31',
    );
    expect(t).toEqual({ lateCount: 2, lateMinutes: 15, earlyCount: 1, earlyMinutes: 20, makeupMinutes: 30, netMissingMinutes: 5 });
  });

  it('never goes below zero and counts 補時數 on its own date', () => {
    const forms = [att('a1', '2027-03-31', { late: 10, makeup: 60, makeupDate: '2027-04-01' })];
    expect(attendanceTotals(forms, '2027-03-01', '2027-03-31')).toMatchObject({ lateMinutes: 10, makeupMinutes: 0, netMissingMinutes: 10 });
    expect(attendanceTotals(forms, '2027-04-01', '2027-04-30')).toMatchObject({ lateCount: 0, makeupMinutes: 60, netMissingMinutes: 0 });
  });
});

// ---- the page data: who sees what ----

const periods: Period[] = [{ id: 'P1', startDate: '2027-01-11', endDate: '2027-02-21', status: 'published' }];
const registered: LeaveRequest[] = [
  { id: 'r1', periodId: 'P1', staffId: 'a1', date: '2027-01-20', type: 'special', status: 'approved', submittedAt: '2027-01-01T00:00:00Z', cancelledAt: null },
];
const deps = () => ({
  repo: new InMemoryRepository({
    staff: [person('a1', 'Ada', 'assistant'), person('p1', 'Pia', 'pharmacist')],
    periods,
    roster: [],
    leaves: registered,
    leaveForms: [
      leaveForm('a1', 'personal', ['2027-01-30', '2027-02-01'], { pay: 'none', deductAttendance: true }),
      leaveForm('p1', 'sick', ['2027-02-02']),
    ],
    attendance: [att('a1', '2027-02-03', { late: 12 }), att('p1', '2027-02-04', { early: 7 })],
    rules: { [MANAGER_EMAIL_RULE]: 'boss@example.com', [OWNER_EMAIL_RULE]: 'owner@example.com' },
  }),
  clock: new FixedClock('2027-02-10'),
  identity: new FakeIdentityVerifier(),
  tokens: new MemoryTokenService(),
});

const ada: Viewer = { email: 'a1@example.com', staffId: 'a1', name: 'Ada', isAdmin: false, isOwner: false };
const manager: Viewer = { email: 'boss@example.com', staffId: null, name: '店長', isAdmin: true, isOwner: false };
const owner: Viewer = { email: 'owner@example.com', staffId: null, name: '主管', isAdmin: true, isOwner: true };

describe('getYearStats: leave and attendance', () => {
  it('cuts everything to the month chosen', () => {
    const jan = getYearStats(deps(), manager, { year: '2027', month: '1' });
    expect(jan.month).toBe(1);
    const a1 = jan.leave.find((r) => r.staffId === 'a1')!;
    expect([a1.byKind.special.days, a1.byKind.personal.days]).toEqual([1, 1]);
    expect(jan.attendance.find((r) => r.staffId === 'a1')!.lateCount).toBe(0);

    const feb = getYearStats(deps(), manager, { year: '2027', month: '2' });
    expect(feb.leave.find((r) => r.staffId === 'a1')!.byKind.personal.days).toBe(1);
    expect(feb.attendance.find((r) => r.staffId === 'a1')).toMatchObject({ lateCount: 1, lateMinutes: 12, netMissingMinutes: 12 });
  });

  it('lists pharmacists first, sick leave apart', () => {
    const s = getYearStats(deps(), manager, { year: '2027' });
    expect(s.leave.map((r) => r.staffId)).toEqual(['p1', 'a1']);
    expect(s.leave[0].sick).toEqual({ range: { days: 1, hours: 0 }, yearDays: 1, underTen: true });
  });

  it('gives a colleague only their own rows and no pay or 全勤', () => {
    const s = getYearStats(deps(), ada, { year: '2027' });
    expect(s.leave.map((r) => r.staffId)).toEqual(['a1']);
    expect(s.attendance.map((r) => r.staffId)).toEqual(['a1']);
    expect(s.leave[0].pay).toBeNull();
    expect(s.owner).toBe(false);
  });

  it('hides pay and 全勤 from the 店長 and shows them to the 主管', () => {
    expect(getYearStats(deps(), manager, { year: '2027' }).leave.every((r) => r.pay === null)).toBe(true);
    const a1 = getYearStats(deps(), owner, { year: '2027' }).leave.find((r) => r.staffId === 'a1')!;
    expect(a1.pay).toEqual({ halfPayDays: 0, noPayDays: 2, deductDays: 2 });
  });

  it('rejects a malformed month', () => {
    expect(() => getYearStats(deps(), ada, { year: '2027', month: '13' })).toThrow('月份');
  });

  it('applies the limits on the server through the API', () => {
    const d = deps();
    const call = (email: string) => {
      const login = handleRequest(d, { action: 'login', idToken: email });
      if (!login.ok) throw new Error(login.error.message);
      const res = handleRequest(d, { action: 'yearStats', token: (login.data as { token: string }).token, year: '2027', month: '2' });
      if (!res.ok) throw new Error(res.error.message);
      return res.data as YearStats;
    };
    const mine = call('a1@example.com');
    expect(mine.month).toBe(2);
    expect(mine.leave.map((r) => [r.staffId, r.pay])).toEqual([['a1', null]]);
    expect(call('boss@example.com').leave.every((r) => r.pay === null)).toBe(true);
    expect(call('owner@example.com').leave.find((r) => r.staffId === 'a1')!.pay).toEqual({ halfPayDays: 0, noPayDays: 1, deductDays: 1 });
  });
});

describe('leave and attendance CSVs', () => {
  it('writes the 主管 leave table with pay and 全勤 at the end', () => {
    const lines = leaveStatsCsv(getYearStats(deps(), owner, { year: '2027' })).slice(1).trimEnd().split('\r\n');
    const head = lines[0].split(',');
    expect(head.slice(0, 4)).toEqual(['姓名', '職務', '指定休假（天）', '指定休假（時）']);
    expect(head.slice(-8)).toEqual(['補休已用（時）', '病假（天）', '病假（時）', '年度病假（天）', '年度病假未滿10日', '工資折半（天）', '工資不給（天）', '扣全勤（天）']);
    const a1 = lines.find((l) => l.startsWith('Ada,'))!.split(',');
    expect(a1[head.indexOf('事假（天）')]).toBe('2');
    expect(a1[head.indexOf('特休（天）')]).toBe('1');
    expect(a1.slice(-3)).toEqual(['0', '2', '2']);
  });

  it('writes the 出勤異常 table', () => {
    const csv = attendanceStatsCsv(getYearStats(deps(), owner, { year: '2027' }));
    expect(csv).toBe('﻿姓名,職務,遲到次數,遲到分鐘,早退次數,早退分鐘,補時數分鐘,淨缺少分鐘\r\nPia,藥師,0,0,1,7,0,7\r\nAda,助理,1,12,0,0,0,12\r\n');
  });
});
