import { describe, expect, it } from 'vitest';
import {
  RosterCache,
  clearRosterCache,
  freshenWeek,
  gridKey,
  gridKeysFor,
  isWriteAction,
  lastUpdatedText,
  weekKey,
  type KeyValueStore,
} from '../web/src/offline';
import type { WeekRoster } from '../src/app/getWeekRoster';
import type { PeriodGrid } from '../src/app/getPeriodGrid';

class MapStore implements KeyValueStore {
  readonly map = new Map<string, string>();
  get length() {
    return this.map.size;
  }
  key(i: number) {
    return [...this.map.keys()][i] ?? null;
  }
  getItem(k: string) {
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.map.set(k, v);
  }
  removeItem(k: string) {
    this.map.delete(k);
  }
}

const week = (weekStart: string, today: string): WeekRoster => ({
  weekStart,
  weekEnd: '',
  today,
  days: ['2027-01-11', '2027-01-12'].map((date, i) => ({
    date,
    weekday: i,
    isToday: date === today,
    early: [],
    late: [],
  })),
  me: null,
  notice: null,
});

describe('RosterCache', () => {
  it('returns what was saved, with the save time', () => {
    const cache = new RosterCache(new MapStore(), 'a@example.com');
    cache.save('week:2027-01-11', { x: 1 }, 1000);
    expect(cache.load('week:2027-01-11')).toEqual({ data: { x: 1 }, savedAt: 1000 });
    expect(cache.load('week:2027-01-18')).toBeNull();
  });

  it("never returns another account's entries", () => {
    const store = new MapStore();
    new RosterCache(store, 'a@example.com').save('week:2027-01-11', 1, 1);
    expect(new RosterCache(store, 'b@example.com').load('week:2027-01-11')).toBeNull();
  });

  it('keeps only the newest entries', () => {
    const store = new MapStore();
    const cache = new RosterCache(store, 'a', 3);
    for (let i = 1; i <= 5; i++) cache.save(`k${i}`, i, i * 10);
    expect(['k1', 'k2', 'k3', 'k4', 'k5'].map((k) => cache.load(k)?.data ?? null)).toEqual([null, null, 3, 4, 5]);
  });

  it('ignores unreadable entries', () => {
    const store = new MapStore();
    store.setItem('cache:a:k', '{oops');
    expect(new RosterCache(store, 'a').load('k')).toBeNull();
  });

  it('logout clears cached rosters but nothing else', () => {
    const store = new MapStore();
    store.setItem('session', 's');
    new RosterCache(store, 'a').save('k', 1, 1);
    clearRosterCache(store);
    expect([...store.map.keys()]).toEqual(['session']);
  });

  it('survives a full store by clearing old rosters first', () => {
    const store = new MapStore();
    new RosterCache(store, 'a').save('old', 'x'.repeat(10), 1);
    let failures = 1;
    const set = store.setItem.bind(store);
    store.setItem = (k, v) => {
      if (failures-- > 0) throw new Error('QuotaExceededError');
      set(k, v);
    };
    const cache = new RosterCache(store, 'a');
    cache.save('new', 1, 2);
    expect(cache.load('new')?.data).toBe(1);
    expect(cache.load('old')).toBeNull();
  });
});

describe('cache keys', () => {
  it('a week is keyed by its Monday; "this week" by today\'s Monday', () => {
    expect(weekKey(undefined, '2027-01-14')).toBe('week:2027-01-11');
    expect(weekKey('2027-01-13', '2026-12-01')).toBe('week:2027-01-11');
  });

  it('the current period grid is also saved as "current"', () => {
    const grid = { period: { id: 'P1', startDate: '', endDate: '' } } as unknown as PeriodGrid;
    expect(gridKeysFor(undefined, grid)).toEqual(['grid:P1', 'grid:current']);
    expect(gridKeysFor('P1', grid)).toEqual(['grid:P1']);
    expect(gridKey(undefined)).toBe('grid:current');
  });
});

describe('freshenWeek', () => {
  it('moves the today mark to the real today', () => {
    const w = freshenWeek(week('2027-01-11', '2027-01-11'), '2027-01-12');
    expect(w.days.map((d) => d.isToday)).toEqual([false, true]);
    expect(w.today).toBe('2027-01-12');
  });
});

describe('lastUpdatedText', () => {
  it('shows MM/DD HH:mm in Taipei time', () => {
    // 2027-01-10 23:05 UTC = 2027-01-11 07:05 Taipei
    expect(lastUpdatedText(Date.UTC(2027, 0, 10, 23, 5))).toBe('最後更新：01/11 07:05');
  });
});

describe('isWriteAction', () => {
  it('reads may run from cache; anything that changes data needs the network', () => {
    for (const a of ['weekRoster', 'periodGrid', 'registration', 'adminDraft', 'banners', 'myIssues', 'adminIssues', 'issuePhoto']) expect(isWriteAction(a)).toBe(false);
    for (const a of ['registerLeaves', 'cancelLeaves', 'signupOvertime', 'adminPublishRoster', 'adminEditRoster', 'adminImportPeriod', 'submitIssue', 'adminHandleIssue', 'addIssuePhoto'])
      expect(isWriteAction(a)).toBe(true);
  });
});
