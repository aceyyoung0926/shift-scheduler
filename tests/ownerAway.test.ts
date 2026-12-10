import { describe, expect, it } from 'vitest';
import {
  FakeIdentityVerifier,
  FixedClock,
  InMemoryRepository,
  MemoryTokenService,
} from '../src/adapters/memory/InMemoryRepository';
import { handleRequest, type ApiResponse } from '../src/app/api';
import { MANAGER_EMAIL_RULE, OWNER_EMAIL_RULE, type LoginResult } from '../src/app/auth';
import type { Deps } from '../src/app/ports';
import type { OwnerAwayView } from '../src/app/ownerAway';
import type { OwnerAway, Staff } from '../src/domain/types';

const TODAY = '2027-01-08';

const colleague: Staff = {
  id: 't1',
  name: 'T1',
  shortName: 'T',
  role: 'assistant',
  allowedShifts: ['early', 'late'],
  email: 't1@example.com',
  startDate: null,
  endDate: null,
};

const away = (id: string, date: string, from: string | null = null, to: string | null = null): OwnerAway => ({
  id,
  date,
  from,
  to,
  note: '',
  updatedAt: '2027-01-01T00:00:00Z',
});

function setup(ownerAway: OwnerAway[] = []) {
  const repo = new InMemoryRepository({
    staff: [colleague],
    periods: [],
    roster: [],
    ownerAway,
    rules: { [MANAGER_EMAIL_RULE]: 'boss@example.com', [OWNER_EMAIL_RULE]: 'owner@example.com' },
  });
  const deps: Deps = { repo, clock: new FixedClock(TODAY), identity: new FakeIdentityVerifier(), tokens: new MemoryTokenService() };
  const call = (who: string, action: string, params: Record<string, string> = {}) => {
    const token = (handleRequest(deps, { action: 'login', idToken: `${who}@example.com` }) as { data: LoginResult }).data.token;
    return handleRequest(deps, { action, token, ...params });
  };
  return { repo, call };
}

function data<T>(res: ApiResponse): T {
  if (!res.ok) throw new Error(`${res.error.code}: ${res.error.message}`);
  return res.data as T;
}

function error(res: ApiResponse): string {
  if (res.ok) throw new Error('expected an error');
  return `${res.error.code}: ${res.error.message}`;
}

describe('主管不在', () => {
  it('lets the 主管 add a whole day and a time span, listed in order', () => {
    const { call, repo } = setup();
    data(call('owner', 'saveOwnerAway', { date: '2027-01-12', from: '14:00', to: '17:30', note: '拜訪廠商' }));
    const view = data<OwnerAwayView>(call('owner', 'saveOwnerAway', { date: '2027-01-10' }));
    expect(view.upcoming.map((a) => [a.date, a.from, a.to, a.note])).toEqual([
      ['2027-01-10', null, null, ''],
      ['2027-01-12', '14:00', '17:30', '拜訪廠商'],
    ]);
    expect(repo.listOwnerAway()).toHaveLength(2);
  });

  it('splits upcoming (today on) from past, most recent past first', () => {
    const { call } = setup([away('a', '2027-01-02'), away('b', '2027-01-07'), away('c', TODAY), away('d', '2027-02-01')]);
    const view = data<OwnerAwayView>(call('owner', 'ownerAway'));
    expect(view.upcoming.map((a) => a.id)).toEqual(['c', 'd']);
    expect(view.past.map((a) => a.id)).toEqual(['b', 'a']);
  });

  it('changes and deletes an entry, with audit lines', () => {
    const { call, repo } = setup([away('a', '2027-01-12')]);
    data(call('owner', 'saveOwnerAway', { id: 'a', date: '2027-01-13', from: '9:00', to: '12:00', note: '開會' }));
    expect(repo.listOwnerAway()).toEqual([
      { id: 'a', date: '2027-01-13', from: '09:00', to: '12:00', note: '開會', updatedAt: expect.any(String) },
    ]);
    const view = data<OwnerAwayView>(call('owner', 'deleteOwnerAway', { id: 'a' }));
    expect(view.upcoming).toEqual([]);
    expect(repo.listOwnerAway()).toEqual([]);
    expect(repo.listAudit().map((a) => a.action)).toEqual(['主管不在修改', '主管不在刪除']);
  });

  it('refuses everyone but the 主管, the 店長 included', () => {
    const { call, repo } = setup([away('a', '2027-01-12')]);
    for (const who of ['boss', 't1']) {
      expect(error(call(who, 'ownerAway'))).toMatch(/^FORBIDDEN/);
      expect(error(call(who, 'saveOwnerAway', { date: '2027-01-20' }))).toMatch(/^FORBIDDEN/);
      expect(error(call(who, 'saveOwnerAway', { id: 'a', date: '2027-01-20' }))).toMatch(/^FORBIDDEN/);
      expect(error(call(who, 'deleteOwnerAway', { id: 'a' }))).toMatch(/^FORBIDDEN/);
    }
    expect(repo.listOwnerAway()).toEqual([away('a', '2027-01-12')]);
  });

  it('checks the date and times', () => {
    const { call } = setup();
    expect(error(call('owner', 'saveOwnerAway', { date: '2027-02-30' }))).toMatch(/^INVALID_DATE/);
    expect(error(call('owner', 'saveOwnerAway', { date: '2027-01-12', from: '09:00' }))).toMatch(/兩個都填/);
    expect(error(call('owner', 'saveOwnerAway', { date: '2027-01-12', from: '12:00', to: '09:00' }))).toMatch(/晚於/);
    expect(error(call('owner', 'saveOwnerAway', { date: '2027-01-12', from: '25:00', to: '26:00' }))).toMatch(/兩個都填/);
    expect(error(call('owner', 'saveOwnerAway', { id: 'nope', date: '2027-01-12' }))).toMatch(/^NOT_FOUND/);
    expect(error(call('owner', 'deleteOwnerAway', { id: 'nope' }))).toMatch(/^NOT_FOUND/);
  });

  it('refuses overlaps on the same day but allows back-to-back spans and editing in place', () => {
    const { call } = setup([away('a', '2027-01-12', '09:00', '12:00')]);
    expect(error(call('owner', 'saveOwnerAway', { date: '2027-01-12' }))).toMatch(/重疊/);
    expect(error(call('owner', 'saveOwnerAway', { date: '2027-01-12', from: '11:00', to: '13:00' }))).toMatch(/重疊/);
    data(call('owner', 'saveOwnerAway', { date: '2027-01-12', from: '12:00', to: '15:00' }));
    // Widening the entry itself is not an overlap with itself.
    data(call('owner', 'saveOwnerAway', { id: 'a', date: '2027-01-12', from: '08:00', to: '12:00' }));
  });

  it('gives new entries unused ids', () => {
    const { call, repo } = setup([away('away-2027-01-12-1', '2027-01-12', '09:00', '10:00')]);
    data(call('owner', 'saveOwnerAway', { date: '2027-01-12', from: '14:00', to: '15:00' }));
    expect(repo.listOwnerAway().map((a) => a.id)).toEqual(['away-2027-01-12-1', 'away-2027-01-12-2']);
  });
});
