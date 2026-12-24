import type { PeriodGrid } from '../../src/app/getPeriodGrid';
import { statsTableHtml } from './stats';
import { type PageHandle } from './refreshPage';
import { NO_MEMORY, type PageMemory } from './routeMemory';
import { toTop, userBadge } from './ui';

const mmdd = (iso: string) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** Loads a period (undefined = current); `note` explains a cached copy shown offline. */
export type StatsLoader = (periodId: string | undefined) => Promise<{ grid: PeriodGrid; note: string }>;

/** Portrait phones: the per-period stats on a page of their own. */
export function showStatsPage(app: HTMLElement, load: StatsLoader, done: () => void, mem: PageMemory = NO_MEMORY): PageHandle {
  let periodId: string | undefined = mem.initial.period;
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
      ${grid.unpublished ? `<p class="week-notice">${esc(grid.unpublished.text)}</p>` : ''}
      ${statsTableHtml(grid)}`;
  }

  /** Draws what `load` gives; the returned note says when it is this device's copy. */
  async function show(asked: string | undefined): Promise<string> {
    const { grid, note } = await load(asked);
    if (asked !== periodId) return ''; // another period was chosen meanwhile
    periodId = asked && grid.period.id;
    mem.save({ period: periodId });
    render(grid, note);
    return note;
  }

  async function reload(top: boolean): Promise<void> {
    try {
      await show(periodId);
      if (top) toTop();
    } catch (err) {
      if (!shown && periodId) {
        periodId = undefined; // the remembered period is gone: the current one instead
        return reload(top);
      }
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
  return {
    refresh: async () => {
      const note = await show(periodId);
      return note ? `讀不到新資料，先顯示這台裝置上存的（${note}）` : undefined;
    },
  };
}
