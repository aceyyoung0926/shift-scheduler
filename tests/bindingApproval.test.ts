import { describe, expect, it } from 'vitest';
import { FakeIdentityVerifier, FixedClock, InMemoryRepository, MemoryTokenService } from '../src/adapters/memory/InMemoryRepository';
import { handleRequest, type ApiResponse } from '../src/app/api';
import { MANAGER_EMAIL_RULE, OWNER_EMAIL_RULE, type LoginResult } from '../src/app/auth';
import type { BindingApprovalView } from '../src/app/bindingApproval';
import type { Banner } from '../src/app/banners';
import type { Deps } from '../src/app/ports';
import type { BoundDevicesView } from '../src/app/bindingApproval';
import type { BindingDecision, BindingRequest, BoundDevice, DeviceRevocation, Staff } from '../src/domain/types';

const TODAY = '2027-01-12';
const AT = '2027-01-12T01:00:00.000Z';

const person = (id: string): Staff => ({
  id,
  name: id.toUpperCase(),
  shortName: id[0],
  role: 'assistant',
  allowedShifts: ['early', 'late'],
  email: `${id}@example.com`,
  startDate: null,
  endDate: null,
});

const req = (id: string, staffId: string, extra: Partial<BindingRequest> = {}): BindingRequest => ({
  id,
  staffId,
  staffName: staffId.toUpperCase(),
  requestedAt: AT,
  kind: 'first',
  device: 'Android · Chrome',
  checkCode: '4821',
  status: 'pending',
  decidedBy: null,
  decidedAt: null,
  ...extra,
});

function setup(rules: Record<string, string> = {}, requests: BindingRequest[] = [], decisions: BindingDecision[] = [], extra: { boundDevices?: BoundDevice[]; deviceRevocations?: DeviceRevocation[] } = {}) {
  const clock = new FixedClock(TODAY);
  clock.at(`${TODAY}T09:00:00+08:00`);
  const repo = new InMemoryRepository({
    // a3 is the 店長 in person (Rules 店長本人); the 主管 is not a Staff row.
    staff: [person('a1'), person('a2'), person('a3')],
    periods: [{ id: '2026-11-30', startDate: '2026-11-30', endDate: '2027-01-10', status: 'published' }],
    roster: [],
    rules: {
      [MANAGER_EMAIL_RULE]: 'boss@example.com',
      [OWNER_EMAIL_RULE]: 'owner@example.com',
      '店長本人（Staff id）': 'a3',
      '手機核准人（Staff id，逗號分隔）': 'a3, T01',
      '主管打卡 id': 'T01',
      ...rules,
    },
    bindingRequests: requests,
    bindingDecisions: decisions,
    ...extra,
  });
  const deps: Deps = { repo, clock, identity: new FakeIdentityVerifier(), tokens: new MemoryTokenService() };
  const tokens = new Map<string, string>();
  const call = (who: string, action: string, params: Record<string, string> = {}) => {
    if (!tokens.has(who)) {
      tokens.set(who, (handleRequest(deps, { action: 'login', idToken: `${who}@example.com` }) as { data: LoginResult }).data.token);
    }
    return handleRequest(deps, { action, token: tokens.get(who)!, ...params });
  };
  return { repo, clock, call };
}

function data<T>(res: ApiResponse): T {
  if (!res.ok) throw new Error(`${res.error.code}: ${res.error.message}`);
  return res.data as T;
}
function error(res: ApiResponse): string {
  if (res.ok) throw new Error('expected an error');
  return res.error.message;
}

const decide = (call: ReturnType<typeof setup>['call'], who: string, id: string, decision: string, requestedAt = AT) =>
  call(who, 'decideBindingApproval', { id, requestedAt, decision });

describe('bindingApprovals view', () => {
  it('lists pending requests with name, time, kind, device and 核對碼 (no photo field)', () => {
    const { call } = setup({}, [req('7', 'a1'), req('8', 'a2', { status: 'replaced' })]);
    const view = data<BindingApprovalView>(call('boss', 'bindingApprovals'));
    expect(view.pending).toHaveLength(1);
    expect(view.pending[0]).toMatchObject({ id: '7', name: 'A1', requestedAt: AT, kind: 'first', device: 'Android · Chrome', checkCode: '4821', canDecide: true, sent: false });
    expect(Object.keys(view.pending[0]).some((k) => /photo|pin/i.test(k))).toBe(false);
    expect(view.decided).toEqual([]);
  });

  it('lists decided requests (most recent first) but not replaced ones', () => {
    const { call } = setup({}, [
      req('1', 'a1', { status: 'approved', decidedBy: 'a3', decidedAt: '2027-01-11T01:00:00.000Z' }),
      req('2', 'a2', { status: 'rejected', decidedBy: 'T01', decidedAt: '2027-01-12T00:00:00.000Z' }),
      req('3', 'a1', { status: 'replaced' }),
    ]);
    const view = data<BindingApprovalView>(call('boss', 'bindingApprovals'));
    expect(view.decided.map((r) => [r.id, r.status])).toEqual([['2', 'rejected'], ['1', 'approved']]);
  });

  it('shows a request I already decided as sent, not as waiting for me', () => {
    const decision: BindingDecision = { id: '7', requestedAt: AT, decision: 'approved', decidedBy: 'a3', decidedAt: AT };
    const { call } = setup({}, [req('7', 'a1')], [decision]);
    const view = data<BindingApprovalView>(call('boss', 'bindingApprovals'));
    expect(view.pending[0]).toMatchObject({ id: '7', sent: true, canDecide: false });
  });

  it('a decision for an older request with the same id does not hide a new one', () => {
    const decision: BindingDecision = { id: '7', requestedAt: '2026-12-01T00:00:00.000Z', decision: 'approved', decidedBy: 'a3', decidedAt: AT };
    const { call } = setup({}, [req('7', 'a1')], [decision]);
    expect(data<BindingApprovalView>(call('boss', 'bindingApprovals')).pending[0]).toMatchObject({ sent: false, canDecide: true });
  });
});

describe('who may open and decide', () => {
  it('colleagues and unlisted managers are refused', () => {
    const { call } = setup({ '手機核准人（Staff id，逗號分隔）': 'T01' }, [req('7', 'a1')]);
    expect(error(call('a1', 'bindingApprovals'))).toBeTruthy();
    // The 店長 (a3) is not on the list here.
    expect(error(call('boss', 'bindingApprovals'))).toMatch('核准人');
    expect(error(decide(call, 'boss', '7', 'approve'))).toMatch('核准人');
  });

  it('nobody may decide while Rules lists no approver', () => {
    const { call, repo } = setup({ '手機核准人（Staff id，逗號分隔）': '' }, [req('7', 'a1')]);
    expect(error(call('boss', 'bindingApprovals'))).toBeTruthy();
    expect(error(call('owner', 'bindingApprovals'))).toBeTruthy();
    expect(repo.listBindingDecisions()).toEqual([]);
  });

  it('the 主管 needs Rules 主管打卡 id as well as a place on the list', () => {
    const { call } = setup({ '主管打卡 id': '' }, [req('7', 'a1')]);
    expect(error(call('owner', 'bindingApprovals'))).toBeTruthy();
  });

  it('the 店長 decides a first phone as their own Staff id', () => {
    const { call, repo } = setup({}, [req('7', 'a1')]);
    const view = data<BindingApprovalView>(decide(call, 'boss', '7', 'approve'));
    expect(repo.listBindingDecisions()).toEqual([{ id: '7', requestedAt: AT, decision: 'approved', decidedBy: 'a3', decidedAt: '2027-01-12T01:00:00.000Z' }]);
    expect(view.pending[0]).toMatchObject({ sent: true, canDecide: false });
    expect(repo.listAudit().map((a) => a.action)).toContain('手機核准');
  });

  it('the 主管 decides as the 主管打卡 id; a rejection says rejected', () => {
    const { call, repo } = setup({}, [req('7', 'a1')]);
    data(decide(call, 'owner', '7', 'reject'));
    expect(repo.listBindingDecisions()[0]).toMatchObject({ decision: 'rejected', decidedBy: 'T01' });
    expect(repo.listAudit().map((a) => a.action)).toContain('手機退回');
  });

  it('a change of phone is the 主管 only: the 店長 may not decide it', () => {
    const { call, repo } = setup({}, [req('9', 'a1', { kind: 'change' })]);
    const boss = data<BindingApprovalView>(call('boss', 'bindingApprovals'));
    expect(boss.pending[0]).toMatchObject({ kind: 'change', canDecide: false });
    expect(error(decide(call, 'boss', '9', 'approve'))).toMatch('換手機');
    expect(repo.listBindingDecisions()).toEqual([]);
    expect(data<BindingApprovalView>(call('owner', 'bindingApprovals')).pending[0].canDecide).toBe(true);
    data(decide(call, 'owner', '9', 'approve'));
    expect(repo.listBindingDecisions()).toHaveLength(1);
  });

  it('nobody decides their own first phone', () => {
    const { call, repo } = setup({}, [req('4', 'a3')]);
    expect(data<BindingApprovalView>(call('boss', 'bindingApprovals')).pending[0].canDecide).toBe(false);
    expect(error(decide(call, 'boss', '4', 'approve'))).toMatch('自己');
    expect(repo.listBindingDecisions()).toEqual([]);
    // The 主管 can decide the 店長's phone.
    data(decide(call, 'owner', '4', 'approve'));
    expect(repo.listBindingDecisions()[0].decidedBy).toBe('T01');
  });
});

describe('deciding (append only, idempotent)', () => {
  it('copies requestedAt exactly and refuses a stale one', () => {
    const { call, repo } = setup({}, [req('7', 'a1')]);
    expect(error(decide(call, 'boss', '7', 'approve', '2027-01-12T01:00:00Z'))).toMatch('找不到');
    expect(error(decide(call, 'boss', '99', 'approve'))).toMatch('找不到');
    expect(error(decide(call, 'boss', '7', 'maybe'))).toMatch('核准或');
    expect(repo.listBindingDecisions()).toEqual([]);
  });

  it('a second decision for the same request is refused; the first one stays', () => {
    const { call, repo } = setup({}, [req('7', 'a1')]);
    data(decide(call, 'boss', '7', 'approve'));
    expect(error(decide(call, 'owner', '7', 'reject'))).toMatch('已');
    expect(repo.listBindingDecisions()).toHaveLength(1);
    expect(repo.listBindingDecisions()[0].decision).toBe('approved');
  });

  it('refuses a request the host already decided or replaced', () => {
    const { call, repo } = setup({}, [req('1', 'a1', { status: 'approved', decidedBy: 'T01' }), req('2', 'a1', { status: 'replaced' })]);
    expect(error(decide(call, 'boss', '1', 'approve'))).toMatch('已');
    expect(error(decide(call, 'boss', '2', 'approve'))).toMatch('已');
    expect(repo.listBindingDecisions()).toEqual([]);
  });
});

describe('banner', () => {
  const banners = (call: ReturnType<typeof setup>['call'], who: string) => data<Banner[]>(call(who, 'banners'));

  it('reminds an approver of the requests they can decide, linking to the page', () => {
    const { call } = setup({}, [req('7', 'a1'), req('8', 'a2'), req('9', 'a1', { kind: 'change' })]);
    expect(banners(call, 'boss').find((b) => b.kind === 'approval')).toMatchObject({ text: '有 2 筆打卡手機待核准', opens: 'bindingApproval' });
    expect(banners(call, 'owner').find((b) => b.kind === 'approval')?.text).toBe('有 3 筆打卡手機待核准');
  });

  it('is gone when nothing waits, after I decide, and for colleagues or unlisted managers', () => {
    const { call } = setup({}, [req('7', 'a1')]);
    expect(banners(call, 'a1').some((b) => b.kind === 'approval')).toBe(false);
    data(decide(call, 'boss', '7', 'approve'));
    expect(banners(call, 'boss').some((b) => b.kind === 'approval')).toBe(false);
    const none = setup({}, []);
    expect(banners(none.call, 'boss').some((b) => b.kind === 'approval')).toBe(false);
    const unlisted = setup({ '手機核准人（Staff id，逗號分隔）': 'T01' }, [req('7', 'a1')]);
    expect(banners(unlisted.call, 'boss').some((b) => b.kind === 'approval')).toBe(false);
  });
});

describe('已綁定手機 / 移除綁定', () => {
  const dev = (deviceId: string, staffId: string, extra: Partial<BoundDevice> = {}): BoundDevice => ({
    deviceId,
    staffId,
    staffName: staffId.toUpperCase(),
    boundAt: '2027-01-01T00:00:00.000Z',
    approvedBy: 'a3',
    deviceSummary: 'Android 10 Chrome',
    unlimited: false,
    checkCode: '4821',
    ...extra,
  });
  const withDevices = (devices: BoundDevice[], revocations: DeviceRevocation[] = [], rules: Record<string, string> = {}) => {
    return setup(rules, [], [], { boundDevices: devices, deviceRevocations: revocations });
  };
  const revoke = (call: ReturnType<typeof setup>['call'], who: string, deviceId: string, staffId: string, reason = '') =>
    call(who, 'revokeBoundDevice', { deviceId, staffId, reason });

  it('lists devices grouped-ready, sorted by name, without the 核對碼', () => {
    const { call } = withDevices([dev('d2', 'a2'), dev('d1', 'a1', { approvedBy: 'T01' })]);
    const view = data<BoundDevicesView>(call('boss', 'boundDevices'));
    expect(view.devices.map((d) => [d.deviceId, d.name, d.approvedBy, d.canRemove, d.removing])).toEqual([
      ['d1', 'A1', '主管', true, false],
      ['d2', 'A2', 'A3', true, false],
    ]);
    expect(JSON.stringify(view)).not.toContain('4821');
  });

  it('is for approvers only', () => {
    const { call } = withDevices([dev('d1', 'a1')]);
    expect(error(call('a1', 'boundDevices'))).toBeTruthy();
    expect(error(revoke(call, 'a1', 'd1', 'a1'))).toBeTruthy();
    const none = withDevices([dev('d1', 'a1')], [], { '手機核准人（Staff id，逗號分隔）': '' });
    expect(error(none.call('boss', 'boundDevices'))).toBeTruthy();
  });

  it('appends a revocation (id, requestedBy = approver id, empty status) and audits it', () => {
    const { call, repo } = withDevices([dev('d1', 'a1')]);
    const view = data<BoundDevicesView>(revoke(call, 'boss', 'd1', 'a1', ' 換新手機 '));
    expect(repo.listDeviceRevocations()).toEqual([
      { id: expect.stringMatching(/^rev-d1-/), deviceId: 'd1', staffId: 'a1', requestedBy: 'a3', requestedAt: '2027-01-12T01:00:00.000Z', reason: '換新手機', status: '' },
    ]);
    expect(view.devices[0]).toMatchObject({ removing: true, canRemove: false });
    expect(repo.listAudit().map((a) => a.action)).toContain('手機移除綁定');
  });

  it('refuses a device that is not in BoundDevices, belongs to someone else, or was already revoked', () => {
    const { call, repo } = withDevices([dev('d1', 'a1')]);
    expect(error(revoke(call, 'boss', 'nope', 'a1'))).toMatch('找不到');
    expect(error(revoke(call, 'boss', 'd1', 'a2'))).toMatch('找不到');
    expect(error(revoke(call, 'boss', '', ''))).toMatch('選');
    data(revoke(call, 'boss', 'd1', 'a1'));
    expect(error(revoke(call, 'owner', 'd1', 'a1'))).toMatch('已送出');
    expect(repo.listDeviceRevocations()).toHaveLength(1);
  });

  it('a phone of the 主管 can only be removed by the 主管', () => {
    const { call, repo } = withDevices([dev('d9', 'T01')]);
    expect(data<BoundDevicesView>(call('boss', 'boundDevices')).devices[0].canRemove).toBe(false);
    expect(error(revoke(call, 'boss', 'd9', 'T01'))).toMatch('主管');
    expect(repo.listDeviceRevocations()).toEqual([]);
    data(revoke(call, 'owner', 'd9', 'T01'));
    expect(repo.listDeviceRevocations()[0].requestedBy).toBe('T01');
  });

  it('a pending revocation shows as removing; a phone bound again after it is a fresh one', () => {
    const rev: DeviceRevocation = { id: 'r1', deviceId: 'd1', staffId: 'a1', requestedBy: 'a3', requestedAt: '2027-01-05T00:00:00.000Z', reason: '', status: '' };
    const same = withDevices([dev('d1', 'a1')], [rev]);
    expect(data<BoundDevicesView>(same.call('boss', 'boundDevices')).devices[0]).toMatchObject({ removing: true, canRemove: false });
    const rebound = withDevices([dev('d1', 'a1', { boundAt: '2027-01-08T00:00:00.000Z' })], [rev]);
    expect(data<BoundDevicesView>(rebound.call('boss', 'boundDevices')).devices[0]).toMatchObject({ removing: false, canRemove: true });
  });

  it('is refused while the 主管 acts as someone else', () => {
    const { call } = withDevices([dev('d1', 'a1')]);
    expect(error(call('owner', 'boundDevices', { actAs: 'a3' }))).toBeTruthy();
  });
});
