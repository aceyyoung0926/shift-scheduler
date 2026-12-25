// Which page (and which period / tab / month on it) this browser tab is on, so a browser reload comes back to it.
//
// The app is one HTML page without a router: the open page only lived in memory, so every reload started at the home
// screen. The place is now kept in sessionStorage, NOT in the address bar:
// - the address stays the plain Pages URL, so links in emails / Telegram, the Google sign-in redirect URI, the
//   manifest's start_url and the service worker's cached shell are untouched;
// - sessionStorage belongs to one tab: a link opened in a new tab, or the app opened afresh, starts at home as before.
//
// Restored only after a reload, only for the same signed-in (and acted-as) person, and only when that person's own
// menu offers the page. Pure functions (unit tested under Node); main.ts does the wiring.

import { navItems, type NavKey, type NavViewer } from './navMenu';

/**
 * Every page that can be open. 'act-as' (模擬使用者's picker) is the only one without a 前往 entry; 'faq' and
 * 'faq-manager' are documents of their own (web/public/faq/), not pages of the app.
 */
export type PageKey = Exclude<NavKey, 'logout' | 'faq' | 'faq-manager'> | 'act-as';

/** What a page wants back after a reload: its period, tab, month, … */
export type ViewState = Record<string, string | undefined>;

export interface SavedRoute {
  /** Who was looking (`ownerKey`). */
  owner: string;
  page: PageKey;
  view: ViewState;
}

/** sessionStorage key. */
export const ROUTE_KEY = 'route';

/** The person a saved place belongs to: the real account plus whoever it acts as. */
export const ownerKey = (email: string, actingId: string | null | undefined): string => `${email}|${actingId ?? ''}`;

export function parseRoute(raw: string | null): SavedRoute | null {
  try {
    const r = JSON.parse(raw ?? 'null') as Partial<SavedRoute> | null;
    if (!r || typeof r.owner !== 'string' || typeof r.page !== 'string' || ['logout', 'faq', 'faq-manager'].includes(r.page)) return null;
    const view: ViewState = {};
    for (const [k, v] of Object.entries(r.view ?? {})) if (typeof v === 'string') view[k] = v;
    return { owner: r.owner, page: r.page, view };
  } catch {
    return null;
  }
}

/** May this viewer open `page`? The same rule as the 前往 menu (home always; the picker only for the real 主管). */
export function canOpen(page: PageKey, viewer: NavViewer, wide: boolean, canActAs = false): boolean {
  if (page === 'act-as') return canActAs;
  return navItems(viewer, wide).some((i) => i.key === page);
}

/**
 * True when this page load is the same tab coming back (F5, the phone's pull-down, a tab the browser had put to
 * sleep) or returning from 常見問題 / 店長、主管說明 (`referrer`), as opposed to opening a link or returning from the Google sign-in.
 */
export const isComingBack = (navigationType: string | undefined, wasDiscarded = false, referrer = ''): boolean =>
  wasDiscarded || navigationType === 'reload' || navigationType === 'back_forward' || /\/faq\/(manager\/)?(index\.html)?([?#]|$)/.test(referrer);

/** The place to open at start-up, or null = home. */
export function routeToRestore(
  saved: SavedRoute | null,
  now: { owner: string; comingBack: boolean; viewer: NavViewer; wide: boolean; canActAs?: boolean },
): SavedRoute | null {
  if (!saved || !now.comingBack || saved.owner !== now.owner) return null;
  return canOpen(saved.page, now.viewer, now.wide, now.canActAs) ? saved : null;
}

/** What a page gets to remember its place: what it had (`initial`, empty on a normal open) and how to keep it. */
export interface PageMemory {
  readonly initial: ViewState;
  save(view: ViewState): void;
}

export const NO_MEMORY: PageMemory = { initial: {}, save: () => undefined };

/** A remembered "2027-01"; anything else counts as nothing remembered. */
export const monthOf = (v: string | undefined): string | undefined => (v && /^\d{4}-(0[1-9]|1[0-2])$/.test(v) ? v : undefined);

/**
 * The first load of a page. When it fails with a remembered period / month (deleted meanwhile, …), `forget` it and
 * load the page's default instead of showing an error for something the person did not ask for just now.
 */
export async function firstLoad(load: () => Promise<unknown>, remembered: boolean, forget: () => void): Promise<void> {
  try {
    await load();
  } catch (err) {
    if (!remembered) throw err;
    forget();
    await load();
  }
}
