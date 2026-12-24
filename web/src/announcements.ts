// 公告 (owner 2026-12-24): a reminder of the home page is shown in full once; after that it lives behind the 「公告」
// button of the title bar, on every page, until it is over. What counts as one: exactly what the server's `banners`
// action returns. Texts that belong to a page (截止時間, errors, 測試排班 results, the notes on the 排班 page) do not.
//
// - "Seen" = was on screen for a second (`SEEN_MS`), tapped, or listed by the button. Kept on this device per person
//   (`routeOwner`, so 變身 is apart).
// - Seen during this visit it stays where it is; the next page change / 重新整理 / opening folds it away (`settle`).
// - A new or changed one is shown once more. Not a change: the 倒數天數, a count that went down, minutes of 預存時數.
//
// The upper part is pure (unit tested under Node); `installAnnouncements` is the thin DOM glue.

import type { Banner } from '../../src/app/banners';
import { bannerItemHtml } from './bannerHtml';

/** `id` stays the same while the announcement says the same thing; `n` = how many wait (a higher one is news). */
export function announcementOf(b: Banner): { id: string; n: number } {
  let text = b.text.replace(/，(?:剩 \d+ 天|今天)截止/, '');
  let n = 0;
  if (b.kind === 'timeBank') text = text.replace(/\d+/g, '#');
  else text = text.replace(/^有 (\d+) /, (_, d: string) => ((n = Number(d)), '有 # '));
  return { id: `${b.kind}|${b.opens ?? ''}|${text}`, n };
}

/** Someone has to act on it: the button stays marked until it is gone. */
export const needsAction = (b: Banner): boolean =>
  b.kind === 'approval' || b.kind === 'pending' || b.kind === 'returned' || (b.kind === 'confirming' && b.text.includes('沒有自動公佈'));

type Store = Pick<Storage, 'getItem' | 'setItem'>;
const KEY = 'announcements:';

/** The current announcements of one person and which of them they have seen. Storage may fail: then this visit remembers. */
export class Announcements {
  list: Banner[] = [];
  private owner = '';
  private seen = new Map<string, number>();
  private staying = new Set<string>();

  constructor(private readonly store: () => Store | null) {}

  /** Another person (or nobody, ''): nothing of the one before stays. */
  setOwner(owner: string): void {
    if (owner === this.owner) return;
    this.owner = owner;
    this.list = [];
    this.staying.clear();
    this.seen = this.read();
  }

  /** What the server says now. An announcement that is over is forgotten, so it is news if it comes back. */
  setList(list: Banner[]): void {
    this.list = list;
    const next = new Map<string, number>();
    for (const b of list) {
      const { id, n } = announcementOf(b);
      const before = this.seen.get(id);
      if (before !== undefined) next.set(id, Math.min(before, n || before));
    }
    this.seen = next;
    this.write();
  }

  isSeen(b: Banner): boolean {
    const { id, n } = announcementOf(b);
    return (this.seen.get(id) ?? -1) >= n;
  }

  /** Something nobody has seen yet: the button says so and the home page starts at the top instead of at today. */
  hasNews(): boolean {
    return this.list.some((b) => !this.isSeen(b));
  }

  /** Shown in full on the home page: the unseen ones, and those first seen during this visit. */
  inFull(): Banner[] {
    return this.list.filter((b) => !this.isSeen(b) || this.staying.has(announcementOf(b).id));
  }

  markSeen(id: string): void {
    const b = this.list.find((x) => announcementOf(x).id === id);
    if (!b || this.isSeen(b)) return;
    this.seen.set(id, announcementOf(b).n);
    this.staying.add(id);
    this.write();
  }

  /** Page change / 重新整理: whatever was seen is folded into the button from now on. */
  settle(): void {
    this.staying.clear();
  }

  private read(): Map<string, number> {
    try {
      const raw = JSON.parse(this.store()?.getItem(KEY + this.owner) ?? '{}') as Record<string, unknown> | null;
      return new Map(Object.entries(raw ?? {}).filter((e): e is [string, number] => typeof e[1] === 'number'));
    } catch {
      return new Map();
    }
  }

  private write(): void {
    if (!this.owner) return;
    try {
      this.store()?.setItem(KEY + this.owner, JSON.stringify(Object.fromEntries(this.seen)));
    } catch {
      // full or blocked: remembered until the app is closed
    }
  }
}

const ICON = '<svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 10v4h3l8 4V6l-8 4z"/><path d="M18.5 9.5a4 4 0 0 1 0 5"/></svg>';

/** The button and its (closed) list; '' without announcements. `here` = the page on screen: its entry leads nowhere. */
export function announcementButtonHtml(list: Banner[], unseen: boolean, open: boolean, here = ''): string {
  if (!list.length) return '';
  const urgent = list.some(needsAction);
  const label = `公告 ${list.length} 則${urgent ? '，有需要處理的事' : ''}${unseen ? '，有新的' : ''}`;
  return `<div class="ann${urgent ? ' urgent' : ''}${unseen ? ' unseen' : ''}" data-ann-box><button type="button" class="ann-btn" data-ann-toggle aria-haspopup="true" aria-expanded="${open}" aria-controls="ann-panel" aria-label="${label}" title="${label}">${ICON}<span class="ann-label">公告</span><span class="ann-count">${list.length}${urgent ? '!' : ''}</span></button><div class="ann-panel" id="ann-panel" role="group" aria-label="公告"${open ? '' : ' hidden'}>${list.map((b) => bannerItemHtml(b, needsAction(b) ? ' todo' : '', here)).join('')}</div></div>`;
}

// ---- DOM glue ----

const SEEN_MS = 1000;

/** Really visible: not in a background tab, and its middle is not under the title bar, a menu or a dialog. */
function onScreen(el: Element): boolean {
  if (document.visibilityState !== 'visible') return false;
  const r = el.getBoundingClientRect();
  return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
}

export interface AnnouncementUi {
  /** The announcements changed (loaded, folded, other person): the button follows. */
  refresh(): void;
  close(): void;
}

/** Puts the button into every title bar (right of ☰) and notes which full announcements were really on screen. */
export function installAnnouncements(root: HTMLElement, model: Announcements, here: () => string): AnnouncementUi {
  let open = false;
  const html = () => announcementButtonHtml(model.list, model.hasNews(), open, here());

  const paint = () => {
    if (!model.list.length) open = false;
    const next = html();
    for (const h of root.querySelectorAll<HTMLElement>('header')) {
      const old = h.querySelector<HTMLElement>(':scope > [data-ann-box]');
      if (old?.dataset.html === next || (!old && !next)) continue;
      const focused = !!old?.querySelector('[data-ann-toggle]:focus');
      old?.remove();
      if (!next) continue;
      const menu = h.querySelector(':scope > .tools-menu');
      if (menu) menu.insertAdjacentHTML('afterend', next);
      else h.insertAdjacentHTML('afterbegin', next);
      const box = h.querySelector<HTMLElement>(':scope > [data-ann-box]')!;
      box.dataset.html = next;
      if (focused) box.querySelector<HTMLElement>('[data-ann-toggle]')?.focus({ preventScroll: true });
    }
  };

  const timers = new Map<Element, number>();
  const watched = new WeakSet<Element>();
  const io = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver((entries) => {
    for (const e of entries) {
      clearTimeout(timers.get(e.target));
      timers.delete(e.target);
      if (e.intersectionRatio < 0.6) continue;
      const look = () => {
        const el = e.target as HTMLElement;
        if (!el.isConnected) return void timers.delete(el);
        if (!onScreen(el)) return void timers.set(el, window.setTimeout(look, SEEN_MS));
        timers.delete(el);
        io!.unobserve(el);
        model.markSeen(el.dataset.ann!);
        paint();
      };
      timers.set(e.target, window.setTimeout(look, SEEN_MS));
    }
  }, { threshold: [0, 0.6] });

  const enhance = () => {
    paint();
    for (const el of root.querySelectorAll('[data-ann]')) {
      if (watched.has(el)) continue;
      watched.add(el);
      io?.observe(el);
    }
  };
  new MutationObserver(enhance).observe(root, { childList: true, subtree: true });
  enhance();

  const set = (value: boolean) => {
    if (open === value) return;
    open = value;
    if (open) for (const b of model.list) model.markSeen(announcementOf(b).id); // the list shows them all in full
    paint();
  };
  // Tapped before its second was over. Capture: noted before the page change folds the seen ones.
  document.addEventListener('click', (e) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-ann]');
    if (el) model.markSeen(el.dataset.ann!);
  }, true);
  document.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    if (t.closest('[data-ann-toggle]')) set(!open);
    // An entry closes the list after its page opens; so does a tap anywhere else.
    else if (open && (t.closest('.ann-panel [data-nav]') || !t.closest('.ann-panel'))) set(false);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !open) return;
    set(false);
    root.querySelector<HTMLElement>('[data-ann-toggle]')?.focus();
  });
  return { refresh: paint, close: () => set(false) };
}
