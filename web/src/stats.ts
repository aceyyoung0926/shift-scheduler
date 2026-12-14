import type { PeriodGrid } from '../../src/app/getPeriodGrid';
import type { WeekStat } from '../../src/app/periodStats';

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

/** 請假: whole leave days of every kind; the title spells out the kinds. */
function leaveCell(r: PeriodGrid['stats']['rows'][number]): string {
  if (r.leaveDays == null) return '<td class="num">–</td>';
  const k = r.leaveByKind;
  const title = `指定休假 ${k.designated}、特休 ${k.special}、年假 ${k.annual}`;
  return `<td class="num" title="${title}">${r.leaveDays}</td>`;
}

/** 特休 / 年假 days of the period, one column each (part of 請假). */
function kindCell(n: number | undefined): string {
  return `<td class="num">${n ?? '–'}</td>`;
}

/** The per-period fairness table: one row per person, the same for everyone. */
export function statsTableHtml(grid: PeriodGrid): string {
  // A copy cached on this device before the stats existed has none.
  if (!grid.stats) return '<p class="fine stats-block">統計要連上網路更新後才會出現。</p>';
  const { weeks, rows } = grid.stats;
  const head = `<tr><th class="name"></th>${weeks
    .map((w, i) => `<th>第${i + 1}週<br><small>${mmdd(w)}</small></th>`)
    .join('')}<th>總天數</th><th>正規<br>／目標</th><th>請假</th><th>特休</th><th>年假</th><th>早班</th><th>週末</th><th>國定<br>假日</th><th>加班</th></tr>`;
  const body = rows
    .map(
      (r) => `<tr class="${r.role}${r.isMe ? ' me' : ''}"><th class="name">${esc(r.name)}</th>${r.weeks.map(weekCell).join('')}
        <td class="num sum">${r.totalDays}</td>${targetCell(r)}${leaveCell(r)}${kindCell(r.leaveByKind?.special)}${kindCell(r.leaveByKind?.annual)}<td class="num">${r.earlyShifts}</td><td class="num">${r.weekendDays}</td>
        <td class="num">${r.holidayDays}</td><td class="num">${r.overtimeDays}</td></tr>`,
    )
    .join('');
  return `<section class="stats-block">
      <h2 class="stats-title">本期統計</h2>
      <div class="grid-wrap"><table class="grid stats">${head}${body}</table></div>
      <p class="legend">每週 4–6 天可彈性調整、以每期總天數為準（每週天數含加班日）。<span class="low-key">紅</span> 低於彈性下限（目標＝每週目標扣掉特休、年假）　<span class="high-key">橘</span> 達每週上限　正規／目標：本期正規班天數（不含加班）對每期上班天數扣本期休假（指定休假、特休、年假）、有初一初二再扣 2，紅＝少、橘＝多　請假＝指定休假＋特休＋年假（特休、年假另列）　週末不含國定假日與加班日</p>
    </section>`;
}
