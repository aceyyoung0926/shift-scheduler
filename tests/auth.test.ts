import { describe, expect, it } from 'vitest';
import {
  FakeIdentityVerifier,
  FixedClock,
  InMemoryRepository,
  MemoryTokenService,
} from '../src/adapters/memory/InMemoryRepository';
import { handleRequest, type ApiRequest, type ApiResponse } from '../src/app/api';
import { ADMIN_EMAIL_RULE, type LoginResult, type Viewer } from '../src/app/auth';
import type { Deps } from '../src/app/ports';
import type { Staff } from '../src/domain/types';

const person = (id: string, email: string, endDate: string | null = null): Staff => ({
  id,
  name: id.toUpperCase(),
  shortName: id[0],
  role: 'assistant',
  allowedShifts: ['early', 'late'],
  email,
  startDate: null,
  endDate,
});

function setup() {
  const clock = new FixedClock('2027-01-13');
  const deps: Deps = {
    repo: new InMemoryRepository({
      staff: [person('ann', 'ann@example.com'), person('leo', 'Leo@Example.com', '2027-01-20')],
      periods: [],
      roster: [],
      rules: { [ADMIN_EMAIL_RULE]: 'boss@example.com' },
    }),
    clock,
    identity: new FakeIdentityVerifier(),
    tokens: new MemoryTokenService(),
  };
  const call = (req: ApiRequest) => handleRequest(deps, req);
  const login = (idToken: string) => call({ action: 'login', idToken });
  const sessionOf = (res: ApiResponse) => (res.ok ? (res.data as LoginResult).token : undefined);
  return { clock, call, login, sessionOf };
}

const errorCode = (res: ApiResponse) => (res.ok ? 'OK' : res.error.code);

describe('login', () => {
  it('lets a whitelisted colleague in for 30 days', () => {
    const { login, clock } = setup();

    const res = login('ann@example.com');

    expect(res.ok).toBe(true);
    const data = (res as { data: LoginResult }).data;
    expect(data.viewer).toEqual({ email: 'ann@example.com', staffId: 'ann', name: 'ANN', isAdmin: false });
    expect(data.expiresAt - clock.now()).toBe(30 * 24 * 60 * 60 * 1000);
  });

  it('matches emails case-insensitively', () => {
    const { login } = setup();
    expect(errorCode(login('LEO@example.COM'))).toBe('OK');
  });

  it('rejects someone who is not on the staff list', () => {
    const { login } = setup();
    expect(errorCode(login('stranger@example.com'))).toBe('NOT_ON_LIST');
  });

  it('rejects a colleague after their end date, but not on it', () => {
    const { login, clock } = setup();
    clock.advanceDays(7); // 2027-01-20: last working day
    expect(errorCode(login('leo@example.com'))).toBe('OK');
    clock.advanceDays(1);
    expect(errorCode(login('leo@example.com'))).toBe('NOT_ON_LIST');
  });

  it('rejects an invalid or unverified Google token', () => {
    const { login } = setup();
    expect(errorCode(login('bad'))).toBe('INVALID_ID_TOKEN');
    expect(errorCode(login('unverified:ann@example.com'))).toBe('INVALID_ID_TOKEN');
    expect(errorCode(login(''))).toBe('INVALID_ID_TOKEN');
  });

  it('gives the manager email admin rights', () => {
    const { login } = setup();
    const res = login('boss@example.com');
    expect(res.ok && (res.data as LoginResult).viewer).toMatchObject({ isAdmin: true, staffId: null });
  });
});

describe('sessions', () => {
  it('identifies the caller on later requests', () => {
    const { login, call, sessionOf } = setup();
    const token = sessionOf(login('ann@example.com'));

    const res = call({ action: 'me', token });

    expect(res.ok && (res.data as Viewer).staffId).toBe('ann');
  });

  it('requires a session for every action except login', () => {
    const { call } = setup();
    expect(errorCode(call({ action: 'weekRoster' }))).toBe('UNAUTHENTICATED');
    expect(errorCode(call({ action: 'weekRoster', token: 'forged' }))).toBe('UNAUTHENTICATED');
  });

  it('expires after 30 days', () => {
    const { login, call, sessionOf, clock } = setup();
    const token = sessionOf(login('ann@example.com'));

    clock.advanceDays(29.9);
    expect(errorCode(call({ action: 'me', token }))).toBe('OK');
    clock.advanceDays(0.2);
    expect(errorCode(call({ action: 'me', token }))).toBe('UNAUTHENTICATED');
  });

  it('stops working once the colleague has left, even with a valid session', () => {
    const { login, call, sessionOf, clock } = setup();
    const token = sessionOf(login('leo@example.com'));

    clock.advanceDays(8); // past 2027-01-20
    expect(errorCode(call({ action: 'me', token }))).toBe('NOT_ON_LIST');
  });

  it('uses the signed-in colleague as "me" and ignores a spoofed me parameter', () => {
    const { login, call, sessionOf } = setup();
    const token = sessionOf(login('ann@example.com'));

    const res = call({ action: 'weekRoster', token, me: 'leo' });

    expect(res.ok && (res.data as { me: { staffId: string } }).me.staffId).toBe('ann');
  });
});

describe('manager-only actions', () => {
  it('are refused to colleagues', () => {
    const { login, call, sessionOf } = setup();
    const token = sessionOf(login('ann@example.com'));
    expect(errorCode(call({ action: 'adminListStaff', token }))).toBe('FORBIDDEN');
  });

  it('are allowed to the manager', () => {
    const { login, call, sessionOf } = setup();
    const token = sessionOf(login('boss@example.com'));
    const res = call({ action: 'adminListStaff', token });
    expect(res.ok && (res.data as Staff[]).map((s) => s.id)).toEqual(['ann', 'leo']);
  });

  it('still require a session', () => {
    const { call } = setup();
    expect(errorCode(call({ action: 'adminListStaff' }))).toBe('UNAUTHENTICATED');
  });
});
