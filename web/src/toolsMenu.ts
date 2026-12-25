// The sticky title bar of every page.
//
// Pages write their bar as `✕ ◀ title [.roster-tools groups] 變身 name ▶` (`rosterToolsHtml`, `pageToolsHtml`,
// `userBadge()`); `collapseHeaderTools` turns it into the final one:
//
// - ☰ (top-left): ONLY what changes the page or belongs to the whole app: the 「前往」 entries and 變身 / 還原.
// - `.head-tools`: every action of the page itself (owner 2026-12-22: 「在單頁使用的功能不能放在功能選單中，要放在標題列
//   上面」), on every screen width, all visible at once: beside the name on a wide window, on rows of their own under
//   the title on a narrow one (they wrap; no sideways scrolling, nothing hidden). Style: style.css `.head-tools`.
// - 重新整理, right of the name (refreshPage.ts).
//
// The page's main action (`data-primary`, see `ToolButton.primary`), its twin (`data-primary-pair`, 助理排班) and its
// companion (`data-primary-side`, 退回上一個版本) come last in `.head-tools`, i.e. immediately left of the name.
//
// The transform is a pure string function (unit tested under Node); `installToolsMenu` is the thin DOM glue.

import { refreshButtonHtml } from './refreshPage';

const GROUP_RE = /<div class="roster-tools"[^>]*>([\s\S]*?)<\/div>/g;
const BUTTON_RE = /<button\b[\s\S]*?<\/button>/g;
const MORPH_RE = /<button\b[^>]*\bdata-morph\b[\s\S]*?<\/button>/;
const labelOf = (group: string): string => /aria-label="([^"]*)"/.exec(group)?.[1] ?? '';

/** Marks the page's main action (`ToolButton.primary`, 藥師排班). */
const PRIMARY_RE = /<button\b[^>]*\bdata-primary(?!-)\b/;
/** Marks the main action's twin, placed right after it with the same look (助理排班 after 藥師排班). */
const PAIR_RE = /<button\b[^>]*\bdata-primary-pair\b/;
/** Marks a companion of the main action, right after those two (退回上一個版本). */
const SIDE_RE = /<button\b[^>]*\bdata-primary-side\b/;

const addClass = (button: string, cls: string): string => button.replace(/\bclass="/, `class="${cls} `);
const asItem = (button: string): string => addClass(button.replace(/^<button\b/, '<button role="menuitem"'), 'menu-item');

/** `html` put right before the name badge (or the empty spacer, or at the end of the bar). */
function beforeName(headerHtml: string, html: string): string {
  if (!html) return headerHtml;
  for (const anchor of ['<span class="who"', '<span class="nav-space"']) {
    const at = headerHtml.indexOf(anchor);
    if (at >= 0) return headerHtml.slice(0, at) + html + headerHtml.slice(at);
  }
  return headerHtml.replace(/<\/header>\s*$/, `${html}</header>`);
}

/** The refresh button right after the name badge (else like `beforeName`). */
function withRefresh(headerHtml: string): string {
  const who = /<span class="who"[^>]*>[\s\S]*?<\/span>/.exec(headerHtml);
  if (!who) return beforeName(headerHtml, refreshButtonHtml());
  const at = who.index + who[0].length;
  return headerHtml.slice(0, at) + refreshButtonHtml() + headerHtml.slice(at);
}

/**
 * `headerHtml` (one `<header>…</header>`) in its final form: page actions in `.head-tools`, page changes (`nav`) and
 * 變身 / 還原 in ☰, and 重新整理 when someone is signed in (`nav` given). A bar already done, or one with nothing to
 * place, comes back unchanged.
 */
export function collapseHeaderTools(headerHtml: string, open = false, nav = ''): string {
  if (/class="(?:tools-menu|head-tools)\b/.test(headerHtml)) return headerHtml;
  const labels: string[] = [];
  let tools: string[] = [];
  let rest = headerHtml.replace(GROUP_RE, (whole, inner: string) => {
    const label = labelOf(whole);
    if (label) labels.push(label);
    tools.push(...(inner.match(BUTTON_RE) ?? []));
    return '';
  });
  // 預排休 changes the page: with a 前往 entry of that name it is not repeated in the bar.
  if (nav.includes('data-nav="pre-leave"')) tools = tools.filter((b) => !/\bdata-open-pre-leave\b/.test(b));

  // Main action, its twin, its companion: last, next to the name; each at most once.
  const take = (re: RegExp, cls: string): string => {
    const at = tools.findIndex((b) => re.test(b));
    return at < 0 ? '' : addClass(tools.splice(at, 1)[0], cls);
  };
  const primary = take(PRIMARY_RE, 'head-primary');
  const main = primary ? [primary, take(PAIR_RE, 'head-primary'), take(SIDE_RE, 'head-side')].filter(Boolean) : [];
  if (tools.length || main.length) {
    const lead = main.length ? `<span class="head-main">${main.join('')}</span>` : '';
    rest = beforeName(rest, `<div class="head-tools" role="group" aria-label="${labels.join('、') || '這一頁的功能'}">${tools.join('')}${lead}</div>`);
  }

  if (nav) rest = withRefresh(rest);
  const morph = MORPH_RE.exec(rest)?.[0] ?? '';
  if (!nav && !morph) return rest;
  if (morph) rest = rest.replace(morph, '');
  const site = morph ? `<div class="menu-group" role="group" aria-label="身分">${asItem(morph)}</div>` : '';
  const panel = [nav, site].filter(Boolean).join('<hr class="menu-sep" role="separator">');
  const menu = `<div class="tools-menu${open ? ' open' : ''}"><button type="button" class="menu-btn" data-menu-toggle aria-haspopup="true" aria-expanded="${open}" aria-controls="tools-menu-panel" aria-label="選單"><span class="menu-icon" aria-hidden="true">☰</span><span class="menu-label">選單</span></button><div class="menu-panel" id="tools-menu-panel" role="menu" aria-label="選單"${open ? '' : ' hidden'}>${panel}</div></div>`;
  return rest.replace(/^(<header\b[^>]*>)/, `$1${menu}`);
}

// ---- DOM glue ----

let isOpen = false;
let navProvider: () => string = () => '';

/** Registered once by main.ts: the 「前往」 section for the signed-in person and the page on screen ('' = signed out). */
export function setNavProvider(fn: () => string): void {
  navProvider = fn;
}

/** A page with no title bar of its own (loading, error, empty home) gets this one so the menu is still reachable. */
export const MIN_BAR_HTML = '<header class="min-bar"><div class="title"><h1>藥局排班</h1></div></header>';

function paint(): void {
  for (const m of document.querySelectorAll<HTMLElement>('.tools-menu')) {
    m.classList.toggle('open', isOpen);
    m.querySelector('.menu-btn')?.setAttribute('aria-expanded', String(isOpen));
    const panel = m.querySelector<HTMLElement>('.menu-panel');
    if (panel) panel.hidden = !isOpen;
  }
}

/** A dropdown of the bar gets at least this much height: a bar further down the window is scrolled to its top first. */
const MIN_PANEL_ROOM = 320;

/**
 * `--bar-top` = how far below the window's top the bar stands (the home page's reminders push it down until they are
 * scrolled away), so the ☰ menu and the 公告 list end inside the window and can be scrolled to their last line.
 */
export function fitBarPanels(opening = false): void {
  const bar = document.querySelector<HTMLElement>('#app header');
  if (!bar) return;
  const covered = document.querySelector<HTMLElement>('#acting-bar')?.offsetHeight ?? 0;
  const box = bar.getBoundingClientRect();
  if (opening && box.top > 0 && window.innerHeight - covered - box.bottom < MIN_PANEL_ROOM) window.scrollBy(0, box.top);
  document.documentElement.style.setProperty('--bar-top', `${Math.max(0, Math.round(bar.getBoundingClientRect().top))}px`);
}

function setOpen(open: boolean, focus: 'first' | 'toggle' | null = null): void {
  isOpen = open;
  if (open) fitBarPanels(true);
  paint();
  if (focus === 'first') document.querySelector<HTMLElement>('.menu-panel .menu-item:not(:disabled)')?.focus();
  if (focus === 'toggle') document.querySelector<HTMLElement>('.menu-btn')?.focus();
}

/** Closes the menu (e.g. when another page replaces the current one). */
export const closeToolsMenu = (): void => setOpen(false);

/** `--head-h` = the bar's height: what floats or scrolls under it (messages, 尚未儲存 pill, today's card) starts there. */
let barSize: ResizeObserver | null = null;
function trackBar(root: HTMLElement): void {
  const bar = root.querySelector<HTMLElement>('header');
  const set = () => document.documentElement.style.setProperty('--head-h', `${bar?.offsetHeight ?? 0}px`);
  barSize?.disconnect();
  if (bar && typeof ResizeObserver !== 'undefined') {
    barSize = new ResizeObserver(set);
    barSize.observe(bar);
  }
  set();
}

function enhance(root: HTMLElement): void {
  let changed = false;
  const nav = navProvider();
  if (nav && !root.querySelector('header')) {
    // Inside an open sub-page's own container, so the page's next drawing replaces it.
    (root.querySelector(':scope > .page') ?? root).insertAdjacentHTML('afterbegin', MIN_BAR_HTML);
    changed = true;
  }
  for (const h of root.querySelectorAll<HTMLElement>('header')) {
    if (h.querySelector(':scope > .tools-menu')) continue;
    if (!nav && !h.querySelector('.roster-tools, [data-morph]')) continue;
    h.outerHTML = collapseHeaderTools(h.outerHTML, isOpen, nav);
    changed = true;
  }
  if (!changed) return;
  if (!root.querySelector('.tools-menu')) isOpen = false;
  trackBar(root);
  // The title bar got shorter / taller: let the grid fit run again.
  window.dispatchEvent(new Event('resize'));
}

/** Watches `root` (the #app container) and gives every title bar its final form. */
export function installToolsMenu(root: HTMLElement): void {
  new MutationObserver(() => enhance(root)).observe(root, { childList: true, subtree: true });
  enhance(root);
  // The bar moves with the page until it sticks: an open list follows.
  const follow = () => {
    if (document.querySelector('.menu-panel:not([hidden]), .ann-panel:not([hidden])')) fitBarPanels();
  };
  window.addEventListener('scroll', follow, { passive: true });
  window.addEventListener('resize', follow);

  document.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    if (t.closest('[data-menu-toggle]')) {
      setOpen(!isOpen, !isOpen ? 'first' : null);
      return;
    }
    if (!isOpen) return;
    // An action closes the menu after the page's own handler has run; a click anywhere else closes it too.
    if (t.closest('.menu-item') || !t.closest('.tools-menu')) setOpen(false);
  });

  document.addEventListener('keydown', (e) => {
    if (!isOpen) return;
    if (e.key === 'Escape') {
      setOpen(false, 'toggle');
      return;
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const items = [...document.querySelectorAll<HTMLElement>('.menu-panel .menu-item:not(:disabled)')];
    if (!items.length) return;
    e.preventDefault();
    const at = items.indexOf(document.activeElement as HTMLElement);
    const next = e.key === 'ArrowDown' ? (at + 1) % items.length : (at - 1 + items.length) % items.length;
    items[next].focus();
  });
}
