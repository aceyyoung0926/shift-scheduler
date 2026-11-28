import type { GridCell, PeriodGrid } from '../../src/app/getPeriodGrid';
import type { LeaveType } from '../../src/domain/types';

import { userBadge } from './ui';

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];
const LEAVE_LABEL: Record<LeaveType, string> = { designated: '休', special: '特', annual: '年' };
const SHIFT_TITLE = { early: '早班 07:30–16:30', late: '晚班 15:00–23:00' } as const;

const mmdd = (iso: string) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function cellHtml(c: GridCell, shift: 'early' | 'late', colClass: string): string {
  if (c.kind === 'on') return `<td class="${colClass} on ${shift}">●</td>`;
  if (c.kind === 'leave') {
    const label = c.leaveType ? LEAVE_LABEL[c.leaveType] : '休';
    const title = c.leaveType ? { designated: '指定休假', special: '特休', annual: '年假' }[c.leaveType] : '休';
    return `<td class="${colClass} leave" title="${title}">${label}</td>`;
  }
  if (c.kind === 'unavailable') return `<td class="${colClass} unavailable" title="不排此班">×</td>`;
  return `<td class="${colClass}"></td>`;
}

/** Six-week grid for wide screens: early table on top, late table below. */
export function gridHtml(grid: PeriodGrid): string {
  const colClass = grid.dates.map((d) =>
    [d.weekday >= 5 ? 'we' : '', d.weekday === 0 ? 'wk' : '', d.isToday ? 'today' : ''].join(' ').trim(),
  );

  const head = `
    <tr><th class="name"></th>${grid.dates
      .map((d, i) => `<th class="${colClass[i]}">${mmdd(d.date)}<br><small>${WEEKDAYS[d.weekday]}</small></th>`)
      .join('')}</tr>`;

  const sections = grid.shifts
    .map((s) => {
      const rows = s.rows
        .map(
          (r) => `<tr class="${r.role}${r.isMe ? ' me' : ''}">
            <th class="name">${esc(r.name)}</th>
            ${r.cells.map((c, i) => cellHtml(c, s.shift, colClass[i])).join('')}
          </tr>`,
        )
        .join('');
      const counts = `<tr class="count"><th class="name">人數</th>${s.counts
        .map((c, i) => `<td class="${colClass[i]}">${c.pharmacist}+${c.assistant}</td>`)
        .join('')}</tr>`;
      return `<tbody class="${s.shift}">
          <tr class="section"><th class="name" colspan="${grid.dates.length + 1}">${SHIFT_TITLE[s.shift]}</th></tr>
          ${head}${rows}${counts}
        </tbody>`;
    })
    .join('');

  const idx = grid.periods.findIndex((p) => p.id === grid.period.id);
  const prev = grid.periods[idx - 1];
  const next = grid.periods[idx + 1];
  return `
    <header>
      <button class="nav" ${prev ? `data-period="${prev.id}"` : 'disabled'} aria-label="上一期">◀</button>
      <div class="title"><h1>${mmdd(grid.period.startDate)} – ${mmdd(grid.period.endDate)}</h1><small>六週班表</small></div>
      <button class="nav" ${next ? `data-period="${next.id}"` : 'disabled'} aria-label="下一期">▶</button>
      ${userBadge()}
    </header>
    <div class="grid-wrap"><table class="grid">${sections}</table></div>
    <p class="legend">● 上班　休 休假　特 特休　年 年假　× 不排此班　人數＝藥師+助理</p>`;
}
