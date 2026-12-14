// Shared "fit the roster grid to the window" helper (wide screens: main grid, manager roster page).
//
// Rule (owner, 2026-12-14): a large roster grid fits entirely inside one screen at the
// owner's display (CSS viewport about 1536x864) so nothing needs scrolling. Only when the
// window is smaller than the grid can stay legible does it keep its natural size and scroll
// (phones, small windows). The pure functions below carry the numbers (unit tested); the DOM
// part sets CSS variables on the wrapper, which style.css turns into cell sizes.

/** Natural (unfitted) sizes, in px; must match the fallbacks in style.css. */
export const NATURAL = { row: 26, col: 34, name: 64, font: 12.8 } as const;

export interface FitLimits {
  /** Smallest row height that is still legible (px). */
  minRow: number;
  /** Largest row height used to fill spare room (px). */
  maxRow: number;
  /** Smallest date-column width (px). */
  minCol: number;
}

/** Mouse / desktop limits; touch screens keep bigger tap targets. */
export const LIMITS: FitLimits = { minRow: 19, maxRow: 30, minCol: 28 };
export const TOUCH_LIMITS: FitLimits = { minRow: 24, maxRow: 30, minCol: 28 };

/**
 * The tallest row height (integer px, within limits) at which the table still fits `room`.
 * `measure(h)` returns the table height when every body row is `h` px. Null = cannot fit
 * even at the smallest legible row (the caller keeps the natural size and the page scrolls).
 */
export function pickRowHeight(room: number, measure: (h: number) => number, limits: FitLimits = LIMITS): number | null {
  if (measure(limits.minRow) > room) return null;
  let lo = limits.minRow; // fits
  let hi = limits.maxRow; // may not fit
  if (measure(hi) <= room) return hi;
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (measure(mid) <= room) lo = mid;
    else hi = mid;
  }
  return lo;
}

/**
 * Width of one date column so name + `cols` columns exactly fill `width`. Never narrower than
 * minCol (the grid then scrolls sideways); null = the natural width already fills or exceeds
 * it, so nothing to shrink.
 */
export function pickColWidth(width: number, cols: number, name: number = NATURAL.name, limits: FitLimits = LIMITS): number | null {
  if (cols <= 0) return null;
  const col = Math.floor((width - name) / cols);
  if (col >= NATURAL.col) return null;
  return Math.max(limits.minCol, col);
}

/** Text size for a row height: 12.8 px at the natural row, down to 11 px at the smallest. */
export function fontForRow(row: number): number {
  return Math.round(Math.min(NATURAL.font, Math.max(11, row * 0.5)) * 10) / 10;
}

/** Room (px) for the table: from `top` (its page position) to the bottom edge, minus a gap. */
export function roomBelow(viewportH: number, top: number, gap = 12): number {
  return Math.max(0, viewportH - top - gap);
}

const isTouch = () => !!window.matchMedia?.('(pointer: coarse)').matches;

/** Smallest text size the width fit may go to before the grid scrolls sideways instead. */
const MIN_FONT = 10;

/**
 * Sizes the roster table inside `wrap` (a `.grid-wrap.fit` around one `.grid`) to the window.
 *
 * Width: shrinks the date columns and, when the date headers are still wider than the columns,
 * the text, until all columns fit the wrapper (never below MIN_FONT); a window too narrow even
 * for that keeps the natural widths and its sideways scroll.
 * Height: first try to fit from where the grid starts at scroll 0 (so the whole grid is on the
 * first screen). If that would make rows too small, fit from just under the sticky title bar
 * (the grid then fits once scrolled into place; `scroll-margin-top` is set for that). If even
 * that is too small, keep the natural size and let the page scroll.
 * Skips the work when nothing it depends on moved since the last call on this wrapper.
 */
export function fitRosterGrid(wrap: HTMLElement | null, header: HTMLElement | null): void {
  const table = wrap?.querySelector<HTMLElement>('.grid');
  if (!wrap || !table) return;
  const barH = header?.offsetHeight ?? 0;
  const top = wrap.getBoundingClientRect().top + window.scrollY;
  const key = [window.innerWidth, window.innerHeight, Math.round(top), barH].join('|');
  if (wrap.dataset.fitKey === key) return;
  wrap.dataset.fitKey = key;

  const limits = isTouch() ? TOUCH_LIMITS : LIMITS;
  ['--fit-row', '--fit-font', '--fit-hfont', '--fit-col', '--fit-section-pad', 'scroll-margin-top'].forEach((k) => wrap.style.removeProperty(k));

  // Width. The head row (2nd row of the first section) tells how many date columns there are.
  const cols = table.querySelectorAll('tbody:first-of-type tr:nth-of-type(2) th:not(.name)').length;
  const col = pickColWidth(wrap.clientWidth, cols, NATURAL.name, limits);
  if (col !== null) wrap.style.setProperty('--fit-col', `${col}px`);
  let widthFont: number = NATURAL.font;
  let widthFits = true;
  // Only the date headers are wide; the cells keep the text size of their row.
  wrap.style.setProperty('--fit-hfont', `${widthFont}px`);
  while (wrap.scrollWidth > wrap.clientWidth + 1 && widthFont > MIN_FONT) {
    widthFont -= 0.5;
    wrap.style.setProperty('--fit-hfont', `${widthFont}px`);
  }

  // Does not fit even at the smallest text: keep the natural widths and the sideways scroll.
  if (wrap.scrollWidth > wrap.clientWidth + 1) {
    ['--fit-col', '--fit-hfont'].forEach((k) => wrap.style.removeProperty(k));
    widthFont = NATURAL.font;
    widthFits = false;
  }

  // Height.
  const apply = (h: number) => {
    wrap.style.setProperty('--fit-row', `${h}px`);
    wrap.style.setProperty('--fit-font', `${fontForRow(h)}px`);
    wrap.style.setProperty('--fit-hfont', `${Math.min(widthFont, fontForRow(h))}px`);
    wrap.style.setProperty('--fit-section-pad', `${h >= NATURAL.row ? 12 : Math.max(3, h - 16)}px`);
  };
  const measure = (h: number) => {
    apply(h);
    return table.getBoundingClientRect().height;
  };
  let h = pickRowHeight(roomBelow(window.innerHeight, top), measure, limits);
  if (h === null) {
    h = pickRowHeight(roomBelow(window.innerHeight, barH + 12), measure, limits);
    if (h !== null) wrap.style.setProperty('scroll-margin-top', `${barH + 12}px`);
  }
  if (h === null) {
    ['--fit-row', '--fit-font', '--fit-section-pad', '--fit-hfont'].forEach((k) => wrap.style.removeProperty(k));
    if (widthFits && widthFont < NATURAL.font) wrap.style.setProperty('--fit-hfont', `${widthFont}px`);
  } else apply(h);
}

/**
 * Re-runs `fit` when the window resizes / rotates, and when `watch` (the page container) changes
 * size, e.g. the banners above the grid arrive late and push it down. rAF-throttled; `fit` itself
 * ignores calls where nothing moved. Returns the unsubscribe.
 */
export function onViewportChange(fit: () => void, watch?: Element | null): () => void {
  let raf = 0;
  const handler = () => {
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(fit);
  };
  window.addEventListener('resize', handler);
  const ro = watch && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(handler) : null;
  if (watch) ro?.observe(watch);
  return () => {
    cancelAnimationFrame(raf);
    window.removeEventListener('resize', handler);
    ro?.disconnect();
  };
}
