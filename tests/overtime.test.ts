import { describe, expect, it } from 'vitest';
import {
  FakeIdentityVerifier,
  FixedClock,
  InMemoryRepository,
  MemoryTokenService,
} from '../src/adapters/memory/InMemoryRepository';
import { handleRequest, type ApiResponse } from '../src/app/api';
import { MANAGER_EMAIL_RULE, type LoginResult } from '../src/app/auth';
import type { RegistrationView } from '../src/app/leave';
import type { OvertimeEntry } from '../src/app/overtime';
import type { Deps } from '../src/app/ports';
import { buildSchedulerInput } from '../src/app/rosterAdmin';
import type { OvertimeSignup, ShiftCode, SpecialDay, Staff } from '../src/domain/types';

// Registration for the period 2027-01-11 .. 2027-02-21 is open
// 2026-12-07 12:00 .. 2026-12-21 12:00 (Taipei). Lunar New Year days in it:
// 2/5 early only, 2/6 and 2/7 overtime.
const CLOSE = '2026-12-21T12:00:00+08:00';
const EVE = '2027-02-05';
const NY1 = '2027-02-06';
const NY2 = '2027-02-07';

const person = (id: string, role: Staff['role'], allowedShifts: ShiftCode[] = ['early', 'late']): Staff => ({
  id,
  name: id.toUpperCase(),
  shortName: id[0],
  role,
  allowedShifts,
  email: `${id}@example.com`,
  startDate: null,
  endDate: null,
});

const SPECIAL: SpecialDay[] = [
  { date: EVE, kind: 'earlyOnly', note: '除夕', overtimeQuota: 3 },
  { date: NY1, kind: 'overtime', note: '初一', overtimeQuota: 3 },
  { date: NY2, kind: 'overtime', note: '初二', overtimeQuota: 1 },
  { date: '2027-02-08', kind: 'overtime', note: '沒有名額', overtimeQuota: 0 },
];

function setup(at = '2026-12-08T09:00:00+08:00', extraRules: Record<string, string> = {}) {
  const clock = new FixedClock('2026-12-08');
  clock.at(at);
  const repo = new InMemoryRepository({
    staff: [
      person('p1', 'pharmacist'),
      person('p2', 'pharmacist'),
      person('a1', 'assistant'),
      person('a2', 'assistant'),
      person('a3', 'assistant'),
      person('ae', 'assistant', ['early']),
    ],
    periods: [{ id: '2026-11-30', startDate: '2026-11-30', endDate: '2027-01-10', status: 'published' }],
    roster: [],
    rules: { [MANAGER_EMAIL_RULE]: 'boss@example.com', ...extraRules },
    specialDays: SPECIAL,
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
  const signup = (who: string, date: string, shift: ShiftCode) => call(who, 'signupOvertime', { date, shift });
  return { deps, clock, repo, call, signup };
}

const code = (res: ApiResponse) => (res.ok ? 'OK' : res.error.code);
const signupOf = (res: ApiResponse) => (res as { data: OvertimeSignup }).data;

describe('overtime sign-up window', () => {
  it('opens and closes with leave registration', () => {
    const before = setup('2026-12-07T11:59:59+08:00');
    expect(code(before.signup('a1', NY1, 'early'))).toBe('CLOSED');

    const { clock, signup, call } = setup('2026-12-07T12:00:00+08:00');
    const res = signup('a1', NY1, 'early');
    expect(code(res)).toBe('OK');
    expect(signupOf(res)).toMatchObject({ periodId: '2027-01-11', staffId: 'a1', date: NY1, shift: 'early', status: 'active' });

    clock.at(CLOSE);
    expect(code(call('a1', 'cancelOvertime', { signupId: signupOf(res).id }))).toBe('CLOSED');
  });

  it('only takes overtime days of the period', () => {
    const { signup } = setup();
    expect(code(signup('a1', EVE, 'early'))).toBe('INVALID_DATE');
    expect(code(signup('a1', '2027-03-01', 'early'))).toBe('INVALID_DATE');
  });
});

describe('role and shift limits', () => {
  it('ignores 可上班別: an early-only person may take the late shift too', () => {
    const { signup } = setup();
    expect(code(signup('ae', NY1, 'late'))).toBe('OK');
    expect(code(signup('ae', NY1, 'early'))).toBe('OK');
  });

  it('refuses a day with no places', () => {
    const { signup } = setup();
    expect(code(signup('p1', '2027-02-08', 'early'))).toBe('FORBIDDEN');
  });

  it('allows either shift or both on a day, once per shift', () => {
    const { signup } = setup();
    expect(code(signup('a1', NY1, 'early'))).toBe('OK');
    expect(code(signup('a1', NY1, 'early'))).toBe('ALREADY');
    expect(code(signup('a1', NY1, 'late'))).toBe('OK');
    expect(code(signup('a1', NY1, 'late'))).toBe('ALREADY');
    expect(code(signup('a1', NY2, 'late'))).toBe('OK');
  });

  it('cancels each of the two sign-ups on its own', () => {
    const { signup, call, repo } = setup();
    const early = signupOf(signup('a1', NY1, 'early'));
    const late = signupOf(signup('a1', NY1, 'late'));
    expect(code(call('a1', 'cancelOvertime', { signupId: early.id }))).toBe('OK');
    const view = (call('a1', 'registration') as { data: RegistrationView }).data;
    const ny1 = view.days.find((d) => d.date === NY1)!.overtime!;
    expect(ny1.early.mine).toBeNull();
    expect(ny1.late.mine).toBe(late.id);
    expect(repo.listOvertime('2027-02-06', '2027-02-06').filter((o) => o.status === 'active').map((o) => o.shift)).toEqual(['late']);
  });

  it('still refuses a full shift and a late shift on 除夕 (not an overtime day)', () => {
    const { signup } = setup();
    expect(code(signup('a1', NY2, 'late'))).toBe('OK'); // quota 1
    expect(code(signup('a2', NY2, 'late'))).toBe('FULL');
    expect(code(signup('a2', NY2, 'early'))).toBe('OK'); // the other shift has its own place
    expect(code(signup('a1', EVE, 'late'))).toBe('INVALID_DATE');
  });

  it('refuses someone on leave that day', () => {
    const { signup, call } = setup();
    expect(code(call('boss', 'adminRegisterLeaves', { staffId: 'a1', dates: NY1, type: 'annual' }))).toBe('OK');
    expect(code(signup('a1', NY1, 'early'))).toBe('INVALID_INPUT');
  });

  it('refuses a colleague registering leave on an overtime day', () => {
    const { call } = setup();
    expect(code(call('a1', 'registerLeave', { date: NY1 }))).toBe('INVALID_DATE');
    expect(code(call('a1', 'registerLeave', { date: EVE }))).toBe('OK');
  });
});

describe('places', () => {
  it('locks a shift once its places are taken, whatever the role', () => {
    const { signup } = setup();
    expect(code(signup('a1', NY1, 'early'))).toBe('OK');
    expect(code(signup('a2', NY1, 'early'))).toBe('OK');
    expect(code(signup('a3', NY1, 'early'))).toBe('OK');
    expect(code(signup('p1', NY1, 'early'))).toBe('FULL');
    // The other shift has its own places; a shift may be all pharmacists.
    expect(code(signup('p1', NY1, 'late'))).toBe('OK');
    expect(code(signup('p2', NY1, 'late'))).toBe('OK');
  });

  it('frees the place at once on cancel; only own sign-ups can be cancelled', () => {
    const { signup, call, repo } = setup();
    const mine = signupOf(signup('a1', NY2, 'early'));
    expect(code(signup('a2', NY2, 'early'))).toBe('FULL');
    expect(code(call('a2', 'cancelOvertime', { signupId: mine.id }))).toBe('NOT_FOUND');
    expect(code(call('a1', 'cancelOvertime', { signupId: mine.id }))).toBe('OK');
    expect(code(signup('a2', NY2, 'early'))).toBe('OK');
    expect(repo.listAudit().map((a) => a.action)).toEqual(['報名加班', '取消加班', '報名加班']);
  });
});

describe('calendar and day list', () => {
  it('marks special days and shows the viewer’s places per shift', () => {
    const { signup, call } = setup();
    signup('a1', NY1, 'early');
    const view = (call('ae', 'registration') as { data: RegistrationView }).data;
    const eve = view.days.find((d) => d.date === EVE)!;
    expect(eve.special).toEqual({ kind: 'earlyOnly', note: '除夕' });
    expect(eve.overtime).toBeNull();
    const ny1 = view.days.find((d) => d.date === NY1)!;
    expect(ny1.special?.kind).toBe('overtime');
    expect(ny1.overtime).toEqual({
      early: { quota: 3, taken: 1, mine: null },
      late: { quota: 3, taken: 0, mine: null },
    });
    expect(view.days.find((d) => d.date === '2027-01-13')!.special).toBeNull();
  });

  it('lists who signed up, first come first', () => {
    const { clock, signup, call } = setup();
    signup('a2', NY1, 'late');
    clock.at('2026-12-08T09:00:05+08:00');
    signup('a1', NY1, 'early');
    const list = (call('a1', 'dayOvertime', { date: NY1 }) as { data: OvertimeEntry[] }).data;
    expect(list.map((e) => `${e.name}/${e.shift}/${e.isMe}`)).toEqual(['A2/late/false', 'A1/early/true']);
  });
});

describe('staff visibility cutoff', () => {
  it('refuses a sign-up on a day before 員工可見請假起日 (staff only)', () => {
    const { signup } = setup('2026-12-08T09:00:00+08:00', { '員工可見請假起日': '2027-02-07' });
    expect(code(signup('a1', NY1, 'early'))).toBe('INVALID_DATE');
    expect(code(signup('a1', NY2, 'early'))).toBe('OK');
  });
});

describe('scheduler input', () => {
  it('carries the special days and the active sign-ups of the period', () => {
    const { deps, signup, call } = setup();
    signup('a1', NY1, 'early');
    const cancelled = signupOf(signup('a2', NY1, 'late'));
    call('a2', 'cancelOvertime', { signupId: cancelled.id });
    const inp = buildSchedulerInput(deps, { id: '2027-01-11', startDate: '2027-01-11', endDate: '2027-02-21', status: 'scheduling' });
    expect(inp.specialDays?.map((d) => d.date)).toEqual([EVE, NY1, NY2, '2027-02-08']);
    expect(inp.overtime).toEqual([{ date: NY1, shift: 'early', staffId: 'a1' }]);
  });
});

describe('晚班人數上限', () => {
  it('refuses a late sign-up that would exceed the ceiling (early is not affected)', () => {
    const { signup } = setup('2026-12-08T09:00:00+08:00', { '晚班人數上限': '2', '週末晚班人數上限': '2' });
    expect(code(signup('a1', NY1, 'late'))).toBe('OK');
    expect(code(signup('a2', NY1, 'late'))).toBe('OK');
    const res = signup('a3', NY1, 'late');
    expect(code(res)).toBe('FULL');
    expect((res as { error: { message: string } }).error.message).toContain('晚班已達人數上限 2 人');
    expect(code(signup('a3', NY1, 'early'))).toBe('OK');
  });

  it('counts people already on the roster that day', () => {
    const { signup, repo } = setup('2026-12-08T09:00:00+08:00', { '晚班人數上限': '2', '週末晚班人數上限': '2' });
    repo.replacePeriodRoster('2027-01-11', [
      { periodId: '2027-01-11', date: NY1, shift: 'late', staffId: 'p1', source: 'manual', modifiedAt: null, originalStaffId: null },
    ]);
    expect(code(signup('a1', NY1, 'late'))).toBe('OK');
    expect(code(signup('a2', NY1, 'late'))).toBe('FULL');
  });

  it('buildSchedulerInput carries the cap', () => {
    const { deps } = setup('2026-12-08T09:00:00+08:00', { '晚班人數上限': '3' });
    const p = { id: '2027-01-11', startDate: '2027-01-11', endDate: '2027-02-21', status: 'registering' as const };
    expect(buildSchedulerInput(deps, p).rules.lateShiftCap).toBe(3);
    const bad = setup('2026-12-08T09:00:00+08:00', { '晚班人數上限': '0' });
    expect(buildSchedulerInput(bad.deps, p).rules.lateShiftCap).toBe(4);
  });
});

describe('每期上班天數 does not limit 加班', () => {
  it('a person whose regular days are already at the target can still sign up (加班 is on top)', () => {
    const { signup, deps } = setup('2026-12-08T09:00:00+08:00');
    // The scheduler input a person with 30 regular days would be scheduled under carries the per-period rule …
    const input = buildSchedulerInput(deps, { id: '2027-01-11', startDate: '2027-01-11', endDate: '2027-02-21', status: 'scheduling' });
    expect(input.rules.periodDays).toBe(30);
    // … and the sign-up is accepted regardless.
    expect(code(signup('a1', NY1, 'early'))).toBe('OK');
    expect(code(signup('a1', NY2, 'early'))).toBe('OK');
  });
});

describe('週末早／晚班人數上限', () => {
  // NY1 / NY2 are a Saturday and a Sunday overtime day.
  it('refuses an early sign-up over the weekend early cap, on Saturday and Sunday', () => {
    const { signup } = setup('2026-12-08T09:00:00+08:00', { '週末早班人數上限': '2' });
    expect(code(signup('a1', NY1, 'early'))).toBe('OK');
    expect(code(signup('a2', NY1, 'early'))).toBe('OK');
    const res = signup('a3', NY1, 'early');
    expect(code(res)).toBe('FULL');
    expect((res as { error: { message: string } }).error.message).toContain('週六早班已達人數上限 2 人');
    expect(code(signup('a3', NY1, 'late'))).toBe('OK');
    expect(code(signup('a1', NY2, 'early'))).toBe('OK');
  });

  it('refuses a late sign-up over the weekend late cap, which replaces the weekday 晚班人數上限', () => {
    const { signup } = setup('2026-12-08T09:00:00+08:00', { '晚班人數上限': '4', '週末晚班人數上限': '2' });
    for (const id of ['p1', 'a1']) expect(code(signup(id, NY1, 'late'))).toBe('OK');
    const res = signup('a3', NY1, 'late');
    expect(code(res)).toBe('FULL');
    expect((res as { error: { message: string } }).error.message).toContain('週六晚班已達人數上限 2 人');
  });

  it('counts people already on the roster that weekend day', () => {
    const { signup, repo } = setup('2026-12-08T09:00:00+08:00', { '週末早班人數上限': '2' });
    repo.replacePeriodRoster('2027-01-11', [
      { periodId: '2027-01-11', date: NY1, shift: 'early', staffId: 'p1', source: 'manual', modifiedAt: null, originalStaffId: null },
    ]);
    expect(code(signup('a1', NY1, 'early'))).toBe('OK');
    expect(code(signup('a2', NY1, 'early'))).toBe('FULL');
  });

  it('buildSchedulerInput carries the weekend caps (bad value → default)', () => {
    const p = { id: '2027-01-11', startDate: '2027-01-11', endDate: '2027-02-21', status: 'registering' as const };
    const { deps } = setup('2026-12-08T09:00:00+08:00', { '週末早班人數上限': '5', '週末晚班人數上限': '2' });
    expect(buildSchedulerInput(deps, p).rules).toMatchObject({ weekendEarlyCap: 5, weekendLateCap: 2 });
    const bad = setup('2026-12-08T09:00:00+08:00', { '週末早班人數上限': '0', '週末晚班人數上限': 'x' });
    expect(buildSchedulerInput(bad.deps, p).rules).toMatchObject({ weekendEarlyCap: 4, weekendLateCap: 3 });
  });
});
