// Offline support for the PWA: the last loaded rosters are kept on this
// device so they can be shown at once (and without a network), then
// refreshed in the background. Pure logic over a Storage-like store, so it
// runs under Vitest.

import type { PeriodGrid } from '../../src/app/getPeriodGrid';
import type { WeekRoster } from '../../src/app/getWeekRoster';
import type { UnpublishedInfo } from '../../src/app/upcoming';
import { mondayOf } from '../../src/domain/dates';

/** The subset of the Web Storage API the cache needs (localStorage in the app). */
export interface KeyValueStore {
  readonly length: number;
  key(index: number): string | null;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface Cached<T> {
  data: T;
  /** Epoch ms when the server answered. */
  savedAt: number;
}

const PREFIX = 'cache:';
/** Weeks and grids kept per device; the oldest are dropped first. */
export const MAX_ENTRIES = 30;

/**
 * Rosters of one signed-in person. Entries of another account are never
 * returned (the owner is part of the key), and logout clears them all.
 */
export class RosterCache {
  constructor(
    private readonly store: KeyValueStore,
    private readonly owner: string,
    private readonly maxEntries = MAX_ENTRIES,
  ) {}

  private fullKey(key: string): string {
    return `${PREFIX}${this.owner}:${key}`;
  }

  load<T>(key: string): Cached<T> | null {
    try {
      const raw = this.store.getItem(this.fullKey(key));
      return raw ? (JSON.parse(raw) as Cached<T>) : null;
    } catch {
      return null;
    }
  }

  save<T>(key: string, data: T, now: number): void {
    const entry: Cached<T> = { data, savedAt: now };
    try {
      this.store.setItem(this.fullKey(key), JSON.stringify(entry));
    } catch {
      // Storage full: drop everything cached and try once more.
      clearRosterCache(this.store);
      try {
        this.store.setItem(this.fullKey(key), JSON.stringify(entry));
      } catch {
        return;
      }
    }
    this.evict();
  }

  /** Keeps the newest maxEntries entries of all owners. */
  private evict(): void {
    const entries = cacheKeys(this.store).map((k) => {
      let savedAt = 0;
      try {
        savedAt = (JSON.parse(this.store.getItem(k) ?? '{}') as Cached<unknown>).savedAt ?? 0;
      } catch {
        // unreadable: oldest
      }
      return { k, savedAt };
    });
    if (entries.length <= this.maxEntries) return;
    entries.sort((a, b) => b.savedAt - a.savedAt);
    for (const { k } of entries.slice(this.maxEntries)) this.store.removeItem(k);
  }
}

function cacheKeys(store: KeyValueStore): string[] {
  const keys: string[] = [];
  for (let i = 0; i < store.length; i++) {
    const k = store.key(i);
    if (k?.startsWith(PREFIX)) keys.push(k);
  }
  return keys;
}

/** Removes every cached roster on this device (logout). */
export function clearRosterCache(store: KeyValueStore): void {
  for (const k of cacheKeys(store)) store.removeItem(k);
}

// ---- keys ----

/** A week is cached under its Monday; "this week" means today's Monday. */
export function weekKey(week: string | undefined, today: string): string {
  return `week:${mondayOf(week ?? today)}`;
}

/** The current period is cached under "current" as well as under its id. */
export function gridKey(periodId: string | undefined): string {
  return `grid:${periodId ?? 'current'}`;
}

/** Cache keys a grid answer is saved under (its own, plus "current" if asked for that). */
export function gridKeysFor(requested: string | undefined, grid: PeriodGrid): string[] {
  const keys = [gridKey(grid.period.id)];
  if (!requested) keys.push(gridKey(undefined));
  return keys;
}

/** A cached week shown on another day: "today" must follow the calendar. */
export function freshenWeek(week: WeekRoster, today: string): WeekRoster {
  return { ...week, today, days: week.days.map((d) => ({ ...d, isToday: d.date === today })) };
}

// ---- a roster that was not published yet when it was read ----

const RECHECK_MS = 5 * 60_000;
const REOPEN_MS = 60_000;

/**
 * Should the screen look for the published roster by itself? `savedAt` = when what it shows was read, `triedAt` =
 * the last time it looked. Coming back to the app: yes, unless it was read a moment ago. While it stays open: at
 * the due time, then every 5 minutes until the roster is out.
 */
export function shouldRecheck(shown: UnpublishedInfo | undefined, savedAt: number, triedAt: number, now: number, reopened: boolean): boolean {
  if (!shown) return false;
  const last = Math.max(savedAt, triedAt);
  if (reopened && now - last >= REOPEN_MS) return true;
  const due = shown.publishesAt;
  return due !== null && now >= due && (last < due || now - last >= RECHECK_MS);
}

/** Offline with a copy from before the due time: what it says about publishing may be over. '' otherwise. */
export function oldUnpublishedNote(shown: UnpublishedInfo | undefined, now: number): string {
  return shown?.publishesAt && now >= shown.publishesAt ? '這是公佈前存下來的內容，班表可能已經公佈；連上網路後會自動更新。' : '';
}

// ---- status text ----

function taipeiParts(epochMs: number): Record<string, string> {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Taipei',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(epochMs));
  return Object.fromEntries(parts.map((p) => [p.type, p.value]));
}

/** "最後更新：MM/DD HH:mm" in Taipei time. */
export function lastUpdatedText(savedAt: number): string {
  const p = taipeiParts(savedAt);
  return `最後更新：${p.month}/${p.day} ${p.hour}:${p.minute}`;
}

// ---- writes ----

/** Actions that only read; everything else changes data and needs the network. */
const READ_ACTIONS = new Set([
  'myIssues',
  'adminIssues',
  'issuePhoto',
  'login',
  'me',
  'adminListStaff',
  'weekRoster',
  'banners',
  'appearance',
  'periodGrid',
  'registration',
  'dayRegistrations',
  'dayOvertime',
  'adminLeaveOverview',
  'adminPreLeave',
  'adminDraft',
  'myTimeBank',
  'adminTimeBank',
  'attendanceDay',
  'myAttendance',
  'adminAttendance',
  'adminAttendanceDay',
  'leaveFormDay',
  'myLeaveForms',
  'adminLeaveForms',
  'adminLeaveFormDay',
  'proofPhoto',
  'ownerAway',
  'bindingApprovals',
  'boundDevices',
]);

export function isWriteAction(action: string): boolean {
  return !READ_ACTIONS.has(action);
}

export const OFFLINE_WRITE_MESSAGE = '離線中，無法送出。請連上網路後再試一次。';
