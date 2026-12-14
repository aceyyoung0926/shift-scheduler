import type { GridCell, PeriodGrid } from '../../src/app/getPeriodGrid';
import { shiftTitle } from './shiftTitle';
import type { LeaveType, SpecialDayKind } from '../../src/domain/types';

import { userBadge } from './ui';

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];
const LEAVE_LABEL: Record<LeaveType, string> = { designated: '休', special: '特', annual: '年' };
const LEAVE_TITLE: Record<LeaveType, string> = { designated: '指定休假', special: '特休', annual: '年假' };
/** Tag under the weekday for special days. */
const SPECIAL_TAG: Record<SpecialDayKind, string> = { holiday: '假', earlyOnly: '早', overtime: '加' };
const SPECIAL_TITLE: Record<SpecialDayKind, string> = { holiday: '國定假日', earlyOnly: '只開早班', overtime: '加班日' };

const mmdd = (iso: string) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** "12/22 15:30" in Taipei time. */
function taipeiShort(iso: string): string {
  const t = new Date(Date.parse(iso) + 8 * 3_600_000).toISOString();
  return `${mmdd(t.slice(0, 10))} ${t.slice(11, 16)}`;
}

export interface GridOptions {
  /** Cells carry data-cell="shift|staffId|date" so the manager can tap them. */
  editable?: boolean;
  /** Cell to outline (the one being edited). */
  selected?: { shift: string; staffId: string; date: string } | null;
}

function cellHtml(c: GridCell, shift: 'early' | 'late', colClass: string, attrs: string, selected: boolean): string {
  const sel = selected ? ' sel' : '';
  if (c.kind === 'on') {
    if (c.makeup) return `<td class="${colClass} on ${shift} makeup${sel}" title="補班（預存時數，不算上班天數）"${attrs}>補</td>`;
    if (c.manual) {
      const title = `手動調整 ${taipeiShort(c.manual.at)}${c.manual.originalName ? `，原本：${c.manual.originalName}` : ''}`;
      return `<td class="${colClass} on ${shift} manual${sel}" title="${esc(title)}"${attrs}>●</td>`;
    }
    return `<td class="${colClass} on ${shift}${sel}"${attrs}>●</td>`;
  }
  if (c.kind === 'leave') {
    const label = c.leaveType ? LEAVE_LABEL[c.leaveType] : '休';
    const title = c.leaveType ? LEAVE_TITLE[c.leaveType] : '休';
    return `<td class="${colClass} leave${sel}" title="${title}"${attrs}>${label}</td>`;
  }
  if (c.kind === 'unavailable') return `<td class="${colClass} unavailable${sel}" title="不排此班"${attrs}>×</td>`;
  return `<td class="${colClass}${sel}"${attrs}></td>`;
}

/** The early and late tables of a period (no header). */
export function gridTableHtml(grid: PeriodGrid, opts: GridOptions = {}): string {
  const colClass = grid.dates.map((d) =>
    [d.weekday >= 5 ? 'we' : '', d.weekday === 0 ? 'wk' : '', d.isToday ? 'today' : ''].join(' ').trim(),
  );

  const head = `
    <tr><th class="name"></th>${grid.dates
      .map((d, i) => {
        const sp = d.special;
        const tag = sp
          ? ` <span class="sp sp-${sp.kind}" title="${esc(SPECIAL_TITLE[sp.kind] + (sp.note ? `：${sp.note}` : ''))}">${SPECIAL_TAG[sp.kind]}</span>`
          : '';
        return `<th class="${colClass[i]}">${mmdd(d.date)}<br><small>${WEEKDAYS[d.weekday]}</small>${tag}</th>`;
      })
      .join('')}</tr>`;

  const sections = grid.shifts
    .map((s) => {
      const rows = s.rows
        .map(
          (r) => `<tr class="${r.role}${r.isMe ? ' me' : ''}">
            <th class="name">${esc(r.name)}</th>
            ${r.cells
              .map((c, i) => {
                const date = grid.dates[i].date;
                const attrs = opts.editable ? ` data-cell="${s.shift}|${r.staffId}|${date}"` : '';
                const sel = opts.selected?.shift === s.shift && opts.selected.staffId === r.staffId && opts.selected.date === date;
                return cellHtml(c, s.shift, colClass[i], attrs, !!sel);
              })
              .join('')}
          </tr>`,
        )
        .join('');
      const counts = `<tr class="count"><th class="name">人數</th>${s.counts
        .map((c, i) => {
          const min = s.mins?.[i];
          const short = min && (c.pharmacist < min.pharmacist || c.assistant < min.assistant);
          return `<td class="${colClass[i]}${short ? ' short' : ''}"${short ? ` title="最少 ${min.pharmacist}+${min.assistant}"` : ''}>${c.pharmacist}+${c.assistant}</td>`;
        })
        .join('')}</tr>`;
      return `<tbody class="${s.shift}">
          <tr class="section"><th class="name" colspan="${grid.dates.length + 1}">${shiftTitle(s.shift, s.times)}</th></tr>
          ${head}${rows}${counts}
        </tbody>`;
    })
    .join('');

  return `<div class="grid-wrap fit"><table class="grid${opts.editable ? ' editable' : ''}">${sections}</table></div>`;
}

/** Six-week grid for wide screens: early table on top, late table below. */
export function gridHtml(grid: PeriodGrid): string {
  const idx = grid.periods.findIndex((p) => p.id === grid.period.id);
  const prev = grid.periods[idx - 1];
  const next = grid.periods[idx + 1];
  return `
    <header>
      <button class="nav" ${prev ? `data-period="${prev.id}"` : 'disabled'} aria-label="上一期">◀</button>
      <div class="title"><h1>${mmdd(grid.period.startDate)} – ${mmdd(grid.period.endDate)}</h1><small>六週班表</small></div>
      ${userBadge()}
      <button class="nav" ${next ? `data-period="${next.id}"` : 'disabled'} aria-label="下一期">▶</button>
    </header>
    ${gridTableHtml(grid)}
    <p class="legend">● 上班　補 補班　休 休假　特 特休　年 年假　× 不排此班　人數＝藥師+助理　假 國定假日　早 只開早班　加 加班日</p>`;
}
