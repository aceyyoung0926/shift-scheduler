import type { PeriodGrid } from '../../src/app/getPeriodGrid';
import type { WeekStat } from '../../src/app/periodStats';
import { preLeaveOver } from './leavePalette';

const mmdd = (iso: string) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function weekCell(w: WeekStat): string {
  const cls = w.mark === 'low' ? ' low' : w.mark === 'high' ? ' high' : '';
  const title = `目標 ${w.target} 天` + (w.mark === 'low' ? '，未達目標' : w.mark === 'high' ? '，已達每週上限' : '');
  return `<td class="num${cls}" title="${title}">${w.days}</td>`;
}

/** 正規／目標: regular days against the 每期上班天數 target (red = fewer, orange = more); just the days for an old cached copy. */
function targetCell(r: PeriodGrid['stats']['rows'][number]): string {
  if (r.targetDays == null) return '<td class="num">–</td>';
  const cls = r.totalMark === 'low' ? ' low' : r.totalMark === 'high' ? ' high' : '';
  const title = r.totalMark === 'low' ? '少於本期應上天數' : r.totalMark === 'high' ? '多於本期應上天數' : '';
  return `<td class="num${cls}" title="${title}">${r.regularDays}／${r.targetDays}</td>`;
}

/** 預排休 / 特休 / 年假 days of the period, one column each (the three never overlap); `over` = red (預排休 + 特休 above the cap). */
function kindCell(n: number | undefined, over = false): string {
  return over ? `<td class="num over" title="預排休＋特休超過 6 天">${n ?? '–'}</td>` : `<td class="num">${n ?? '–'}</td>`;
}

const leaveOver = (r: PeriodGrid['stats']['rows'][number]): boolean => preLeaveOver(r.leaveByKind?.designated, r.leaveByKind?.special);

/** The per-period fairness table: one row per person, the same for everyone. */
export function statsTableHtml(grid: PeriodGrid): string {
  // A copy cached on this device before the stats existed has none.
  if (!grid.stats) return '<p class="fine stats-block">統計要連上網路更新後才會出現。</p>';
  if (grid.unpublished) return '<section class="stats-block"><h2 class="stats-title">本期統計</h2><p class="fine stats-later">班表公佈後才有統計。</p></section>';
  const { weeks, rows } = grid.stats;
  const head = `<tr><th class="name"></th>${weeks
    .map((w, i) => `<th>第${i + 1}週<br><small>${mmdd(w)}</small></th>`)
    .join('')}<th>總天數</th><th>正規<br>／目標</th><th>預排休</th><th>特休</th><th>年假</th><th>早班</th><th>週末</th><th>國定<br>假日</th><th>加班</th></tr>`;
  const body = rows
    .map(
      (r) => `<tr class="${r.role}${r.isMe ? ' me' : ''}"><th class="name">${esc(r.name)}</th>${r.weeks.map(weekCell).join('')}
        <td class="num sum">${r.totalDays}</td>${targetCell(r)}${kindCell(r.leaveByKind?.designated, leaveOver(r))}${kindCell(r.leaveByKind?.special, leaveOver(r))}${kindCell(r.leaveByKind?.annual)}<td class="num">${r.earlyShifts}</td><td class="num">${r.weekendDays}</td>
        <td class="num">${r.holidayDays}</td><td class="num">${r.overtimeDays}</td></tr>`,
    )
    .join('');
  return `<section class="stats-block">
      <h2 class="stats-title">本期統計</h2>
      <div class="grid-wrap"><table class="grid stats">${head}${body}</table></div>
      <p class="legend">每週 4–6 天可彈性調整、以每期總天數為準（每週天數含加班日）。<span class="low-key">紅</span> 低於彈性下限（目標＝每週目標扣掉特休、年假，國定假日（初一、初二）那週再扣掉那幾天）　<span class="high-key">橘</span> 達每週上限，或國定假日那週正規班超過目標　正規／目標：本期正規班天數（不含加班）對每期上班天數扣本期休假（指定休假、特休、年假）與國定假日（初一、初二）天數，紅＝少、橘＝多　預排休＝指定休假天數（特休、年假另列，三欄不重複；預排休＋特休超過 6 天，兩格標紅；事假、病假等請假單不在此表）　週末不含國定假日與加班日（只計薪、照常排班的假日仍算週末）</p>
    </section>`;
}
