import { describe, expect, it } from 'vitest';
import {
  FakeIdentityVerifier,
  FixedClock,
  InMemoryRepository,
  MemoryTokenService,
} from '../src/adapters/memory/InMemoryRepository';
import { handleRequest, type ApiResponse } from '../src/app/api';
import { MANAGER_EMAIL_RULE, type LoginResult } from '../src/app/auth';
import type { BatchResult } from '../src/app/leave';
import type { LeaveOverview } from '../src/app/leaveAdmin';
import type { Deps } from '../src/app/ports';
import type { LeaveRequest, Staff } from '../src/domain/types';

// Registration for the period 2027-01-11 .. 2027-02-21 is open 2026-12-07 12:00 .. 2026-12-21 12:00.
const CLOSE = '2026-12-21T12:00:00+08:00';
const WED = '2027-01-13';
const SAT = '2027-01-16';
const WEEKDAYS = ['2027-01-11', '2027-01-12', '2027-01-14', '2027-01-15', '2027-01-18', '2027-01-19', '2027-01-20'];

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

function setup() {
  const clock = new FixedClock('2026-12-08');
  clock.at('2026-12-08T09:00:00+08:00');
  const repo = new InMemoryRepository({
    staff: [person('p1', 'pharmacist'), person('p2', 'pharmacist'), person('a1', 'assistant'), person('a2', 'assistant'), person('a3', 'assistant')],
    periods: [{ id: '2026-11-30', startDate: '2026-11-30', endDate: '2027-01-10', status: 'published' }],
    roster: [],
    rules: { [MANAGER_EMAIL_RULE]: 'boss@example.com' },
  });
  const deps: Deps = { repo, clock, identity: new FakeIdentityVerifier(), tokens: new MemoryTokenService() };
  const tokens = new Map<string, string>();
  const call = (who: string, action: string, params: Record<string, string> = {}) => {
    if (!tokens.has(who)) {
      const email = who === 'boss' ? 'boss@example.com' : `${who}@example.com`;
      tokens.set(who, (handleRequest(deps, { action: 'login', idToken: email }) as { data: LoginResult }).data.token);
    }
    return handleRequest(deps, { action, token: tokens.get(who)!, ...params });
  };
  const register = (who: string, dates: string[], type = 'designated') =>
    data<BatchResult[]>(call(who, 'registerLeaves', { dates: dates.join(','), type }));
  const overview = () => data<LeaveOverview>(call('boss', 'adminLeaveOverview'));
  const idOf = (staffId: string, date: string) =>
    repo.listLeaves(date, date).find((l) => l.staffId === staffId && l.status !== 'cancelled')!.id;
  return { clock, repo, call, register, overview, idOf };
}

function data<T>(res: ApiResponse): T {
  if (!res.ok) throw new Error(`${res.error.code}: ${res.error.message}`);
  return res.data as T;
}
const code = (res: ApiResponse) => (res.ok ? 'OK' : res.error.code);
const statusOf = (repo: InMemoryRepository, id: string) =>
  repo.listLeaves('2027-01-11', '2027-02-21').find((l: LeaveRequest) => l.id === id)!.status;

describe('特休 / 年假 for colleagues', () => {
  it('are always pending; 特休 uses the 6-day allowance, 年假 does not', () => {
    const { register } = setup();
    expect(register('a1', WEEKDAYS.slice(0, 5)).every((r) => r.status === 'active')).toBe(true);
    expect(register('a1', [WEEKDAYS[5]], 'special')[0]).toMatchObject({ ok: true, status: 'pending' });
    expect(register('a1', ['2027-01-21'], 'annual')[0]).toMatchObject({ ok: true, status: 'pending' });
    // 5 designated + 1 特休 = 6 used: the next designated day is past the cap, so pending.
    expect(register('a1', [WEEKDAYS[6]])[0]).toMatchObject({ ok: true, status: 'pending' });
  });

  it('count toward the daily cap', () => {
    const { register } = setup();
    register('p1', [WED], 'special');
    expect(register('p2', [WED])[0]).toMatchObject({ ok: false, code: 'FULL' });
  });

  it('can be cancelled by the colleague while pending, but not once approved', () => {
    const { call, register, idOf } = setup();
    register('a1', [WED], 'annual');
    register('a1', [SAT], 'annual');
    call('boss', 'adminApproveLeaves', { leaveIds: idOf('a1', SAT) });
    const res = data<BatchResult[]>(call('a1', 'cancelLeaves', { leaveIds: `${idOf('a1', WED)},${idOf('a1', SAT)}` }));
    expect(res.map((r) => [r.ok, r.code])).toEqual([
      [true, undefined],
      [false, 'FORBIDDEN'],
    ]);
  });

  it('rejects an unknown leave type', () => {
    const { call } = setup();
    expect(code(call('a1', 'registerLeaves', { dates: WED, type: 'sabbatical' }))).toBe('INVALID_INPUT');
  });
});

describe('manager overview', () => {
  it('shows per-day usage by role, full days, pending requests and who has not registered', () => {
    const { register, overview } = setup();
    register('p1', [WED]);
    register('a1', [WED], 'special');
    register('a2', [WED]);
    const o = overview();
    expect(o.window).toMatchObject({ periodId: '2027-01-11', state: 'open' });
    const wed = o.days.find((d) => d.date === WED)!;
    expect(wed).toMatchObject({ pharmacist: { taken: 1, cap: 1 }, assistant: { taken: 2, cap: 2 }, full: true });
    expect(wed.entries.map((e) => [e.name, e.type, e.status])).toEqual([
      ['P1', 'designated', 'active'],
      ['A1', 'special', 'pending'],
      ['A2', 'designated', 'active'],
    ]);
    expect(o.pending.map((e) => e.name)).toEqual(['A1']);
    expect(o.notRegistered.map((p) => p.staffId)).toEqual(['p2', 'a3']);
    expect(o.people.find((p) => p.staffId === 'a1')).toMatchObject({ designated: 1, special: 1, pending: 1 });
  });

  it('stays on the period that just closed, so requests can still be decided', () => {
    const { clock, register, overview } = setup();
    register('a1', [WED], 'annual');
    clock.at(CLOSE);
    const o = overview();
    expect(o.window).toMatchObject({ periodId: '2027-01-11', state: 'closed' });
    expect(o.pending).toHaveLength(1);
  });
});

describe('manager actions', () => {
  it('approves and rejects pending requests; a rejection frees the slot', () => {
    const { call, register, idOf, repo } = setup();
    register('p1', [WED], 'special');
    register('p1', [SAT], 'annual');
    data(call('boss', 'adminApproveLeaves', { leaveIds: idOf('p1', SAT) }));
    data(call('boss', 'adminRejectLeaves', { leaveIds: idOf('p1', WED) }));
    expect(statusOf(repo, idOf('p1', SAT))).toBe('approved');
    expect(register('p2', [WED])[0]).toMatchObject({ ok: true });
  });

  it('only decides pending requests', () => {
    const { call, register, idOf } = setup();
    register('a1', [WED]);
    const res = data<BatchResult[]>(call('boss', 'adminApproveLeaves', { leaveIds: idOf('a1', WED) }));
    expect(res[0]).toMatchObject({ ok: false, code: 'INVALID_INPUT' });
  });

  it('registers on behalf of a colleague past a full day, approved, even after the deadline', () => {
    const { clock, call, register, repo } = setup();
    register('p1', [WED]);
    clock.at(CLOSE);
    const res = data<BatchResult[]>(call('boss', 'adminRegisterLeaves', { staffId: 'p2', dates: WED, type: 'special' }));
    expect(res[0]).toMatchObject({ ok: true, status: 'approved' });
    expect(repo.listLeaves(WED, WED).filter((l) => l.status !== 'cancelled')).toHaveLength(2);
  });

  it('cancels any colleague leave, including approved, after the deadline', () => {
    const { clock, call, register, idOf, repo } = setup();
    register('a1', [WED], 'annual');
    data(call('boss', 'adminApproveLeaves', { leaveIds: idOf('a1', WED) }));
    const id = idOf('a1', WED);
    clock.at(CLOSE);
    expect(data<BatchResult[]>(call('boss', 'adminCancelLeaves', { leaveIds: id }))[0]).toMatchObject({ ok: true });
    expect(statusOf(repo, id)).toBe('cancelled');
  });

  it('records every manager action in the audit log', () => {
    const { call, register, idOf, repo } = setup();
    register('a1', [WED], 'annual');
    call('boss', 'adminApproveLeaves', { leaveIds: idOf('a1', WED) });
    call('boss', 'adminRegisterLeaves', { staffId: 'a2', dates: SAT, type: 'designated' });
    call('boss', 'adminCancelLeaves', { leaveIds: idOf('a2', SAT) });
    expect(repo.listAudit().map((e) => [e.actor, e.action])).toEqual([
      ['a1@example.com', '登記休假'],
      ['boss@example.com', '核准休假'],
      ['boss@example.com', '店長代登記'],
      ['boss@example.com', '店長代取消'],
    ]);
  });

  it('are refused to colleagues', () => {
    const { call } = setup();
    for (const action of ['adminLeaveOverview', 'adminApproveLeaves', 'adminRejectLeaves', 'adminRegisterLeaves', 'adminCancelLeaves']) {
      expect(code(call('a1', action, { leaveIds: 'x', staffId: 'a1', dates: WED })), action).toBe('FORBIDDEN');
    }
  });
});
