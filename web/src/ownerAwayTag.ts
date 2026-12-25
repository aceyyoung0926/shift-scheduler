// 主管不在 on the rosters everybody opens: the phone's day cards and the six-week grid. Date and time only.
// Pure HTML builders, so Vitest can check them. Printed sheets and downloaded images are built elsewhere, without it.

import { awaySpan, type AwaySpan } from '../../src/app/ownerAway';
import type { PeriodGrid } from '../../src/app/getPeriodGrid';

const NAME = '主管不在';

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** "整天" or "09:00–12:00、14:00–17:30". */
export const spansText = (spans: AwaySpan[]): string => spans.map(awaySpan).join('、');

/** The line under a day's date on the phone ('' = not out, or an older server). */
export function ownerAwayDayHtml(spans: AwaySpan[] | undefined): string {
  return spans?.length ? `<p class="owner-away">${NAME}　${esc(spansText(spans))}</p>` : '';
}

/** The line under the title of the six-week grid when the 主管 is out today ('' for a copy stored on another day). */
export function ownerAwayTodayHtml(grid: PeriodGrid, today: string): string {
  const a = grid.ownerAwayToday;
  return a && a.date === today && a.spans.length ? `<p class="owner-away home">今天${NAME}　${esc(spansText(a.spans))}</p>` : '';
}

/** The row under the dates of the six-week grid; '' when no day of the period has it. Start and end stand on two lines. */
export function ownerAwayRowHtml(dates: PeriodGrid['dates'], colClass: (i: number) => string): string {
  if (!dates.some((d) => d.ownerAway?.length)) return '';
  const cell = (d: PeriodGrid['dates'][number]) =>
    d.ownerAway?.length
      ? `<span class="away" title="${NAME}　${esc(spansText(d.ownerAway))}">${d.ownerAway.map((a) => (a.from && a.to ? `<span>${esc(a.from)}<br>${esc(a.to)}</span>` : '<span>整天</span>')).join('')}</span>`
      : '';
  return `
    <tr class="hd hd-away"><th class="name">主管<wbr>不在</th>${dates.map((d, i) => `<th class="${colClass(i)}">${cell(d)}</th>`).join('')}</tr>`;
}
