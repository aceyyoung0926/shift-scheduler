// 公告 (owner 2026-12-24): a reminder of the home page is shown in full once; after that it lives behind the 「公告」
// button of the title bar, on every page, until it is over. What counts as one: exactly what the server's `banners`
// action returns, plus the notes a page hands over while it is open (`PageNote`, 2026-12-25: the 排班 page). Other texts
// of a page (截止時間, 測試排班 results) do not.
//
// - "Seen" = was on screen for a second (`SEEN_MS`), tapped, or listed by the button. Kept on this device per person
//   (`routeOwner`, so 變身 is apart).
// - Seen during this visit it stays where it is; the next page change / 重新整理 / opening folds it away (`settle`).
// - A new or changed one is shown once more. Not a change: the 倒數天數, a count that went down, minutes of 預存時數,
//   a line of a page note that is gone.
//
// The upper part is pure (unit tested under Node); `installAnnouncements` is the thin DOM glue.

import type { Banner } from '../../src/app/banners';
import { bannerItemHtml } from './bannerHtml';
import { fitBarPanels } from './toolsMenu';

/** One thing an announcement says. `n` = how many wait: a higher one is news. */
interface Part {
  id: string;
  n: number;
}

/** A message at the top of a page that behaves as an announcement while that page is open. */
export interface PageNote {
  /** Which message it is; at most one of each per page. */
  kind: string;
  /** Every single thing it says: a part nobody has seen yet brings the whole note back. */
  parts: { id: string; n?: number }[];
  /** Trusted HTML (the page escapes names and texts). */
  html: string;
  tone?: 'stop' | 'warn' | 'result';
  /** Someone has to act on it: the button stays marked until it is gone. */
  todo?: boolean;
  /** Says the same on every period: seen once is enough. */
  everywhere?: boolean;
}

/** What a page needs to have its notes handled here. */
export interface PageNotes {
  /** The notes of what is on screen now (`scope` = page + period); answers those to show in full. */
  show(scope: string, notes: PageNote[]): ShownNote[];
  /** Another period: what was seen is folded away. */
  settle(): void;
}
export interface ShownNote extends PageNote {
  id: string;
}

/** A page opened without the button (tests): everything in full. */
export const ALL_IN_FULL: PageNotes = { show: (_, notes) => notes.map((n) => ({ ...n, id: n.kind })), settle: () => undefined };

/** `id` stays the same while the announcement says the same thing. */
export function announcementOf(b: Banner): Part {
  let text = b.text.replace(/，(?:剩 \d+ 天|今天)截止/, '');
  let n = 0;
  if (b.kind === 'timeBank') text = text.replace(/\d+/g, '#');
  else text = text.replace(/^有 (\d+) /, (_, d: string) => ((n = Number(d)), '有 # '));
  return { id: `${b.kind}|${b.opens ?? ''}|${text}`, n };
}

/** Someone has to act on it: the button stays marked until it is gone. */
export const needsAction = (b: Banner): boolean =>
  b.kind === 'approval' || b.kind === 'pending' || b.kind === 'returned' || (b.kind === 'confirming' && /沒有自動公佈|還沒有重新排班/.test(b.text));

const isNote = (x: Banner | ShownNote): x is ShownNote => 'parts' in x;
const idOf = (x: Banner | ShownNote): string => (isNote(x) ? x.id : announcementOf(x).id);
const partsOf = (x: Banner | ShownNote): Part[] =>
  isNote(x) ? x.parts.map((p) => ({ id: `${x.id}|${p.id}`, n: p.n ?? 0 })) : [announcementOf(x)];

type Store = Pick<Storage, 'getItem' | 'setItem'>;
const KEY = 'announcements:';
/** Page notes share the store with the banners; their ids start with this. */
const PAGE = 'page|';

/** The current announcements of one person and which of them they have seen. Storage may fail: then this visit remembers. */
export class Announcements {
  list: Banner[] = [];
  /** The notes of the open page. */
  notes: ShownNote[] = [];
  private owner = '';
  private seen = new Map<string, number>();
  private staying = new Set<string>();

  constructor(private readonly store: () => Store | null) {}

  /** Another person (or nobody, ''): nothing of the one before stays. */
  setOwner(owner: string): void {
    if (owner === this.owner) return;
    this.owner = owner;
    this.list = [];
    this.notes = [];
    this.staying.clear();
    this.seen = this.read();
  }

  /** What the server says now. An announcement that is over is forgotten, so it is news if it comes back. */
  setList(list: Banner[]): void {
    this.list = list;
    this.forgetOver(list.map(announcementOf), (id) => !id.startsWith(PAGE));
  }

  /** What the open page says now. */
  setNotes(scope: string, notes: PageNote[]): void {
    const own = `${PAGE}${scope}|`;
    this.notes = notes.map((n) => ({ ...n, id: `${n.everywhere ? `${PAGE}|` : own}${n.kind}` }));
    this.forgetOver(this.notes.flatMap(partsOf), (id) => id.startsWith(own));
  }

  /** The page was left. What was seen of it stays known for the next time. */
  clearNotes(): void {
    this.notes = [];
  }

  isSeen(x: Banner | ShownNote): boolean {
    return partsOf(x).every(({ id, n }) => (this.seen.get(id) ?? -1) >= n);
  }

  /** Something nobody has seen yet: the button says so and the home page starts at the top instead of at today. */
  hasNews(): boolean {
    return this.all().some((x) => !this.isSeen(x));
  }

  /** Shown in full on the home page: the unseen ones, and those first seen during this visit. */
  inFull(): Banner[] {
    return this.list.filter((b) => this.isInFull(b));
  }

  /** The same for the open page's own notes. */
  notesInFull(): ShownNote[] {
    return this.notes.filter((n) => this.isInFull(n));
  }

  markSeen(id: string): void {
    const x = this.all().find((y) => idOf(y) === id);
    if (!x || this.isSeen(x)) return;
    for (const p of partsOf(x)) this.seen.set(p.id, p.n);
    this.staying.add(id);
    this.write();
  }

  /** The open list shows every one of them in full. */
  markAllSeen(): void {
    for (const x of this.all()) this.markSeen(idOf(x));
  }

  /** ✕: folded into the button right away. */
  dismiss(id: string): void {
    this.markSeen(id);
    this.staying.delete(id);
  }

  /** Page change / 重新整理: whatever was seen is folded into the button from now on. */
  settle(): void {
    this.staying.clear();
  }

  private all(): (Banner | ShownNote)[] {
    return [...this.list, ...this.notes];
  }

  private isInFull(x: Banner | ShownNote): boolean {
    return !this.isSeen(x) || this.staying.has(idOf(x));
  }

  /** Of the ids `mine` covers, only what is still said (`now`) stays seen, with the lower count. */
  private forgetOver(now: Part[], mine: (id: string) => boolean): void {
    const current = new Map(now.map((p) => [p.id, p.n]));
    for (const [id, before] of this.seen) {
      if (!mine(id)) continue;
      const n = current.get(id);
      if (n === undefined) this.seen.delete(id);
      else this.seen.set(id, Math.min(before, n || before));
    }
    this.write();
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

const noteClass = (n: PageNote): string => (n.tone === 'stop' || n.tone === 'warn' ? ` pub-${n.tone}` : '');
const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** ✕ of one shown in full. */
const CLOSE = '<button type="button" class="ann-close" data-ann-close aria-label="關閉，收進「公告」" title="關閉，收進「公告」">✕</button>';

/** One note in full at the top of its page. A `result` keeps the look of every page's result line. */
export function pageNoteHtml(n: ShownNote): string {
  const attrs = `data-ann="${escape(n.id)}"${n.tone === 'stop' ? ' role="alert"' : ''}`;
  return n.tone === 'result'
    ? `<section class="panel result closable" ${attrs}>${n.html}${CLOSE}</section>`
    : `<div class="pub-note closable${noteClass(n)}" ${attrs}>${n.html}${CLOSE}</div>`;
}

/**
 * The button and its (closed) list; '' without announcements. `here` = the page on screen: its entry leads nowhere.
 * `notes` = what that page says itself, listed first.
 */
export function announcementButtonHtml(list: Banner[], unseen: boolean, open: boolean, here = '', notes: PageNote[] = []): string {
  const total = list.length + notes.length;
  if (!total) return '';
  const urgent = list.some(needsAction) || notes.some((n) => n.todo);
  const label = `公告 ${total} 則${urgent ? '，有需要處理的事' : ''}${unseen ? '，有新的' : ''}`;
  const own = [...notes.filter((n) => n.todo), ...notes.filter((n) => !n.todo)]
    .map((n) => `<div class="pub-note${noteClass(n)}${n.todo ? ' todo' : ''}">${n.html}</div>`);
  const items = [
    ...(own.length ? ['<p class="ann-group">這一頁</p>', ...own] : []),
    ...(own.length && list.length ? ['<p class="ann-group">全部頁面</p>'] : []),
    ...list.map((b) => bannerItemHtml(b, needsAction(b) ? ' todo' : '', here)),
  ];
  return `<div class="ann${urgent ? ' urgent' : ''}${unseen ? ' unseen' : ''}" data-ann-box><button type="button" class="ann-btn" data-ann-toggle aria-haspopup="true" aria-expanded="${open}" aria-controls="ann-panel" aria-label="${label}" title="${label}">${ICON}<span class="ann-label">公告</span><span class="ann-count">${total}${urgent ? '!' : ''}</span></button><div class="ann-panel" id="ann-panel" role="group" aria-label="公告"${open ? '' : ' hidden'}>${items.join('')}</div></div>`;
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
  const html = () => announcementButtonHtml(model.list, model.hasNews(), open, here(), model.notes);

  const paint = () => {
    if (!model.list.length && !model.notes.length) open = false;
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
      // A long note can be taller than a phone's screen: filling half of the screen counts too.
      if (e.intersectionRatio < 0.6 && e.intersectionRect.height < (e.rootBounds?.height ?? Infinity) / 2) continue;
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
  }, { threshold: [0, 0.2, 0.4, 0.6] });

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
    if (open) model.markAllSeen(); // the list shows them all in full
    paint();
    if (open) fitBarPanels(true);
  };
  // Tapped before its second was over. Capture: noted before the page change folds the seen ones.
  document.addEventListener('click', (e) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-ann]');
    if (el) model.markSeen(el.dataset.ann!);
  }, true);
  document.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    const closed = t.closest('[data-ann-close]')?.closest<HTMLElement>('[data-ann]');
    if (closed) {
      const box = closed.parentElement;
      model.dismiss(closed.dataset.ann!);
      closed.remove();
      if (box?.matches('.page-notes') && !box.childElementCount) box.remove();
      paint();
      root.querySelector<HTMLElement>('[data-ann-toggle]')?.focus({ preventScroll: true }); // where it went
    }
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
