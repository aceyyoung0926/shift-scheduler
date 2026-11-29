import type { PeriodGrid } from '../../src/app/getPeriodGrid';
import { statsTableHtml } from './stats';
import { toTop, userBadge } from './ui';

const mmdd = (iso: string) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** Loads a period (undefined = current); `note` explains a cached copy shown offline. */
export type StatsLoader = (periodId: string | undefined) => Promise<{ grid: PeriodGrid; note: string }>;

/** Portrait phones: the per-period stats on a page of their own. */
export function showStatsPage(app: HTMLElement, load: StatsLoader, done: () => void): { refresh: () => Promise<void> } {
  let periodId: string | undefined;
  let shown: PeriodGrid | null = null;

  function render(grid: PeriodGrid, note: string): void {
    shown = grid;
    const idx = grid.periods.findIndex((p) => p.id === grid.period.id);
    const prev = grid.periods[idx - 1];
    const next = grid.periods[idx + 1];
    app.innerHTML = `
      <header><button class="nav" data-back aria-label="返回">✕</button>
        <button class="nav" ${prev ? `data-goto="${prev.id}"` : 'disabled'} aria-label="上一期">◀</button>
        <div class="title"><h1>${mmdd(grid.period.startDate)} – ${mmdd(grid.period.endDate)}</h1><small>每期統計</small></div>
        ${userBadge()}
        <button class="nav" ${next ? `data-goto="${next.id}"` : 'disabled'} aria-label="下一期">▶</button></header>
      ${note ? `<p class="offline-note">${esc(note)}</p>` : ''}
      ${statsTableHtml(grid)}`;
  }

  async function reload(top: boolean): Promise<void> {
    try {
      const { grid, note } = await load(periodId);
      render(grid, note);
      if (top) toTop();
    } catch (err) {
      const message = esc((err as Error).message);
      if (shown) {
        // Keep the period on screen; say why the other one did not open.
        periodId = shown.period.id;
        const slot = app.querySelector('header');
        slot?.insertAdjacentHTML('afterend', `<p class="offline-note">${message}</p>`);
        return;
      }
      app.innerHTML = `<div class="center"><p class="error">${message}</p><button class="primary" data-back>返回</button></div>`;
    }
  }

  const onClick = (e: Event) => {
    const t = e.target as HTMLElement;
    if (t.hasAttribute('data-back')) {
      app.removeEventListener('click', onClick);
      done();
    } else if (t.dataset.goto) {
      periodId = t.dataset.goto;
      void reload(true);
    }
  };
  app.addEventListener('click', onClick);

  app.innerHTML = '<div class="center"><p>讀取中…</p></div>';
  void reload(true);
  return { refresh: () => reload(false) };
}
