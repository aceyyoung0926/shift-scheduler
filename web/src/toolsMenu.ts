// One 「選單」 button at the top-left of the sticky title bar instead of a row of action buttons.
//
// Pages keep building their buttons exactly as before (`rosterToolsHtml`, `pageToolsHtml`, `userBadge()` with
// 變身 / 還原): same labels, order, gating, disabled states, attributes (their delegated click handlers keep
// working). Every title bar is passed through `collapseHeaderTools`, which moves those buttons into a dropdown panel
// behind the menu button. The panel is closed by default; a click on an action, a click outside or Esc closes it.
//
// The transform is a pure string function (unit tested under Node); `installToolsMenu` is the thin DOM glue.

const GROUP_RE = /<div class="roster-tools"[^>]*>([\s\S]*?)<\/div>/g;
const BUTTON_RE = /<button\b[\s\S]*?<\/button>/g;
const MORPH_RE = /<button\b[^>]*\bdata-morph\b[\s\S]*?<\/button>/;
const labelOf = (group: string): string => /aria-label="([^"]*)"/.exec(group)?.[1] ?? '';

/** Buttons that start a new sub-group (列印 / 下載, 排班操作) when something precedes them in the same group. */
const SUB_GROUP_START = /\bdata-(print|auto)\b/;

const asItem = (button: string): string => button.replace(/^<button\b/, '<button role="menuitem"').replace(/\bclass="/, 'class="menu-item ');

/**
 * `headerHtml` (one `<header>…</header>`) with its action buttons (every `.roster-tools` group, then 變身 / 還原)
 * moved into the menu. A header with no actions, or one that already has a menu, comes back unchanged
 * (no menu button on a page without actions).
 */
export function collapseHeaderTools(headerHtml: string, open = false): string {
  if (headerHtml.includes('tools-menu')) return headerHtml;
  const groups: { label: string; items: string[] }[] = [];
  let rest = headerHtml.replace(GROUP_RE, (whole, inner: string) => {
    const items = inner.match(BUTTON_RE) ?? [];
    if (items.length) groups.push({ label: labelOf(whole), items });
    return '';
  });
  const morph = MORPH_RE.exec(rest)?.[0];
  if (morph) {
    rest = rest.replace(morph, '');
    groups.push({ label: '身分', items: [morph] });
  }
  if (!groups.length) return headerHtml;

  const body = groups
    .map((g) => {
      const parts: string[] = [];
      let kind = '';
      g.items.forEach((b, i) => {
        const k = SUB_GROUP_START.exec(b)?.[1] ?? '';
        if (i > 0 && k && k !== kind) parts.push('<hr class="menu-sep" role="separator">');
        if (k) kind = k;
        parts.push(asItem(b));
      });
      return `<div class="menu-group" role="group" aria-label="${g.label}">${parts.join('')}</div>`;
    })
    .join('<hr class="menu-sep" role="separator">');
  const menu = `<div class="tools-menu${open ? ' open' : ''}"><button type="button" class="menu-btn" data-menu-toggle aria-haspopup="true" aria-expanded="${open}" aria-controls="tools-menu-panel" aria-label="選單"><span class="menu-icon" aria-hidden="true">☰</span><span class="menu-label">選單</span></button><div class="menu-panel" id="tools-menu-panel" role="menu" aria-label="選單"${open ? '' : ' hidden'}>${body}</div></div>`;
  return rest.replace(/^(<header\b[^>]*>)/, `$1${menu}`);
}

// ---- DOM glue ----

let isOpen = false;

function paint(): void {
  for (const m of document.querySelectorAll<HTMLElement>('.tools-menu')) {
    m.classList.toggle('open', isOpen);
    m.querySelector('.menu-btn')?.setAttribute('aria-expanded', String(isOpen));
    const panel = m.querySelector<HTMLElement>('.menu-panel');
    if (panel) panel.hidden = !isOpen;
  }
}

function setOpen(open: boolean, focus: 'first' | 'toggle' | null = null): void {
  isOpen = open;
  paint();
  if (focus === 'first') document.querySelector<HTMLElement>('.menu-panel .menu-item:not(:disabled)')?.focus();
  if (focus === 'toggle') document.querySelector<HTMLElement>('.menu-btn')?.focus();
}

/** Closes the menu (e.g. when another page replaces the current one). */
export const closeToolsMenu = (): void => setOpen(false);

function enhance(root: HTMLElement): void {
  let changed = false;
  for (const h of root.querySelectorAll<HTMLElement>('header')) {
    if (h.querySelector(':scope > .tools-menu') || !h.querySelector('.roster-tools, [data-morph]')) continue;
    h.outerHTML = collapseHeaderTools(h.outerHTML, isOpen);
    changed = true;
  }
  if (!changed) return;
  if (!root.querySelector('.tools-menu')) isOpen = false;
  // The title bar got shorter / taller: let the grid fit run again.
  window.dispatchEvent(new Event('resize'));
}

/** Watches `root` (the #app container) and collapses every title bar's actions into the menu. */
export function installToolsMenu(root: HTMLElement): void {
  new MutationObserver(() => enhance(root)).observe(root, { childList: true, subtree: true });
  enhance(root);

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
