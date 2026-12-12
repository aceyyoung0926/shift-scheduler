import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  CryptoRandom,
  FakeIdentityVerifier,
  FixedClock,
  InMemoryRepository,
  MemoryTokenService,
} from '../src/adapters/memory/InMemoryRepository';
import { handleRequest, type ApiResponse } from '../src/app/api';
import { MANAGER_EMAIL_RULE, OWNER_EMAIL_RULE, type LoginResult } from '../src/app/auth';
import type { Deps, RandomSource } from '../src/app/ports';
import { BINDING_ALPHABET, normalizeBindingCode, type BindingCodeIssued, type PhoneBindingView } from '../src/app/phoneBinding';
import { sha256Hex } from '../src/domain/sha256';
import type { PhoneBinding, Staff } from '../src/domain/types';

const TODAY = '2027-01-12';

const person = (id: string, extra: Partial<Staff> = {}): Staff => ({
  id,
  name: id.toUpperCase(),
  shortName: id[0],
  role: 'assistant',
  allowedShifts: ['early', 'late'],
  email: `${id}@example.com`,
  startDate: null,
  endDate: null,
  ...extra,
});

const request = (deviceId: string, staffId: string, extra: Partial<PhoneBinding> = {}): PhoneBinding => ({
  deviceId,
  staffId,
  status: 'pending',
  requestedAt: '2027-01-12T01:00:00Z',
  description: 'Pixel 8',
  decidedBy: null,
  decidedAt: null,
  ...extra,
});

/** Bytes 0, 1, 2, … so the code is predictable; 255 first to exercise rejection sampling. */
class CountingRandom implements RandomSource {
  private next = 0;
  bytes(n: number): number[] {
    return Array.from({ length: n }, () => (this.next++ === 0 ? 255 : (this.next - 2) % 256));
  }
}

function setup(random: RandomSource = new CountingRandom()) {
  const clock = new FixedClock(TODAY);
  clock.at(`${TODAY}T09:00:00+08:00`);
  const repo = new InMemoryRepository({
    // a3 is the 店長 in person (Rules 店長本人).
    staff: [person('a1'), person('a2'), person('a3'), person('gone', { endDate: '2027-01-01' })],
    periods: [],
    roster: [],
    rules: {
      [MANAGER_EMAIL_RULE]: 'boss@example.com',
      [OWNER_EMAIL_RULE]: 'owner@example.com',
      '店長本人（Staff id）': 'a3',
    },
    phoneBindings: [request('dev-1', 'a1'), request('dev-3', 'a3'), request('dev-old', 'a2', { status: 'approved', decidedBy: 'boss@example.com', decidedAt: '2027-01-01T00:00:00Z' })],
  });
  const deps: Deps = { repo, clock, identity: new FakeIdentityVerifier(), tokens: new MemoryTokenService(), random };
  const tokens = new Map<string, string>();
  const call = (who: string, action: string, params: Record<string, string> = {}) => {
    if (!tokens.has(who)) {
      tokens.set(who, (handleRequest(deps, { action: 'login', idToken: `${who}@example.com` }) as { data: LoginResult }).data.token);
    }
    return handleRequest(deps, { action, token: tokens.get(who)!, ...params });
  };
  const audits = () => repo.listAudit().map((a) => a.action);
  return { clock, repo, call, audits };
}

function data<T>(res: ApiResponse): T {
  if (!res.ok) throw new Error(`${res.error.code}: ${res.error.message}`);
  return res.data as T;
}

function error(res: ApiResponse): string {
  if (res.ok) throw new Error('expected an error');
  return res.error.message;
}

describe('sha256Hex', () => {
  it('matches node:crypto, including multi-block and UTF-8 input', () => {
    for (const text of ['', 'abc', 'ABCD2345', 'x'.repeat(200), '綁定碼']) {
      expect(sha256Hex(text)).toBe(createHash('sha256').update(text, 'utf8').digest('hex'));
    }
  });
});

describe('binding codes', () => {
  it('the 店長 issues an 8-character code for an active colleague; only its hash is stored', () => {
    const { call, repo, audits } = setup();
    const out = data<BindingCodeIssued>(call('boss', 'issueBindingCode', { staffId: 'a1' }));
    expect(out.code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    expect(out.code).not.toMatch(/[01OIL]/);
    // 255 is rejected (bias), then bytes 0..7 → the first eight letters of the alphabet.
    expect(out.code).toBe(`${BINDING_ALPHABET.slice(0, 4)}-${BINDING_ALPHABET.slice(4, 8)}`);
    expect(out.expiresAt).toBe('2027-01-12T02:00:00Z');
    const stored = repo.listBindingCodes();
    expect(stored).toEqual([
      { staffId: 'a1', codeHash: sha256Hex(normalizeBindingCode(out.code)), issuedBy: 'boss@example.com', issuedAt: '2027-01-12T01:00:00Z', expiresAt: '2027-01-12T02:00:00Z' },
    ]);
    expect(JSON.stringify(stored)).not.toContain(out.code.replace('-', ''));
    expect(JSON.stringify(repo.listAudit())).not.toContain(out.code.replace('-', ''));
    expect(audits()).toContain('綁定碼發出');
    // The page lists the live code without the code itself.
    const view = data<PhoneBindingView>(call('boss', 'phoneBindings'));
    expect(view.codes).toEqual([{ staffId: 'a1', name: 'A1', issuedAt: '2027-01-12T01:00:00Z', expiresAt: '2027-01-12T02:00:00Z' }]);
  });

  it('normalizes what the person types: dashes, spaces and case do not matter', () => {
    expect(normalizeBindingCode(' abcd-efgh ')).toBe('ABCDEFGH');
  });

  it('a new code replaces the earlier one of the same person; expired codes are not listed', () => {
    const { call, repo, clock } = setup(new CryptoRandom());
    data(call('boss', 'issueBindingCode', { staffId: 'a1' }));
    data(call('boss', 'issueBindingCode', { staffId: 'a2' }));
    const second = data<BindingCodeIssued>(call('boss', 'issueBindingCode', { staffId: 'a1' }));
    const a1 = repo.listBindingCodes().filter((c) => c.staffId === 'a1');
    expect(a1).toHaveLength(1);
    expect(a1[0].codeHash).toBe(sha256Hex(normalizeBindingCode(second.code)));
    clock.at(`${TODAY}T10:30:00+08:00`);
    expect(data<PhoneBindingView>(call('boss', 'phoneBindings')).codes).toEqual([]);
  });

  it('refuses people who left or do not exist, and colleagues', () => {
    const { call } = setup();
    expect(error(call('boss', 'issueBindingCode', { staffId: 'gone' }))).toMatch('離職');
    expect(error(call('boss', 'issueBindingCode', { staffId: 'nobody' }))).toMatch('找不到');
    expect(error(call('a1', 'issueBindingCode', { staffId: 'a1' }))).toBeTruthy();
    expect(error(call('a1', 'phoneBindings'))).toBeTruthy();
  });

  it("the 主管 may issue only the 店長本人's code", () => {
    const { call } = setup();
    expect(error(call('owner', 'issueBindingCode', { staffId: 'a1' }))).toMatch('店長');
    expect(data<BindingCodeIssued>(call('owner', 'issueBindingCode', { staffId: 'a3' })).code).toBeTruthy();
  });
});

describe('approving phones', () => {
  it('the 店長 sees pending requests and approves or rejects; who and when are written back', () => {
    const { call, repo, audits } = setup();
    const view = data<PhoneBindingView>(call('boss', 'phoneBindings'));
    expect(view.pending.map((p) => [p.deviceId, p.name, p.description, p.canDecide])).toEqual([
      ['dev-1', 'A1', 'Pixel 8', true],
      ['dev-3', 'A3', 'Pixel 8', false],
    ]);
    expect(view.decided.map((p) => p.deviceId)).toEqual(['dev-old']);

    data(call('boss', 'decidePhoneBinding', { deviceId: 'dev-1', requestedAt: '2027-01-12T01:00:00Z', decision: 'approve' }));
    expect(repo.listPhoneBindings().find((p) => p.deviceId === 'dev-1')).toMatchObject({
      status: 'approved',
      decidedBy: 'boss@example.com',
      decidedAt: '2027-01-12T01:00:00Z',
    });
    expect(audits()).toContain('手機綁定核准');
    expect(error(call('boss', 'decidePhoneBinding', { deviceId: 'dev-1', requestedAt: '2027-01-12T01:00:00Z', decision: 'reject' }))).toMatch('已處理');
  });

  it("the 店長本人's phone: only the 主管; the 主管 cannot decide colleagues' phones", () => {
    const { call, repo, audits } = setup();
    const at = '2027-01-12T01:00:00Z';
    expect(error(call('boss', 'decidePhoneBinding', { deviceId: 'dev-3', requestedAt: at, decision: 'approve' }))).toMatch('主管');
    expect(error(call('owner', 'decidePhoneBinding', { deviceId: 'dev-1', requestedAt: at, decision: 'approve' }))).toMatch('店長');
    expect(data<PhoneBindingView>(call('owner', 'phoneBindings')).pending.map((p) => [p.deviceId, p.canDecide])).toEqual([
      ['dev-1', false],
      ['dev-3', true],
    ]);
    data(call('owner', 'decidePhoneBinding', { deviceId: 'dev-3', requestedAt: at, decision: 'reject' }));
    expect(repo.listPhoneBindings().find((p) => p.deviceId === 'dev-3')).toMatchObject({ status: 'rejected', decidedBy: 'owner@example.com' });
    expect(audits()).toContain('手機綁定退回');
  });

  it('refuses unknown requests and decisions', () => {
    const { call } = setup();
    expect(error(call('boss', 'decidePhoneBinding', { deviceId: 'nope', requestedAt: 'x', decision: 'approve' }))).toMatch('找不到');
    expect(error(call('boss', 'decidePhoneBinding', { deviceId: 'dev-1', requestedAt: '2027-01-12T01:00:00Z', decision: 'maybe' }))).toBeTruthy();
  });
});
