import { describe, expect, it } from 'vitest';
import {
  FakeIdentityVerifier,
  FixedClock,
  InMemoryRepository,
  MemoryTokenService,
  type MemoryData,
} from '../src/adapters/memory/InMemoryRepository';
import type { Viewer } from '../src/app/auth';
import { getPeriodGrid, type GridCell, type PeriodGrid } from '../src/app/getPeriodGrid';
import { importPeriod, type ImportPayload } from '../src/app/importPeriod';
import type { Deps } from '../src/app/ports';
import type { LeaveRequest, LeaveType, Staff } from '../src/domain/types';

const person = (id: string, name: string, role: Staff['role'], allowed: Staff['allowedShifts'] = ['early', 'late']): Staff => ({
  id,
  name,
  shortName: name[0],
  role,
  allowedShifts: allowed,
  email: `${id}@example.com`,
  startDate: null,
  endDate: null,
});

const STAFF = [
  person('a1', 'Ada', 'assistant'),
  person('p1', 'Pia', 'pharmacist'),
  person('a2', 'Ben', 'assistant', ['early']),
  person('a3', 'Cal', 'assistant', ['late']),
];

const colleague = (staffId: string): Viewer => ({ email: `${staffId}@example.com`, staffId, name: staffId, isAdmin: false, isOwner: false });
const manager: Viewer = { email: 'boss@example.com', staffId: null, name: '店長', isAdmin: true, isOwner: false };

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

// P1: 2027-01-11 (Mon) .. 2027-02-21 (42 days)
function setup(extra: Partial<MemoryData> = {}, today = '2027-01-13'): Deps {
  return {
    repo: new InMemoryRepository({
      staff: STAFF,
      periods: [
        { id: 'P0', startDate: '2026-11-30', endDate: '2027-01-10', status: 'published' },
        { id: 'P1', startDate: '2027-01-11', endDate: '2027-02-21', status: 'published' },
        { id: 'P2', startDate: '2027-02-22', endDate: '2027-04-04', status: 'scheduling' },
      ],
      roster: [
        { periodId: 'P1', date: '2027-01-11', shift: 'early', staffId: 'a2', source: 'import' },
        { periodId: 'P1', date: '2027-01-11', shift: 'early', staffId: 'p1', source: 'import' },
        { periodId: 'P1', date: '2027-01-11', shift: 'late', staffId: 'a1', source: 'import' },
        { periodId: 'P1', date: '2027-01-12', shift: 'late', staffId: 'a3', source: 'import' },
      ],
      leaves: [
        leave('a1', '2027-01-12', 'special'),
        leave('a2', '2027-01-13', 'designated', 'active'),
        leave('a3', '2027-01-14', 'annual', 'cancelled'),
        leave('a3', '2027-01-15', 'annual', 'pending'),
      ],
      ...extra,
    }),
    clock: new FixedClock(today),
    identity: new FakeIdentityVerifier(),
    tokens: new MemoryTokenService(),
  };
}

const rowOf = (grid: PeriodGrid, shift: 'early' | 'late', staffId: string) =>
  grid.shifts.find((s) => s.shift === shift)!.rows.find((r) => r.staffId === staffId);
const cell = (grid: PeriodGrid, shift: 'early' | 'late', staffId: string, date: string): GridCell =>
  rowOf(grid, shift, staffId)!.cells[grid.dates.findIndex((d) => d.date === date)];

describe('getPeriodGrid', () => {
  it('lays out early on top and late below, people × 42 dates, pharmacists first', () => {
    const grid = getPeriodGrid(setup(), colleague('a1'));

    expect(grid.period).toEqual({ id: 'P1', startDate: '2027-01-11', endDate: '2027-02-21', status: 'published' });
    expect(grid.dates).toHaveLength(42);
    expect(grid.dates[2]).toEqual({ date: '2027-01-13', weekday: 2, isToday: true, special: null });
    expect(grid.shifts.map((s) => s.shift)).toEqual(['early', 'late']);
    // Only people who can work the shift get a row.
    expect(grid.shifts[0].rows.map((r) => r.staffId)).toEqual(['p1', 'a1', 'a2']);
    expect(grid.shifts[1].rows.map((r) => r.staffId)).toEqual(['p1', 'a1', 'a3']);
    expect(cell(grid, 'early', 'a2', '2027-01-11')).toEqual({ kind: 'on' });
    expect(cell(grid, 'early', 'a1', '2027-01-11')).toEqual({ kind: 'off' });
    expect(rowOf(grid, 'late', 'a1')!.isMe).toBe(true);
  });

  it("titles each shift with the times of the time groups on that table, default first", () => {
    const staff = STAFF.map((s) => ({ ...s, timeGroup: ({ p1: 'D', a2: 'B', a3: 'E' } as Record<string, string>)[s.id] ?? '' }));
    const shiftTimes = [
      { group: '', shift: 'early' as const, start: '07:30', end: '16:00' },
      { group: '', shift: 'late' as const, start: '15:00', end: '23:00' },
      { group: 'B', shift: 'early' as const, start: '08:00', end: '16:30' },
      { group: 'B', shift: 'late' as const, start: '15:00', end: '23:00' },
      { group: 'D', shift: 'early' as const, start: '08:00', end: '16:30' },
      { group: 'D', shift: 'late' as const, start: '14:00', end: '22:00' },
      { group: 'E', shift: 'late' as const, start: '14:30', end: '23:00' },
    ];
    const grid = getPeriodGrid(setup({ staff, shiftTimes }), colleague('a1'));
    expect(grid.shifts.map((s) => s.times)).toEqual([
      ['07:30–16:00', '08:00–16:30'],
      ['15:00–23:00', '14:00–22:00', '14:30–23:00'],
    ]);
  });

  it('titles each shift with the built-in times when nobody has a group', () => {
    expect(getPeriodGrid(setup(), colleague('a1')).shifts.map((s) => s.times)).toEqual([['07:30–16:00'], ['15:00–23:00']]);
  });

  it('counts heads per day by role', () => {
    const grid = getPeriodGrid(setup(), colleague('a1'));
    expect(grid.shifts[0].counts[0]).toEqual({ pharmacist: 1, assistant: 1 });
    expect(grid.shifts[1].counts[0]).toEqual({ pharmacist: 0, assistant: 1 });
    expect(grid.shifts[1].counts[1]).toEqual({ pharmacist: 0, assistant: 1 });
  });

  it("shows the kind of someone else's leave, in every row of that person", () => {
    const grid = getPeriodGrid(setup(), colleague('a3'));
    expect(cell(grid, 'early', 'a1', '2027-01-12')).toEqual({ kind: 'leave', leaveType: 'special' });
    expect(cell(grid, 'late', 'a1', '2027-01-12')).toEqual({ kind: 'leave', leaveType: 'special' });
    expect(cell(grid, 'early', 'a2', '2027-01-13')).toEqual({ kind: 'leave', leaveType: 'designated' });
  });

  it('shows my own kind of leave to me', () => {
    const grid = getPeriodGrid(setup(), colleague('a1'));
    expect(cell(grid, 'late', 'a1', '2027-01-12')).toEqual({ kind: 'leave', leaveType: 'special' });
    expect(cell(grid, 'early', 'a2', '2027-01-13')).toEqual({ kind: 'leave', leaveType: 'designated' });
  });

  it('shows every kind of leave to the manager', () => {
    const grid = getPeriodGrid(setup(), manager);
    expect(cell(grid, 'late', 'a1', '2027-01-12')).toEqual({ kind: 'leave', leaveType: 'special' });
    expect(cell(grid, 'early', 'a2', '2027-01-13')).toEqual({ kind: 'leave', leaveType: 'designated' });
  });

  it('ignores cancelled and not-yet-approved leave', () => {
    const grid = getPeriodGrid(setup(), manager);
    expect(cell(grid, 'late', 'a3', '2027-01-14')).toEqual({ kind: 'off' });
    expect(cell(grid, 'late', 'a3', '2027-01-15')).toEqual({ kind: 'off' });
  });

  it('lets colleagues open only published periods; the manager sees all', () => {
    expect(getPeriodGrid(setup(), colleague('a1')).periods.map((p) => p.id)).toEqual(['P0', 'P1']);
    expect(getPeriodGrid(setup(), manager).periods.map((p) => p.id)).toEqual(['P0', 'P1', 'P2']);
    expect(() => getPeriodGrid(setup(), colleague('a1'), { periodId: 'P2' })).toThrow('找不到');
    expect(getPeriodGrid(setup(), manager, { periodId: 'P2' }).period.id).toBe('P2');
  });

  it('leaves out people who had left before the period, unless they are on it', () => {
    const left = { ...person('a9', 'Zed', 'assistant'), endDate: '2027-01-01' };
    const grid = getPeriodGrid(setup({ staff: [...STAFF, left] }), manager);
    expect(rowOf(grid, 'early', 'a9')).toBeUndefined();
  });
});

describe('importPeriod', () => {
  const payload: ImportPayload = {
    startDate: '2027-01-11',
    shifts: [
      { date: '2027-01-11', shift: 'early', who: 'P' },
      { date: '2027-01-11', shift: 'early', who: 'Ben' },
      { date: '2027-01-11', shift: 'late', who: 'A' },
      { date: '2027-02-21', shift: 'late', who: 'C' },
    ],
    leaves: [{ date: '2027-01-12', who: 'A', type: 'designated' }],
  };
  const fresh = () => setup({ periods: [], roster: [], leaves: [] });

  it('dry run validates and reports without writing', () => {
    const deps = fresh();
    const res = importPeriod(deps, payload, true);
    expect(res).toMatchObject({ periodId: '2027-01-11', endDate: '2027-02-21', rosterCount: 4, leaveCount: 1, written: false });
    expect(deps.repo.listPeriods()).toEqual([]);
  });

  it('writes a published period whose grid matches the input', () => {
    const deps = fresh();
    importPeriod(deps, payload, false);

    const grid = getPeriodGrid(deps, manager);
    expect(grid.period.id).toBe('2027-01-11');
    expect(cell(grid, 'early', 'p1', '2027-01-11')).toEqual({ kind: 'on' });
    expect(cell(grid, 'early', 'a2', '2027-01-11')).toEqual({ kind: 'on' });
    expect(cell(grid, 'late', 'a3', '2027-02-21')).toEqual({ kind: 'on' });
    expect(cell(grid, 'late', 'a1', '2027-01-12')).toEqual({ kind: 'leave', leaveType: 'designated' });
    // Readable for the next period's cross-period consecutive-day check.
    expect(deps.repo.listRoster('2027-02-16', '2027-02-21').map((e) => e.staffId)).toEqual(['a3']);
  });

  it('re-importing replaces the period instead of duplicating it', () => {
    const deps = fresh();
    importPeriod(deps, payload, false);
    importPeriod(deps, { ...payload, shifts: payload.shifts.slice(0, 1), leaves: [] }, false);

    expect(deps.repo.listPeriods()).toHaveLength(1);
    expect(deps.repo.listRoster('2027-01-11', '2027-02-21')).toHaveLength(1);
    expect(deps.repo.listLeaves('2027-01-11', '2027-02-21')).toHaveLength(0);
  });

  it('rejects unknown people and dates outside the period, writing nothing', () => {
    const deps = fresh();
    const bad: ImportPayload = {
      ...payload,
      shifts: [...payload.shifts, { date: '2027-01-11', shift: 'late', who: '??' }, { date: '2027-02-22', shift: 'early', who: 'A' }],
    };
    expect(() => importPeriod(deps, bad, false)).toThrow(/找不到「\?\?」[\s\S]*不在這一期/);
    expect(deps.repo.listPeriods()).toEqual([]);
  });

  it('reads a mark on one shift\'s table as "not this shift" when the person works the other shift', () => {
    const deps = fresh();
    const res = importPeriod(
      deps,
      {
        startDate: '2027-01-11',
        shifts: [{ date: '2027-01-11', shift: 'late', who: 'A' }],
        leaves: [
          { date: '2027-01-11', who: 'Ada', type: 'designated', shift: 'early' }, // works late: not leave
          { date: '2027-01-12', who: 'Ada', type: 'designated', shift: 'early' }, // off all day: leave
          { date: '2027-01-12', who: 'Ada', type: 'designated', shift: 'late' },
        ],
      },
      false,
    );

    expect(res).toMatchObject({ rosterCount: 1, leaveCount: 1, unavailableCount: 1, warnings: [] });
    const grid = getPeriodGrid(deps, manager);
    expect(cell(grid, 'early', 'a1', '2027-01-11')).toEqual({ kind: 'unavailable' });
    expect(cell(grid, 'late', 'a1', '2027-01-11')).toEqual({ kind: 'on' });
    expect(cell(grid, 'early', 'a1', '2027-01-12')).toEqual({ kind: 'leave', leaveType: 'designated' });
    expect(deps.repo.listLeaves('2027-01-11', '2027-01-11')).toEqual([]);
  });

  it('rejects a start date that is not a Monday', () => {
    expect(() => importPeriod(fresh(), { ...payload, startDate: '2027-01-12' }, true)).toThrow('星期一');
  });

  it('warns about two shifts in a day, a shift outside someone\'s usual, and leave on a working day', () => {
    const res = importPeriod(
      fresh(),
      {
        startDate: '2027-01-11',
        shifts: [
          { date: '2027-01-11', shift: 'early', who: 'A' },
          { date: '2027-01-11', shift: 'late', who: 'A' },
          { date: '2027-01-12', shift: 'late', who: 'B' },
        ],
        leaves: [{ date: '2027-01-11', who: 'A', type: 'special' }],
      },
      true,
    );
    expect(res.warnings).toEqual([
      '2027-01-11：Ada 同一天早晚班都有',
      '2027-01-12 晚班：Ben 平常不上這個班別',
      '2027-01-11：Ada 同一天有排班也有休假',
    ]);
  });
});
