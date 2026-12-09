import { describe, expect, it } from 'vitest';
import {
  FakeIdentityVerifier,
  FixedClock,
  InMemoryRepository,
  MemoryTokenService,
} from '../src/adapters/memory/InMemoryRepository';
import { handleRequest, type ApiResponse } from '../src/app/api';
import { MANAGER_EMAIL_RULE, type LoginResult } from '../src/app/auth';
import type { BatchResult, DayEntry, RegistrationView } from '../src/app/leave';
import type { Deps } from '../src/app/ports';
import type { LeaveRequest, Staff } from '../src/domain/types';

// Current period starts Mon 2026-11-30, so registration for the next period
// (Mon 2027-01-11 .. Sun 2027-02-21) opens Mon 2026-12-07 12:00 and closes
// Mon 2026-12-21 12:00, Taipei time.
const OPEN = '2026-12-07T12:00:00+08:00';
const CLOSE = '2026-12-21T12:00:00+08:00';
const WED = '2027-01-13';
const SAT = '2027-01-16';

const person = (id: string, role: Staff['role']): Staff => ({
  id,
  name: id.toUpperCase(),
  shortName: id[0],
  role,
  allowedShifts: ['early', 'late'],
  email: `${id}@example.com`,
  startDate: null,
  endDate: null,
});

function setup(at = '2026-12-08T09:00:00+08:00') {
  const clock = new FixedClock('2026-12-08');
  clock.at(at);
  const repo = new InMemoryRepository({
    staff: ['p1', 'p2'].map((id) => person(id, 'pharmacist')).concat(['a1', 'a2', 'a3', 'a4'].map((id) => person(id, 'assistant'))),
    periods: [{ id: '2026-11-30', startDate: '2026-11-30', endDate: '2027-01-10', status: 'published' }],
    roster: [],
    rules: { [MANAGER_EMAIL_RULE]: 'boss@example.com' },
  });
  const deps: Deps = { repo, clock, identity: new FakeIdentityVerifier(), tokens: new MemoryTokenService() };
  const tokens = new Map<string, string>();
  const as = (who: string) => {
    if (!tokens.has(who)) {
      const email = who === 'boss' ? 'boss@example.com' : `${who}@example.com`;
      const res = handleRequest(deps, { action: 'login', idToken: email });
      tokens.set(who, (res as { data: LoginResult }).data.token);
    }
    return tokens.get(who)!;
  };
  const call = (who: string, action: string, params: Record<string, string> = {}) =>
    handleRequest(deps, { action, token: as(who), ...params });
  const register = (who: string, date: string) => call(who, 'registerLeave', { date });
  return { clock, repo, call, register };
}

const code = (res: ApiResponse) => (res.ok ? 'OK' : res.error.code);
const leaveOf = (res: ApiResponse) => (res as { data: LeaveRequest }).data;

describe('registration window', () => {
  it('is closed before Monday of week 2 at 12:00 and tells when it opens', () => {
    const { call, register } = setup('2026-12-07T11:59:59+08:00');
    const view = (call('a1', 'registration') as { data: RegistrationView }).data;
    expect(view.window).toMatchObject({ periodId: '2027-01-11', endDate: '2027-02-21', state: 'before' });
    expect(view.window.opensAt).toBe(Date.parse(OPEN));
    expect(code(register('a1', WED))).toBe('CLOSED');
  });

  it('is open from 12:00 on Monday of week 2', () => {
    const { register } = setup(OPEN);
    expect(code(register('a1', WED))).toBe('OK');
  });

  it('closes at 12:00 on Monday of week 4: no new leave, no cancelling; the next window is shown', () => {
    const { clock, call, register } = setup();
    const leave = leaveOf(register('a1', WED));
    clock.at(CLOSE);
    expect(code(register('a2', WED))).toBe('CLOSED');
    expect(code(call('a1', 'cancelLeave', { leaveId: leave.id }))).toBe('CLOSED');
    const view = (call('a1', 'registration') as { data: RegistrationView }).data;
    expect(view.window).toMatchObject({ periodId: '2027-02-22', state: 'before' });
  });

  it('only accepts dates in the next period', () => {
    const { register } = setup();
    expect(code(register('a1', '2027-01-10'))).toBe('INVALID_DATE');
    expect(code(register('a1', '2027-02-22'))).toBe('INVALID_DATE');
  });
});

describe('daily caps, first come first served', () => {
  it('lets one pharmacist off per day; the second is refused', () => {
    const { register } = setup();
    expect(code(register('p1', WED))).toBe('OK');
    expect(code(register('p2', WED))).toBe('FULL');
  });

  it('counts pharmacists and assistants separately', () => {
    const { register } = setup();
    expect(code(register('p1', WED))).toBe('OK');
    expect(code(register('a1', WED))).toBe('OK');
    expect(code(register('a2', WED))).toBe('OK');
    expect(code(register('a3', WED))).toBe('FULL'); // weekday: 2 assistants
  });

  it('allows 3 assistants on a weekend day', () => {
    const { register } = setup();
    for (const a of ['a1', 'a2', 'a3']) expect(code(register(a, SAT))).toBe('OK');
    expect(code(register('a4', SAT))).toBe('FULL');
  });

  it('refuses the same day twice', () => {
    const { register } = setup();
    register('a1', WED);
    expect(code(register('a1', WED))).toBe('ALREADY');
  });

  it('frees the slot at once on cancel, so the next person can take it', () => {
    const { call, register } = setup();
    const leave = leaveOf(register('p1', WED));
    expect(code(register('p2', WED))).toBe('FULL');
    expect(code(call('p1', 'cancelLeave', { leaveId: leave.id }))).toBe('OK');
    expect(code(register('p2', WED))).toBe('OK');
  });

  it('changing a date means cancelling and queueing again with a new timestamp', () => {
    const { clock, call, register } = setup();
    const first = leaveOf(register('a1', WED));
    clock.at('2026-12-08T10:00:00+08:00');
    register('a2', WED);
    clock.at('2026-12-08T11:00:00+08:00');
    call('a1', 'cancelLeave', { leaveId: first.id });
    clock.at('2026-12-08T12:00:00+08:00');
    expect(code(register('a1', WED))).toBe('OK');

    const list = (call('a3', 'dayRegistrations', { date: WED }) as { data: DayEntry[] }).data;
    expect(list.map((e) => [e.name, e.submittedAt])).toEqual([
      ['A2', '2026-12-08T02:00:00Z'],
      ['A1', '2026-12-08T04:00:00Z'],
    ]);
  });
});

describe('six designated days per period', () => {
  it('makes the 7th day pending approval', () => {
    const { register } = setup();
    const days = ['2027-01-11', '2027-01-12', '2027-01-13', '2027-01-14', '2027-01-15', '2027-01-18', '2027-01-19'];
    const statuses = days.map((d) => leaveOf(register('a1', d)).status);
    expect(statuses).toEqual(['active', 'active', 'active', 'active', 'active', 'active', 'pending']);
  });
});

describe('registration calendar and day list', () => {
  it("shows the viewer's role usage, cap, fullness and own leave per day", () => {
    const { call, register } = setup();
    register('a1', WED);
    register('a2', WED);
    register('p1', SAT);
    const view = (call('a1', 'registration') as { data: RegistrationView }).data;
    expect(view.days).toHaveLength(42);
    const wed = view.days.find((d) => d.date === WED)!;
    expect(wed).toMatchObject({ taken: 2, cap: 2, full: true, mine: { type: 'designated', status: 'active' } });
    expect(view.days.find((d) => d.date === SAT)).toMatchObject({ taken: 0, cap: 3, full: false, mine: null });
    expect(view).toMatchObject({ designatedUsed: 1, designatedCap: 6 });
  });

  it('lists who registered a day in time order, hiding the kind of leave from others', () => {
    const { clock, call, register } = setup();
    register('p1', WED);
    clock.at('2026-12-08T09:00:05+08:00');
    register('a1', WED);
    const list = (call('a1', 'dayRegistrations', { date: WED }) as { data: DayEntry[] }).data;
    expect(list).toEqual([
      { name: 'P1', role: 'pharmacist', submittedAt: '2026-12-08T01:00:00Z', status: 'active', type: null, isMe: false },
      { name: 'A1', role: 'assistant', submittedAt: '2026-12-08T01:00:05Z', status: 'active', type: 'designated', isMe: true },
    ]);
  });
});

describe('registering several days at once', () => {
  const batch = (res: ApiResponse) => (res as { data: BatchResult[] }).data;

  it('registers all selected days in date order, the 7th and later pending', () => {
    const { call } = setup();
    const dates = ['2027-01-19', '2027-01-11', '2027-01-12', '2027-01-13', '2027-01-14', '2027-01-15', '2027-01-18'];
    const res = batch(call('a1', 'registerLeaves', { dates: dates.join(',') }));
    expect(res.map((r) => [r.date, r.ok, r.status])).toEqual([
      ['2027-01-11', true, 'active'],
      ['2027-01-12', true, 'active'],
      ['2027-01-13', true, 'active'],
      ['2027-01-14', true, 'active'],
      ['2027-01-15', true, 'active'],
      ['2027-01-18', true, 'active'],
      ['2027-01-19', true, 'pending'],
    ]);
  });

  it('fails only the days that are full; the rest go through', () => {
    const { call, register } = setup();
    register('p1', WED);
    const res = batch(call('p2', 'registerLeaves', { dates: `2027-01-12,${WED},2027-01-14` }));
    expect(res.map((r) => [r.date, r.ok, r.code])).toEqual([
      ['2027-01-12', true, undefined],
      [WED, false, 'FULL'],
      ['2027-01-14', true, undefined],
    ]);
  });

  it('ignores duplicates and rejects an empty selection or a closed window', () => {
    const { call, clock } = setup();
    expect(batch(call('a1', 'registerLeaves', { dates: `${WED},${WED}` }))).toHaveLength(1);
    expect(code(call('a1', 'registerLeaves', { dates: '' }))).toBe('INVALID_INPUT');
    clock.at(CLOSE);
    expect(batch(call('a2', 'registerLeaves', { dates: SAT }))[0]).toMatchObject({ ok: false, code: 'CLOSED' });
  });
});

describe('cancelling several days at once', () => {
  const batch = (res: ApiResponse) => (res as { data: BatchResult[] }).data;

  it('cancels the chosen days and frees each slot', () => {
    const { call, register } = setup();
    const ids = ['2027-01-12', WED, '2027-01-14'].map((d) => leaveOf(register('p1', d)).id);
    const res = batch(call('p1', 'cancelLeaves', { leaveIds: ids.slice(0, 2).join(',') }));
    expect(res.map((r) => [r.date, r.ok, r.status])).toEqual([
      ['2027-01-12', true, 'cancelled'],
      [WED, true, 'cancelled'],
    ]);
    expect(code(register('p2', WED))).toBe('OK');
    expect(code(register('p2', '2027-01-14'))).toBe('FULL'); // not cancelled
  });

  it("fails only days that are not the colleague's own or are already approved", () => {
    const { call, register, repo } = setup();
    const mine = leaveOf(register('a1', WED));
    const theirs = leaveOf(register('a2', SAT));
    const approved = leaveOf(register('a1', SAT));
    repo.updateLeaves([{ ...approved, status: 'approved' }]);
    const res = batch(call('a1', 'cancelLeaves', { leaveIds: [mine.id, theirs.id, approved.id].join(',') }));
    expect(res.filter((r) => r.ok).map((r) => r.date)).toEqual([WED]);
    expect(res.filter((r) => !r.ok).map((r) => r.code).sort()).toEqual(['FORBIDDEN', 'NOT_FOUND']);
  });
});

describe('audit and permissions', () => {
  it('writes every registration and cancellation to the audit log', () => {
    const { call, register, repo } = setup();
    const leave = leaveOf(register('a1', WED));
    call('a1', 'cancelLeave', { leaveId: leave.id });
    expect(repo.listAudit().map((e) => [e.actor, e.action, e.target])).toEqual([
      ['a1@example.com', '登記休假', `a1 ${WED}`],
      ['a1@example.com', '取消休假', `a1 ${WED}`],
    ]);
  });

  it("does not let a colleague cancel someone else's leave", () => {
    const { call, register } = setup();
    const leave = leaveOf(register('a1', WED));
    expect(code(call('a2', 'cancelLeave', { leaveId: leave.id }))).toBe('NOT_FOUND');
  });

  it('does not let the manager register leave as themself', () => {
    const { register } = setup();
    expect(code(register('boss', WED))).toBe('FORBIDDEN');
  });
});
