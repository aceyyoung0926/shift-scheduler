import { describe, expect, it } from 'vitest';
import {
  FakeIdentityVerifier,
  FixedClock,
  InMemoryRepository,
  MemoryTokenService,
} from '../src/adapters/memory/InMemoryRepository';
import { handleRequest } from '../src/app/api';
import { MANAGER_EMAIL_RULE, type Viewer } from '../src/app/auth';
import { getYearStats, yearStatsCsv } from '../src/app/yearStats';
import type { LeaveRequest, LeaveType, Period, RosterEntry, ShiftCode, SpecialDay, Staff } from '../src/domain/types';

const person = (id: string, name: string, role: Staff['role'], extra: Partial<Staff> = {}): Staff => ({
  id,
  name,
  shortName: name[0],
  role,
  allowedShifts: ['early', 'late'],
  email: `${id}@example.com`,
  startDate: null,
  endDate: null,
  ...extra,
});
const on = (periodId: string, staffId: string, date: string, shift: ShiftCode = 'late'): RosterEntry => ({
  periodId,
  date,
  shift,
  staffId,
  source: 'auto',
});
const leave = (periodId: string, staffId: string, date: string, type: LeaveType, status: LeaveRequest['status'] = 'approved'): LeaveRequest => ({
  id: `${staffId}-${date}`,
  periodId,
  staffId,
  date,
  type,
  status,
  submittedAt: '2026-11-01T00:00:00Z',
  cancelledAt: null,
});
const leaves: LeaveRequest[] = [
  // a1 in 2026: one 特休, one 指定休假.
  leave('P1', 'a1', '2026-12-28', 'special'),
  leave('P1', 'a1', '2026-12-29', 'designated', 'active'),
  // a1 in 2027: two 年假, one 指定休假, plus leave that is not in effect or not published.
  leave('P1', 'a1', '2027-01-04', 'annual'),
  leave('P2', 'a1', '2027-01-20', 'annual'),
  leave('P2', 'a1', '2027-01-21', 'designated', 'active'),
  leave('P2', 'a1', '2027-01-22', 'special', 'pending'),
  leave('P2', 'a1', '2027-01-25', 'annual', 'rejected'),
  leave('P2', 'a1', '2027-01-26', 'designated', 'cancelled'),
  leave('P3', 'a1', '2027-03-01', 'special'),
];
const special = (date: string, kind: SpecialDay['kind']): SpecialDay => ({ date, kind, note: '', overtimeQuota: 3 });

// P1 spans New Year: 2026-11-30 (Mon) .. 2027-01-10 (Sun). P2 is published, P3 still a draft.
const periods: Period[] = [
  { id: 'P1', startDate: '2026-11-30', endDate: '2027-01-10', status: 'published' },
  { id: 'P2', startDate: '2027-01-11', endDate: '2027-02-21', status: 'published' },
  { id: 'P3', startDate: '2027-02-22', endDate: '2027-04-04', status: 'scheduling' },
];
const roster: RosterEntry[] = [
  // a1 in 2026: Thu 12-31 (holiday), Sat 12-26 (weekend).
  on('P1', 'a1', '2026-12-26'),
  on('P1', 'a1', '2026-12-31'),
  // a1 in 2027: Fri 01-01 holiday on both shifts (one day), Sat 01-02 weekend, Mon 01-11, Sat 02-13 overtime.
  on('P1', 'a1', '2027-01-01', 'early'),
  on('P1', 'a1', '2027-01-01', 'late'),
  on('P1', 'a1', '2027-01-02'),
  on('P2', 'a1', '2027-01-11'),
  on('P2', 'a1', '2027-02-13'),
  // p1 in 2027: two overtime-free days.
  on('P2', 'p1', '2027-01-12'),
  on('P2', 'p1', '2027-01-13'),
  // Draft period: never counted.
  on('P3', 'a1', '2027-02-22'),
  on('P3', 'p1', '2027-02-23'),
];
const specialDays = [special('2026-12-31', 'holiday'), special('2027-01-01', 'holiday'), special('2027-02-13', 'overtime')];

const deps = (today = '2027-01-13') => ({
  repo: new InMemoryRepository({
    staff: [
      person('a1', 'Ada', 'assistant'),
      person('p1', 'Pia', 'pharmacist'),
      person('a2', 'Ann', 'assistant'),
      person('x1', 'Old, "Xu"', 'assistant', { endDate: '2026-06-30' }),
    ],
    periods,
    roster,
    specialDays,
    leaves,
    rules: { [MANAGER_EMAIL_RULE]: 'boss@example.com' },
  }),
  clock: new FixedClock(today),
  identity: new FakeIdentityVerifier(),
  tokens: new MemoryTokenService(),
});

const ada: Viewer = { email: 'a1@example.com', staffId: 'a1', name: 'Ada', isAdmin: false, isOwner: false };
const manager: Viewer = { email: 'boss@example.com', staffId: null, name: '店長', isAdmin: true, isOwner: false };

describe('getYearStats', () => {
  it('splits a period that spans New Year by date', () => {
    const y2026 = getYearStats(deps(), ada, { year: '2026' });
    expect(y2026.rows).toEqual([
      {
        staffId: 'a1', name: 'Ada', role: 'assistant', isMe: true,
        holidayDays: 1, overtimeDays: 0, weekendDays: 1, totalDays: 2,
        specialLeave: 1, annualLeave: 0, otherLeave: 1,
      },
    ]);
    expect(y2026.through).toBe('2026-12-31');

    const y2027 = getYearStats(deps(), ada, { year: '2027' });
    expect(y2027.rows[0]).toMatchObject({ holidayDays: 1, overtimeDays: 1, weekendDays: 1, totalDays: 4 });
    // The draft period P3 does not count, so the year runs through P2's last worked day.
    expect(y2027.through).toBe('2027-02-13');
  });

  it('counts leave in effect by kind: 特休, 年假, and the other kinds together', () => {
    // Pending / rejected / cancelled leave and leave in the draft period P3 do not count.
    const row = getYearStats(deps(), ada, { year: '2027' }).rows[0];
    expect([row.specialLeave, row.annualLeave, row.otherLeave]).toEqual([0, 2, 1]);
  });

  it('defaults to this year and lists the years with a published roster', () => {
    const s = getYearStats(deps(), ada);
    expect(s.year).toBe(2027);
    expect(s.years).toEqual([2026, 2027]);
  });

  it('gives a colleague only their own row', () => {
    const s = getYearStats(deps(), ada, { year: '2027' });
    expect(s.rows.map((r) => r.staffId)).toEqual(['a1']);
  });

  it('gives the manager everyone employed that year, ranked by holidays, then overtime, then total days', () => {
    const s = getYearStats(deps(), manager, { year: '2027' });
    // x1 left in 2026 and has no 2027 roster, so is not listed.
    expect(s.rows.map((r) => [r.staffId, r.holidayDays, r.overtimeDays, r.totalDays, r.isMe])).toEqual([
      ['a1', 1, 1, 4, false],
      ['p1', 0, 0, 2, false],
      ['a2', 0, 0, 0, false],
    ]);
    // In 2026 x1 was still employed; ties fall back to pharmacists first, then sheet order.
    expect(getYearStats(deps(), manager, { year: '2026' }).rows.map((r) => r.staffId)).toEqual(['a1', 'p1', 'a2', 'x1']);
  });

  it('rejects a malformed year', () => {
    expect(() => getYearStats(deps(), ada, { year: 'abc' })).toThrow('年份');
  });
});

describe('yearStats action', () => {
  it('serves colleagues their own row and the manager everyone', () => {
    const d = deps();
    const token = (email: string) => {
      const res = handleRequest(d, { action: 'login', idToken: email });
      if (!res.ok) throw new Error(res.error.message);
      return (res.data as { token: string }).token;
    };
    const mine = handleRequest(d, { action: 'yearStats', token: token('a1@example.com'), year: '2027' });
    expect(mine.ok && (mine.data as { rows: unknown[] }).rows).toHaveLength(1);
    const all = handleRequest(d, { action: 'yearStats', token: token('boss@example.com'), year: '2027' });
    expect(all.ok && (all.data as { rows: unknown[] }).rows).toHaveLength(3);
  });
});

describe('yearStatsCsv', () => {
  it('writes a ranked table Excel can open, quoting awkward names', () => {
    const csv = yearStatsCsv(getYearStats(deps(), manager, { year: '2026' }));
    expect(csv.startsWith('\uFEFF排名,姓名,職務,國定假日上班,加班天數,週末天數,總上班天數,特休,年假,其他假別\r\n')).toBe(true);
    const lines = csv.slice(1).trimEnd().split('\r\n');
    expect(lines[1]).toBe('1,Ada,助理,1,0,1,2,1,0,1');
    expect(lines).toContain('4,"Old, ""Xu""",助理,0,0,0,0,0,0,0');
  });
});
