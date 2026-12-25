// Light / dark mode, chosen per device with a small button next to the signed-in name.
//
// - Default = dark (owner's wish, 2026-12-21). The system setting (prefers-color-scheme) is NOT followed.
// - The choice is kept in localStorage under THEME_KEY, so every phone remembers its own.
// - web/index.html runs an inline copy of `themeFromStored` before the first paint (no white flash); this module
//   keeps the attribute in sync afterwards and draws the toggle buttons.
// - CSS: dark rules are scoped to `:root:not([data-ui-theme="light"])` inside `@media not print`, so print and the
//   downloaded images (drawn on canvas with the light palette) are unaffected.

export type Theme = 'light' | 'dark';

/** localStorage key (one per device). */
export const THEME_KEY = 'ui-theme';
/** Attribute on <html>. Not `data-theme`: the 顏色與格線設定 page uses that for its preview chips. */
export const THEME_ATTR = 'data-ui-theme';

/** The stored value as a theme: anything but 'light' (nothing stored, garbage) is dark. */
export const themeFromStored = (v: string | null | undefined): Theme => (v === 'light' ? 'light' : 'dark');

export const otherTheme = (t: Theme): Theme => (t === 'dark' ? 'light' : 'dark');

/** The button: shows the mode it switches TO (☀︎ in dark mode, ☾ in light mode). */
export function themeToggleHtml(t: Theme, extraClass = ''): string {
  const to = otherTheme(t) === 'light' ? '淺色' : '深色';
  const icon = t === 'dark' ? '☀︎' : '☾';
  return `<button type="button" class="theme-toggle${extraClass ? ` ${extraClass}` : ''}" data-theme-toggle aria-label="切換淺色／深色（目前${t === 'dark' ? '深色' : '淺色'}）" title="切換成${to}模式">${icon}</button>`;
}

/**
 * `headerHtml` (one `<header>…</header>`) with the toggle placed right of the name badge (`.who`), or in place of
 * the empty `.nav-space`, or at the end of the bar. Unchanged when it already has one.
 */
export function withThemeToggle(headerHtml: string, t: Theme): string {
  if (headerHtml.includes('data-theme-toggle')) return headerHtml;
  const btn = themeToggleHtml(t);
  const who = /<span class="who"[^>]*>[\s\S]*?<\/span>/.exec(headerHtml);
  if (who) return headerHtml.slice(0, who.index + who[0].length) + btn + headerHtml.slice(who.index + who[0].length);
  if (headerHtml.includes('<span class="nav-space"></span>')) return headerHtml.replace('<span class="nav-space"></span>', btn);
  return headerHtml.replace(/<\/header>\s*$/, `${btn}</header>`);
}

// ---- DOM glue ----

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null; // private mode / blocked storage: dark, not remembered
  }
}

export function currentTheme(): Theme {
  return themeFromStored(document.documentElement.getAttribute(THEME_ATTR) ?? storage()?.getItem(THEME_KEY));
}

/** Sets the attribute (CSS follows), the browser's form-control scheme, and the toggles' labels. */
export function applyTheme(t: Theme): void {
  const root = document.documentElement;
  root.setAttribute(THEME_ATTR, t);
  root.style.colorScheme = t;
  for (const b of document.querySelectorAll<HTMLElement>('[data-theme-toggle]')) {
    b.outerHTML = themeToggleHtml(t, b.classList.contains('theme-fab') ? 'theme-fab' : '');
  }
}

export function setTheme(t: Theme): void {
  try {
    storage()?.setItem(THEME_KEY, t);
  } catch {
    // quota / blocked: still switch for this visit
  }
  applyTheme(t);
}

function enhance(root: HTMLElement): void {
  const t = currentTheme();
  // Same spots as `withThemeToggle`, but inserted in place: pages keep references to their header element.
  for (const h of root.querySelectorAll<HTMLElement>('header')) {
    if (h.querySelector('[data-theme-toggle]')) continue;
    const who = h.querySelector(':scope > .who');
    const space = h.querySelector(':scope > .nav-space');
    if (who) who.insertAdjacentHTML('afterend', themeToggleHtml(t));
    else if (space) space.outerHTML = themeToggleHtml(t);
    else h.insertAdjacentHTML('beforeend', themeToggleHtml(t));
  }
}

/** Watches `root` (#app): every title bar gets the toggle; pages without one (sign-in, errors) get a corner button. */
export function installThemeToggle(root: HTMLElement): void {
  applyTheme(themeFromStored(storage()?.getItem(THEME_KEY)));
  new MutationObserver(() => enhance(root)).observe(root, { childList: true, subtree: true });
  enhance(root);
  document.body.insertAdjacentHTML('beforeend', themeToggleHtml(currentTheme(), 'theme-fab'));
  document.addEventListener('click', (e) => {
    if ((e.target as HTMLElement).closest('[data-theme-toggle]')) setTheme(otherTheme(currentTheme()));
  });
  // Another tab of the app switched: follow it.
  window.addEventListener('storage', (e) => {
    if (e.key === THEME_KEY) applyTheme(themeFromStored(e.newValue));
  });
  // Back from 常見問題 with the page kept alive by the browser: no script ran and no event told it about a switch there.
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) applyTheme(themeFromStored(storage()?.getItem(THEME_KEY)));
  });
}
