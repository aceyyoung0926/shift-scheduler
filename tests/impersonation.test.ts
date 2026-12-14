import { describe, expect, it } from 'vitest';
import {
  FakeIdentityVerifier,
  FixedClock,
  InMemoryRepository,
  MemoryTokenService,
} from '../src/adapters/memory/InMemoryRepository';
import { handleRequest, type ApiResponse } from '../src/app/api';
import { MANAGER_EMAIL_RULE, OWNER_EMAIL_RULE, type LoginResult, type Viewer } from '../src/app/auth';
import { NO_IMPERSONATION_RULE, type ActAsTarget } from '../src/app/impersonation';
import type { Deps } from '../src/app/ports';
import type { ShiftCode, SpecialDay, Staff } from '../src/domain/types';

const NY1 = '2027-02-06';
const person = (id: string, role: Staff['role'], extra: Partial<Staff> = {}): Staff => ({
  id,
  name: id.toUpperCase(),
  shortName: id[0],
  role,
  allowedShifts: ['early', 'late'] as ShiftCode[],
  email: `${id}@example.com`,
  startDate: null,
  endDate: null,
  ...extra,
});
const SPECIAL: SpecialDay[] = [{ date: NY1, kind: 'overtime', note: '初一', overtimeQuota: 3 }];

function setup(rules: Record<string, string> = {}, staff: Staff[] = []) {
  const clock = new FixedClock('2026-12-08');
  clock.at('2026-12-08T09:00:00+08:00');
  const repo = new InMemoryRepository({
    staff: [person('s01', 'pharmacist'), person('s02', 'assistant'), person('s03', 'assistant'), ...staff],
    periods: [{ id: '2026-11-30', startDate: '2026-11-30', endDate: '2027-01-10', status: 'published' }],
    roster: [],
    rules: { [MANAGER_EMAIL_RULE]: 'boss@example.com', [OWNER_EMAIL_RULE]: 'owner@example.com', '店長本人（Staff id）': 's01', ...rules },
    specialDays: SPECIAL,
  });
  const deps: Deps = { repo, clock, identity: new FakeIdentityVerifier(), tokens: new MemoryTokenService() };
  const tokens = new Map<string, string>();
  const emailOf = (who: string) => (who === 'boss' ? 'boss@example.com' : who === 'owner' ? 'owner@example.com' : `${who}@example.com`);
  const as = (who: string) => {
    if (!tokens.has(who)) tokens.set(who, (handleRequest(deps, { action: 'login', idToken: emailOf(who) }) as { data: LoginResult }).data.token);
    return tokens.get(who)!;
  };
  const call = (who: string, action: string, params: Record<string, string> = {}) => handleRequest(deps, { action, token: as(who), ...params });
  return { repo, deps, call };
}

const code = (res: ApiResponse) => (res.ok ? 'OK' : res.error.code);
const data = <T>(res: ApiResponse) => (res as { data: T }).data;

describe('模擬使用者: who may start', () => {
  it('lists targets (店長 first, then Staff ids) for the 主管 only', () => {
    const { call } = setup();
    const targets = data<ActAsTarget[]>(call('owner', 'actAsTargets'));
    expect(targets.map((t) => t.id)).toEqual(['manager', 's01', 's02', 's03']);
    expect(code(call('boss', 'actAsTargets'))).toBe('FORBIDDEN');
    expect(code(call('s02', 'actAsTargets'))).toBe('FORBIDDEN');
    expect(code(call('s02', 'startActingAs', { target: 's03' }))).toBe('FORBIDDEN');
    expect(code(call('boss', 'startActingAs', { target: 's03' }))).toBe('FORBIDDEN');
  });

  it('refuses a forged actAs from the 店長 and from colleagues on every action', () => {
    const { call, repo } = setup();
    for (const who of ['boss', 's02']) {
      for (const action of ['me', 'weekRoster', 'registration', 'adminListStaff', 'adminDraft', 'adminAutoSchedule']) {
        expect(code(call(who, action, { actAs: 's03' }))).toBe('FORBIDDEN');
      }
      expect(code(call(who, 'signupOvertime', { actAs: 's03', date: NY1, shift: 'early' }))).toBe('FORBIDDEN');
    }
    expect(repo.listOvertime('2027-01-01', '2027-03-01')).toEqual([]);
  });

  it('is refused without a valid session', () => {
    const { deps } = setup();
    expect(code(handleRequest(deps, { action: 'me', actAs: 's02' }))).toBe('UNAUTHENTICATED');
    expect(code(handleRequest(deps, { action: 'startActingAs', target: 's02', token: 'forged' }))).toBe('UNAUTHENTICATED');
  });
});

describe('模擬使用者: targets', () => {
  it('cannot target the 主管, unknown, ended, denied or account-email staff; cannot nest', () => {
    const { call } = setup(
      { [NO_IMPERSONATION_RULE]: 's03' },
      [person('s04', 'assistant', { endDate: '2026-12-01' }), person('s05', 'assistant', { email: 'Boss@example.com' })],
    );
    expect(code(call('owner', 'me', { actAs: 'owner' }))).toBe('NOT_FOUND');
    expect(code(call('owner', 'me', { actAs: 'nobody' }))).toBe('NOT_FOUND');
    expect(code(call('owner', 'me', { actAs: 's04' }))).toBe('NOT_FOUND');
    expect(code(call('owner', 'me', { actAs: 's03' }))).toBe('FORBIDDEN');
    expect(code(call('owner', 'me', { actAs: 's05' }))).toBe('FORBIDDEN');
    expect(code(call('owner', 'startActingAs', { target: 's03' }))).toBe('FORBIDDEN');
    const ids = data<ActAsTarget[]>(call('owner', 'actAsTargets')).map((t) => t.id);
    expect(ids).toEqual(['manager', 's01', 's02']);
    // nesting: starting / listing while already acting
    expect(code(call('owner', 'startActingAs', { actAs: 's02', target: 's01' }))).toBe('FORBIDDEN');
    expect(code(call('owner', 'actAsTargets', { actAs: 's02' }))).toBe('FORBIDDEN');
  });
});

describe('模擬使用者: permissions are exactly the target’s', () => {
  it('me shows the target with actingAs, never the 主管 rights', () => {
    const { call } = setup();
    const v = data<Viewer>(call('owner', 'me', { actAs: 's02' }));
    expect(v).toMatchObject({ staffId: 's02', name: 'S02', isAdmin: false, isOwner: false, actingAs: { realName: '主管' } });
    const m = data<Viewer>(call('owner', 'me', { actAs: 'manager' }));
    expect(m).toMatchObject({ staffId: 's01', isAdmin: true, isOwner: false, actingAs: { realName: '主管' } });
    // not acting: unchanged
    expect(data<Viewer>(call('owner', 'me')).actingAs).toBeUndefined();
  });

  it('as a colleague: no management actions, no 主管 pages', () => {
    const { call } = setup();
    for (const action of ['adminListStaff', 'adminDraft', 'adminAutoSchedule', 'adminPublishRoster', 'adminApproveLeaves', 'ownerAway', 'adminPreLeave']) {
      expect(code(call('owner', action, { actAs: 's02' }))).toBe('FORBIDDEN');
    }
    // without actAs the 主管 still can
    expect(code(call('owner', 'adminListStaff'))).toBe('OK');
  });

  it('as the 店長: manages, but cannot auto-schedule, publish or open 主管 pages', () => {
    const { call } = setup();
    expect(code(call('owner', 'adminListStaff', { actAs: 'manager' }))).toBe('OK');
    expect(code(call('owner', 'adminAutoSchedule', { actAs: 'manager' }))).toBe('FORBIDDEN');
    expect(code(call('owner', 'adminPublishRoster', { actAs: 'manager' }))).toBe('FORBIDDEN');
    expect(code(call('owner', 'ownerAway', { actAs: 'manager' }))).toBe('FORBIDDEN');
  });

  it('phone binding / punch-clock steps are refused while acting, allowed otherwise', () => {
    const { call } = setup();
    for (const action of ['phoneBindings', 'issueBindingCode', 'decidePhoneBinding', 'bindingApprovals', 'decideBindingApproval']) {
      for (const actAs of ['manager', 's02']) expect(code(call('owner', action, { actAs, staffId: 's02' }))).toBe('FORBIDDEN');
    }
    expect(code(call('owner', 'phoneBindings'))).toBe('OK');
  });
});

describe('模擬使用者: writes are done as the target and audited with both', () => {
  it('overtime sign-up belongs to the target; AuditLog names real actor and target', () => {
    const { call, repo } = setup();
    const res = call('owner', 'signupOvertime', { actAs: 's02', date: NY1, shift: 'early' });
    expect(code(res)).toBe('OK');
    const rows = repo.listOvertime('2027-01-01', '2027-03-01');
    expect(rows).toHaveLength(1);
    expect(rows[0]!.staffId).toBe('s02');
    const audit = repo.listAudit().at(-1)!;
    expect(audit.actor).toBe('owner@example.com 模擬 s02@example.com');
    // cancel as the target: the same person's sign-up
    const id = rows[0]!.id;
    expect(code(call('owner', 'cancelOvertime', { actAs: 's02', signupId: id }))).toBe('OK');
    // a different target cannot cancel it
    const again = data<{ id: string }>(call('owner', 'signupOvertime', { actAs: 's02', date: NY1, shift: 'early' }));
    expect(code(call('owner', 'cancelOvertime', { actAs: 's03', signupId: again.id }))).not.toBe('OK');
  });

  it('manager-level writes are audited with both people too', () => {
    const { call, repo } = setup();
    const res = call('owner', 'adminSetPreLeave', { actAs: 'manager', staffId: 's02', date: '2027-01-20', mark: 'designated' });
    expect(code(res)).toBe('OK');
    const last = repo.listAudit().filter((a) => a.actor.includes('模擬'));
    expect(last.length).toBeGreaterThan(0);
    expect(last.every((a) => a.actor === 'owner@example.com 模擬 boss@example.com')).toBe(true);
  });

  it('start / end are audited by the real 主管 and the target', () => {
    const { call, repo } = setup();
    call('owner', 'startActingAs', { target: 's02' });
    call('owner', 'endActingAs', { target: 's02' });
    const log = repo.listAudit();
    expect(log.map((a) => a.action)).toEqual(['模擬使用者開始', '模擬使用者結束']);
    expect(log[0]!.actor).toBe('owner@example.com 模擬 s02@example.com');
  });

  it('own writes without actAs keep the plain actor', () => {
    const { call, repo } = setup();
    call('s02', 'signupOvertime', { date: NY1, shift: 'early' });
    expect(repo.listAudit().at(-1)!.actor).toBe('s02@example.com');
  });
});
