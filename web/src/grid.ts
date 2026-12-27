import type { GridCell, GridRow, PeriodGrid } from '../../src/app/getPeriodGrid';
import { monthParity } from '../../src/domain/appearance';
import { OFF_NAME } from '../../src/domain/shiftOff';
import { shiftTitle } from './shiftTitle';
import { aliasOf, cellLook, countLabel, isOvertimeWork, isShiftClosed, legendItems, specialMark, wearsAnnual, wearsClosed, CLOSED_NAME, FULL_TAG, ROLE_NAME, LEAVE_HATCH, LEAVE_NAME, SPECIAL_TITLE, TBD_MARK, type LegendItem } from './rosterCell';

import { holidayNoteHtml } from './holidayNote';
import { ownerAwayRowHtml, ownerAwayTodayHtml } from './ownerAwayTag';
import { userBadge } from './ui';

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];
const mmdd = (iso: string) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** "12/22 15:30" in Taipei time. */
function taipeiShort(iso: string): string {
  const t = new Date(Date.parse(iso) + 8 * 3_600_000).toISOString();
  return `${mmdd(t.slice(0, 10))} ${t.slice(11, 16)}`;
}

/** Screen only: the printed sheet has no 額滿 rows. */
const FULL_LEGEND: LegendItem = { label: '藥師／助理那一組當天休假名額已滿（含待核准）', swatch: { char: FULL_TAG, cls: 'sw-full' } };

export interface GridOptions {
  /** Cells carry data-cell="shift|staffId|date" so the manager can tap them. */
  editable?: boolean;
  /** Cell to outline (the one being edited). */
  selected?: { shift: string; staffId: string; date: string } | null;
}

function cellHtml(c: GridCell, row: GridRow, shift: 'early' | 'late', colClass: string, attrs: string, selected: boolean, showManual: boolean, overtime: boolean, closed: boolean, tbd: boolean): string {
  const sel = (selected ? ' sel' : '') + (c.kind === 'on' || c.kind === 'off' ? (c.pending ? ` pend-${c.pending}` : '') : '');
  const look = cellLook(c, aliasOf(row), { showManual });
  if (look.kind === 'on') {
    const ring = look.ring ? ` ring-${look.ring}` : '';
    const notes: string[] = [row.name];
    if (overtime) notes.push('加班');
    if (closed) notes.push(CLOSED_NAME);
    if (c.kind === 'on' && c.makeup) notes.push('補班（預存時數，不算上班天數）');
    if (c.kind === 'on' && c.pending) notes.push('尚未儲存的變更');
    else if (c.kind === 'on' && c.manual && showManual) {
      notes.push(`手動調整 ${taipeiShort(c.manual.at)}${c.manual.originalName ? `，原本：${c.manual.originalName}` : ''}`);
    }
    return `<td class="${colClass} on ${shift}${overtime ? ' ot-work' : ''}${ring}${sel}" title="${esc(notes.join('；'))}"${attrs}>${esc(look.text)}</td>`;
  }
  if (look.kind === 'leave') return `<td class="${colClass} leave lv-${look.leave} hatch-${LEAVE_HATCH[look.leave]}${sel}" title="${LEAVE_NAME[look.leave]}${closed ? `；${CLOSED_NAME}` : ''}"${attrs}></td>`;
  if (look.kind === 'form') return `<td class="${colClass} leave lv-form${sel}" title="${esc(`${row.name}；${look.name}`)}"${attrs}>${look.text}</td>`;
  if (look.kind === 'unavailable') return `<td class="${colClass} unavailable${sel}" title="不排此班（${OFF_NAME[shift]}）${closed ? `；${CLOSED_NAME}` : ''}"${attrs}></td>`;
  if (tbd) return `<td class="${colClass} off${closed ? '' : ' tbd'}" title="${closed ? CLOSED_NAME : '班表未公佈'}"${attrs}>${closed ? '' : TBD_MARK}</td>`;
  return `<td class="${colClass} off${sel}"${attrs}${c.kind === 'off' && c.pending ? ' title="尚未儲存：原本的班已移走"' : closed ? ` title="${CLOSED_NAME}"` : ''}></td>`;
}

/** Legend row shared by the six-week grid and the manager's page. */
export function legendHtml(items: LegendItem[]): string {
  const sw = (w: NonNullable<LegendItem['swatch']>) => {
    // `cls` = a look the stylesheet owns (it follows the theme): no inline colour then.
    const cls = ['sw', w.cls ?? '', !w.cls && w.hatch && w.hatch !== 'none' ? `hatch-${w.hatch}` : '', w.ring ? 'ring' : ''].filter(Boolean).join(' ');
    const style = [w.fill && !w.cls ? `background-color:${w.fill}` : '', w.ring ? `outline-color:${w.ring}` : ''].filter(Boolean).join(';');
    return `<i class="${cls}"${style ? ` style="${style}"` : ''}>${w.char ?? ''}</i>`;
  };
  return `<p class="legend roster-legend">${items.map((i) => `<span class="lg">${i.swatch ? sw(i.swatch) : ''}${esc(i.label)}</span>`).join('')}</p>`;
}

/** The early and late tables of a period (no header). */
export function gridTableHtml(grid: PeriodGrid, opts: GridOptions = {}): string {
  const colClass = grid.dates.map((d) =>
    [d.weekday >= 5 ? 'we' : '', d.weekday === 0 ? 'wk' : '', d.isToday ? 'today' : ''].join(' ').trim(),
  );

  // One row per fact (日期 / 週 / 特殊日): the date, the weekday and the tag never share a cell.
  // Only the 日期 row carries the month colour; 週 / 特殊日 are neutral (no weekend tint on header cells).
  const noWe = (i: number) => colClass[i].replace(/\bwe\b/, '').trim();
  const mo = (d: PeriodGrid['dates'][number]) => `mo-${monthParity(d.date)}`;
  const hasSpecial = grid.dates.some((d) => d.special);
  // Unpublished periods: which days have no leave place left, one row per role.
  const fullRow = (role: 'pharmacist' | 'assistant') => `
    <tr class="hd hd-full"><th class="name">${ROLE_NAME[role]}</th>${grid.dates
      .map((d, i) => `<th class="${noWe(i)}">${d.full?.[role] ? `<span class="full-tag" title="${mmdd(d.date)} ${ROLE_NAME[role]}休假名額已滿">${FULL_TAG}</span>` : ''}</th>`)
      .join('')}</tr>`;
  const head = `
    <tr class="hd hd-date"><th class="name">日期</th>${grid.dates
      .map((d, i) => `<th class="${`${noWe(i)} ${mo(d)}`.trim()}">${i === 0 || d.date.endsWith('-01') ? mmdd(d.date) : Number(d.date.slice(8, 10))}</th>`)
      .join('')}</tr>
    <tr class="hd hd-wday"><th class="name">週</th>${grid.dates
      .map((d, i) => `<th class="${noWe(i)}">${WEEKDAYS[d.weekday]}</th>`)
      .join('')}</tr>${
      hasSpecial
        ? `
    <tr class="hd hd-sp"><th class="name">特殊日</th>${grid.dates
      .map((d, i) => {
        const sp = d.special;
        const tag = sp
          ? `<span class="sp sp-${sp.kind}" title="${esc(SPECIAL_TITLE[sp.kind] + (sp.note ? `：${sp.note}` : ''))}">${esc(specialMark(sp))}</span>`
          : '';
        return `<th class="${noWe(i)}">${tag}</th>`;
      })
      .join('')}</tr>`
        : ''
    }`;
  // Whole-day leave, so once is enough: under the dates of the upper table (twice would not fit one screen).
  const fullRows = grid.dates.some((d) => d.full) ? (['pharmacist', 'assistant'] as const).map(fullRow).join('') : '';

  const awayRow = ownerAwayRowHtml(grid.dates, noWe); // upper table only, for the same reason

  const sections = grid.shifts
    .map((s, si) => {
      const rows = s.rows
        .map(
          (r) => `<tr class="${r.role}${r.isMe ? ' me' : ''}">
            <th class="name">${esc(r.name)}</th>
            ${r.cells
              .map((c, i) => {
                const date = grid.dates[i].date;
                const closed = isShiftClosed(grid.dates[i], s.shift);
                // Nobody can be put on a closed shift; somebody already there can still be tapped (to be removed).
                const attrs = opts.editable ? ` data-cell="${s.shift}|${r.staffId}|${date}"${closed && c.kind !== 'on' ? ' aria-disabled="true"' : ''}` : '';
                const sel = opts.selected?.shift === s.shift && opts.selected.staffId === r.staffId && opts.selected.date === date;
                return cellHtml(c, r, s.shift, `${colClass[i]}${wearsAnnual(grid.dates[i], c) ? ' ot-day' : ''}${wearsClosed(grid.dates[i], s.shift, c) ? ' shift-closed' : ''}`.trim(), attrs, !!sel, !!opts.editable, isOvertimeWork(grid.dates[i], c), closed, !!grid.unpublished);
              })
              .join('')}
          </tr>`,
        )
        .join('');
      const counts = grid.unpublished ? '' : `<tr class="count"><th class="name">人數</th>${s.counts
        .map((c, i) => {
          const { text, flag } = countLabel(s, i);
          const min = s.mins?.[i];
          const title = flag ? ` title="${c.pharmacist}+${c.assistant}${min ? `（最少 ${min.pharmacist}+${min.assistant}）` : ''}"` : '';
          const at = opts.editable ? ` data-count="${s.shift}|${grid.dates[i].date}"` : '';
          return `<td class="${colClass[i]}${flag ? ' short' : ''}"${title}${at}>${text}</td>`;
        })
        .join('')}</tr>`;
      return `<tbody class="${s.shift}">
          <tr class="section"><th class="name" colspan="${grid.dates.length + 1}">${shiftTitle(s.shift, s.times)}</th></tr>
          ${head}${si === 0 ? awayRow + fullRows : ''}${rows}${counts}
        </tbody>`;
    })
    .join('');

  return `<div class="grid-wrap fit"><table class="grid${opts.editable ? ' editable' : ''}">${sections}</table></div>`;
}

/** Six-week grid for wide screens: early table on top, late table below. `today` = this device's date in Taipei. */
export function gridHtml(grid: PeriodGrid, tools = '', today = ''): string {
  const idx = grid.periods.findIndex((p) => p.id === grid.period.id);
  const prev = grid.periods[idx - 1];
  const next = grid.periods[idx + 1];
  return `
    <header>
      <button class="nav" ${prev ? `data-period="${prev.id}"` : 'disabled'} aria-label="上一期">◀</button>
      <div class="title"><h1>${mmdd(grid.period.startDate)} – ${mmdd(grid.period.endDate)}</h1><small>${grid.unpublished ? '班表尚未公佈' : '六週班表'}</small></div>
      ${tools}
      ${userBadge()}
      <button class="nav" ${next ? `data-period="${next.id}"` : 'disabled'} aria-label="下一期">▶</button>
    </header>
    ${grid.unpublished ? `<p class="week-notice">${esc(grid.unpublished.text)}。目前只看得到已登記的預排休。</p>` : ''}
    ${ownerAwayTodayHtml(grid, today)}
    ${gridTableHtml(grid)}
    ${holidayNoteHtml(grid.dates)}
    ${legendHtml([...(grid.dates.some((d) => d.full) ? [FULL_LEGEND] : []), ...legendItems(grid, { showManual: false })])}`;
}
