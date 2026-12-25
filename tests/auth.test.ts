import { describe, expect, it } from 'vitest';
import {
  FakeIdentityVerifier,
  FixedClock,
  InMemoryRepository,
  MemoryTokenService,
} from '../src/adapters/memory/InMemoryRepository';
import { handleRequest, type ApiRequest, type ApiResponse } from '../src/app/api';
import { MANAGER_EMAIL_RULE, OWNER_EMAIL_RULE, type LoginResult, type Viewer } from '../src/app/auth';
import type { Deps } from '../src/app/ports';
import { NO_NAMES } from '../src/app/titleNames';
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

function setup(rules: Record<string, string> = { [MANAGER_EMAIL_RULE]: 'boss@example.com' }) {
  const clock = new FixedClock('2027-01-13');
  const repo = new InMemoryRepository({
    staff: [person('ann', 'ann@example.com'), person('leo', 'Leo@Example.com', '2027-01-20')],
    periods: [],
    roster: [],
    rules,
  });
  const deps: Deps = {
    repo,
    clock,
    identity: new FakeIdentityVerifier(),
    tokens: new MemoryTokenService(),
  };
  const call = (req: ApiRequest) => handleRequest(deps, req);
  const login = (idToken: string) => call({ action: 'login', idToken });
  const sessionOf = (res: ApiResponse) => (res.ok ? (res.data as LoginResult).token : undefined);
  return { clock, call, login, sessionOf, repo };
}

const errorCode = (res: ApiResponse) => (res.ok ? 'OK' : res.error.code);

describe('login', () => {
  it('lets a whitelisted colleague in for 30 days', () => {
    const { login, clock } = setup();

    const res = login('ann@example.com');

    expect(res.ok).toBe(true);
    const data = (res as { data: LoginResult }).data;
    expect(data.viewer).toEqual({ email: 'ann@example.com', staffId: 'ann', name: 'ANN', isAdmin: false, isOwner: false, titles: NO_NAMES });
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

describe('店長 and 主管 accounts', () => {
  const both = { [MANAGER_EMAIL_RULE]: 'store@example.com', [OWNER_EMAIL_RULE]: 'Owner@Example.com' };
  const viewerOf = (res: ApiResponse) => (res.ok ? (res.data as LoginResult).viewer : null);

  it('reads the old 「主管 email」 row as the 店長 while there is no 「店長 email」 row', () => {
    const { login, call, sessionOf } = setup({ [OWNER_EMAIL_RULE]: 'boss@example.com' });
    const res = login('boss@example.com');
    expect(viewerOf(res)).toEqual({ email: 'boss@example.com', staffId: null, name: '店長', isAdmin: true, isOwner: false, titles: NO_NAMES });
    const token = sessionOf(res);
    // Past the rights check (this repo has no period, so the service itself answers).
    expect(errorCode(call({ action: 'adminCancelLeaves', token, leaveIds: 'x' }))).not.toBe('FORBIDDEN');
  });

  it('once 「店長 email」 exists, 「主管 email」 is the 主管 and the 店長 keeps full rights', () => {
    const { login } = setup(both);
    expect(viewerOf(login('store@example.com'))).toEqual({
      email: 'store@example.com', staffId: null, name: '店長', isAdmin: true, isOwner: false, titles: NO_NAMES,
    });
    expect(viewerOf(login('owner@example.com'))).toEqual({
      email: 'owner@example.com', staffId: null, name: '主管', isAdmin: true, isOwner: true, titles: NO_NAMES,
    });
  });

  it('carries the names the pages show for 店長 / 主管 (Rules 店長本人 → Staff name, Rules 主管姓名)', () => {
    const { login } = setup({ ...both, '店長本人（Staff id）': 'ann', '主管姓名': '王主任' });
    expect(viewerOf(login('owner@example.com'))?.titles).toEqual({ manager: 'ANN', owner: '王主任' });
  });

  it('the 店長 account is also the 店長本人 Staff row, so the 店長 files their own leave and forms', () => {
    const { login, call, sessionOf } = setup({ ...both, '店長本人（Staff id）': 'ann' });
    const res = login('store@example.com');
    expect(viewerOf(res)).toMatchObject({ staffId: 'ann', name: '店長', isAdmin: true, isOwner: false });
    // Own pages are open now (before: 只有同事可以…).
    const token = sessionOf(res);
    for (const action of ['myLeaveForms', 'myAttendance']) {
      expect([action, errorCode(call({ action, token }))]).toEqual([action, 'OK']);
    }
    // The 主管 never gets a Staff row.
    expect(viewerOf(login('owner@example.com'))).toMatchObject({ staffId: null });
  });

  it('the 店長 account has no Staff row when Rules 店長本人 is blank, unknown or has left', () => {
    expect(viewerOf(setup(both).login('store@example.com'))).toMatchObject({ staffId: null });
    expect(viewerOf(setup({ ...both, '店長本人（Staff id）': 'nobody' }).login('store@example.com'))).toMatchObject({ staffId: null });
    const { login, clock } = setup({ ...both, '店長本人（Staff id）': 'leo' });
    clock.advanceDays(8);
    expect(viewerOf(login('store@example.com'))).toMatchObject({ staffId: null });
  });

  it('Rules 店長姓名 overrides the Staff name (a short name instead of the full one)', () => {
    const { login } = setup({ ...both, '店長本人（Staff id）': 'ann', '店長姓名': '安安' });
    expect(viewerOf(login('owner@example.com'))?.titles).toEqual({ manager: '安安', owner: '' });
  });

  it('a blank 「主管 email」 lets nobody in as 主管', () => {
    const { login } = setup({ [MANAGER_EMAIL_RULE]: 'store@example.com', [OWNER_EMAIL_RULE]: '' });
    expect(errorCode(login(''))).toBe('INVALID_ID_TOKEN');
    expect(errorCode(login('owner@example.com'))).toBe('NOT_ON_LIST');
  });

  it('lets the 主管 open the 店長 pages', () => {
    const { login, call, sessionOf } = setup(both);
    const token = sessionOf(login('owner@example.com'));
    expect(errorCode(call({ action: 'adminListStaff', token }))).toBe('OK');
    // Past the rights check (this repo has no period, so the service itself answers).
    for (const action of ['adminLeaveOverview', 'adminDraft', 'periodGrid', 'yearStats']) {
      expect([action, errorCode(call({ action, token }))]).not.toEqual([action, 'FORBIDDEN']);
    }
  });

  it('refuses the 店長 auto-schedule, publish and 匯入班表, and writes nothing', () => {
    const { login, call, sessionOf, repo } = setup(both);
    const token = sessionOf(login('store@example.com'));
    const before = JSON.stringify(repo);
    for (const action of ['adminAutoSchedule', 'adminPublishRoster', 'adminImportPeriod']) {
      for (const dryRun of ['true', 'false']) expect([action, errorCode(call({ action, token, payload: '{}', dryRun }))]).toEqual([action, 'FORBIDDEN']);
    }
    expect(JSON.stringify(repo)).toBe(before);
  });

  it('lets the 主管 past the gate of every 店長 change (the service answers, not the rights check)', () => {
    const { login, call, sessionOf } = setup(both);
    const token = sessionOf(login('owner@example.com'));
    for (const action of [
      'adminApproveLeaves', 'adminRejectLeaves', 'adminRegisterLeaves', 'adminCancelLeaves',
      'adminEditRoster', 'adminPublishRoster', 'adminAutoSchedule', 'adminImportPeriod',
    ]) {
      const res = call({ action, token, leaveIds: 'x', staffId: 'ann', dates: '2027-01-14', date: '2027-01-14', shift: 'early', payload: '{}', dryRun: 'false' });
      expect([action, errorCode(res)]).not.toEqual([action, 'FORBIDDEN']);
    }
  });

  it('refuses colleague-only writes from the 主管 and writes nothing', () => {
    const { login, call, sessionOf, repo } = setup(both);
    const token = sessionOf(login('owner@example.com'));
    const writes = [
      'registerLeave', 'registerLeaves', 'cancelLeave', 'cancelLeaves', 'signupOvertime', 'cancelOvertime',
    ];
    const before = JSON.stringify(repo);
    for (const action of writes) {
      const res = call({ action, token, leaveIds: 'x', staffId: 'ann', dates: '2027-01-14', date: '2027-01-14', shift: 'early', payload: '{}', dryRun: 'false' });
      expect([action, errorCode(res)]).toEqual([action, 'FORBIDDEN']);
    }
    expect(JSON.stringify(repo)).toBe(before);
  });
});
