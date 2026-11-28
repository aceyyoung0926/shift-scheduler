import { FixedClock, InMemoryRepository } from '../../src/adapters/memory/InMemoryRepository';
import { handleRequest, type ApiResponse } from '../../src/app/api';
import type { WeekRoster } from '../../src/app/getWeekRoster';
import { buildDemoData } from '../../src/demo/seed';

const GAS_URL: string = import.meta.env.VITE_GAS_URL ?? '';

/** True when no Apps Script URL was configured at build time. */
export const isDemo = !GAS_URL;

export function taipeiToday(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' }).format(new Date());
}

let demoDeps: Parameters<typeof handleRequest>[0] | undefined;

async function call<T>(action: string, params: Record<string, string>): Promise<T> {
  let res: ApiResponse;
  if (isDemo) {
    // Offline demo: run the same application service in the browser.
    const today = taipeiToday();
    demoDeps ??= { repo: new InMemoryRepository(buildDemoData(today)), clock: new FixedClock(today) };
    res = handleRequest(demoDeps, action, params);
  } else {
    const url = new URL(GAS_URL);
    url.search = new URLSearchParams({ action, ...params }).toString();
    const r = await fetch(url, { redirect: 'follow' });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    res = await r.json();
  }
  if (!res.ok) throw new Error(res.error.message);
  return res.data as T;
}

export function fetchWeekRoster(week: string | undefined, me: string | undefined): Promise<WeekRoster> {
  const params: Record<string, string> = {};
  if (week) params.week = week;
  if (me) params.me = me;
  return call<WeekRoster>('weekRoster', params);
}
