import { describe, expect, it } from 'vitest';
import {
  FakeIdentityVerifier,
  FixedClock,
  InMemoryRepository,
  MemoryTokenService,
  type MemoryData,
} from '../src/adapters/memory/InMemoryRepository';
import { handleRequest } from '../src/app/api';
import type { LoginResult } from '../src/app/auth';
import { getWeekRoster } from '../src/app/getWeekRoster';
import type { Deps } from '../src/app/ports';
import type { RosterEntry, ShiftCode, Staff } from '../src/domain/types';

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

// Sheet order deliberately puts an assistant before the pharmacists.
const STAFF = [
  person('a1', 'Ada', 'assistant'),
  person('p1', 'Pia', 'pharmacist'),
  person('a2', 'Ben', 'assistant'),
  person('p2', 'Paz', 'pharmacist'),
];

const entry = (date: string, shift: ShiftCode, staffId: string, periodId = 'P1'): RosterEntry => ({
  periodId,
  date,
  shift,
  staffId,
  source: 'import',
});

// 2027-01-11 is a Monday.
function setup(roster: RosterEntry[], today = '2027-01-13'): Deps {
  const data: MemoryData = {
    staff: STAFF,
    periods: [
      { id: 'P1', startDate: '2027-01-11', endDate: '2027-02-21', status: 'published' },
      { id: 'P2', startDate: '2027-02-22', endDate: '2027-04-04', status: 'scheduling' },
    ],
    roster,
  };
  return {
    repo: new InMemoryRepository(data),
    clock: new FixedClock(today),
    identity: new FakeIdentityVerifier(),
    tokens: new MemoryTokenService(),
  };
}

const names = (people: { name: string }[]) => people.map((p) => p.name);

describe('getWeekRoster', () => {
  it('lists pharmacists before assistants, each group in sheet order', () => {
    const deps = setup([
      entry('2027-01-11', 'early', 'a2'),
      entry('2027-01-11', 'early', 'p2'),
      entry('2027-01-11', 'early', 'a1'),
      entry('2027-01-11', 'early', 'p1'),
      entry('2027-01-11', 'late', 'a2'),
    ]);

    const week = getWeekRoster(deps, { week: '2027-01-11' });

    expect(names(week.days[0].early)).toEqual(['Pia', 'Paz', 'Ada', 'Ben']);
    expect(names(week.days[0].late)).toEqual(['Ben']);
  });

  it('covers Monday to Sunday of the week containing the given date', () => {
    const deps = setup([
      entry('2027-01-10', 'early', 'p1'), // Sunday before
      entry('2027-01-11', 'early', 'p1'), // Monday
      entry('2027-01-17', 'late', 'p1'), // Sunday
      entry('2027-01-18', 'early', 'p1'), // next Monday
    ]);

    const week = getWeekRoster(deps, { week: '2027-01-15' });

    expect(week.weekStart).toBe('2027-01-11');
    expect(week.weekEnd).toBe('2027-01-17');
    expect(week.days.map((d) => d.date)).toEqual([
      '2027-01-11', '2027-01-12', '2027-01-13', '2027-01-14', '2027-01-15', '2027-01-16', '2027-01-17',
    ]);
    expect(names(week.days[0].early)).toEqual(['Pia']);
    expect(names(week.days[6].late)).toEqual(['Pia']);
    const total = week.days.reduce((n, d) => n + d.early.length + d.late.length, 0);
    expect(total).toBe(2);
  });

  it('defaults to the current week and marks today', () => {
    const deps = setup([], '2027-01-13');

    const week = getWeekRoster(deps);

    expect(week.weekStart).toBe('2027-01-11');
    expect(week.days.filter((d) => d.isToday).map((d) => d.date)).toEqual(['2027-01-13']);
  });

  it('summarises my week and highlights me', () => {
    const deps = setup([
      entry('2027-01-11', 'early', 'a1'),
      entry('2027-01-12', 'early', 'a1'),
      entry('2027-01-14', 'late', 'a1'),
      entry('2027-01-14', 'late', 'p1'),
      entry('2027-01-18', 'early', 'a1'), // next week: not counted
    ]);

    const week = getWeekRoster(deps, { week: '2027-01-11', me: 'a1' });

    expect(week.me).toMatchObject({ staffId: 'a1', name: 'Ada', days: 3 });
    expect(week.me!.shifts).toEqual([
      { date: '2027-01-11', weekday: 0, shift: 'early' },
      { date: '2027-01-12', weekday: 1, shift: 'early' },
      { date: '2027-01-14', weekday: 3, shift: 'late' },
    ]);
    expect(week.days[3].late.map((p) => [p.name, p.isMe])).toEqual([
      ['Pia', false],
      ['Ada', true],
    ]);
  });

  it('has no summary when "me" is absent or unknown', () => {
    const deps = setup([entry('2027-01-11', 'early', 'a1')]);

    expect(getWeekRoster(deps, { week: '2027-01-11' }).me).toBeNull();
    expect(getWeekRoster(deps, { week: '2027-01-11', me: 'nobody' }).me).toBeNull();
  });

  it('hides periods that are not published yet', () => {
    const deps = setup([entry('2027-02-22', 'early', 'p1', 'P2')]);

    const week = getWeekRoster(deps, { week: '2027-02-22' });

    expect(week.days[0].early).toEqual([]);
  });

  it('a week spanning two periods shows both when published', () => {
    const deps = setup([]);
    const data: MemoryData = {
      staff: STAFF,
      periods: [
        { id: 'A', startDate: '2027-01-01', endDate: '2027-01-13', status: 'published' },
        { id: 'B', startDate: '2027-01-14', endDate: '2027-02-24', status: 'published' },
      ],
      roster: [entry('2027-01-13', 'early', 'p1', 'A'), entry('2027-01-14', 'early', 'p2', 'B')],
    };
    deps.repo = new InMemoryRepository(data);

    const week = getWeekRoster(deps, { week: '2027-01-11' });

    expect(names(week.days[2].early)).toEqual(['Pia']);
    expect(names(week.days[3].early)).toEqual(['Paz']);
  });
});

describe('handleRequest weekRoster', () => {
  const signedIn = (deps: Deps) => {
    const res = handleRequest(deps, { action: 'login', idToken: 'a1@example.com' });
    return res.ok ? (res.data as LoginResult).token : '';
  };

  it('returns the week for a signed-in colleague', () => {
    const deps = setup([]);
    const res = handleRequest(deps, { action: 'weekRoster', token: signedIn(deps), week: '2027-01-12' });
    expect(res.ok && (res.data as { weekStart: string }).weekStart).toBe('2027-01-11');
  });

  it('rejects a malformed date', () => {
    const deps = setup([]);
    const res = handleRequest(deps, { action: 'weekRoster', token: signedIn(deps), week: '2027-02-30' });
    expect(res).toEqual({ ok: false, error: expect.objectContaining({ code: 'INVALID_DATE' }) });
  });

  it('rejects an unknown action', () => {
    const res = handleRequest(setup([]), { action: 'dropTables' });
    expect(res).toEqual({ ok: false, error: expect.objectContaining({ code: 'UNKNOWN_ACTION' }) });
  });
});
