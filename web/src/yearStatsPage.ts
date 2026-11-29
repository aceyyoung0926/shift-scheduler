import { yearStatsCsv, type YearRow, type YearStats } from '../../src/app/yearStats';
import { toTop, userBadge } from './ui';

const mmdd = (iso: string) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** Loads a year (undefined = this year); `note` explains a cached copy shown offline. */
export type YearStatsLoader = (year: number | undefined) => Promise<{ stats: YearStats; note: string }>;

function mineHtml(r: YearRow | undefined): string {
  if (!r) return '<p class="year-actions">這一年沒有你的班表資料。</p>';
  const tile = (label: string, n: number) => `<div class="year-tile"><b>${n}</b><span>${label}</span></div>`;
  return `<h2 class="stats-title">上班</h2>
    <div class="year-tiles">
      ${tile('國定假日上班', r.holidayDays)}${tile('加班天數', r.overtimeDays)}
      ${tile('週末天數', r.weekendDays)}${tile('總上班天數', r.totalDays)}
    </div>
    <h2 class="stats-title">休假</h2>
    <div class="year-tiles three">
      ${tile('特休', r.specialLeave)}${tile('年假', r.annualLeave)}${tile('其他假別', r.otherLeave)}
    </div>`;
}

function allHtml(stats: YearStats): string {
  const body = stats.rows
    .map(
      (r, i) => `<tr class="${r.role}${r.isMe ? ' me' : ''}"><td class="num">${i + 1}</td><th class="name">${esc(r.name)}</th>
        <td class="num">${r.holidayDays}</td><td class="num">${r.overtimeDays}</td><td class="num">${r.weekendDays}</td>
        <td class="num sum">${r.totalDays}</td><td class="num">${r.specialLeave}</td><td class="num">${r.annualLeave}</td>
        <td class="num">${r.otherLeave}</td></tr>`,
    )
    .join('');
  return `<div class="grid-wrap"><table class="grid stats">
      <tr><th>排名</th><th class="name"></th><th>國定<br>假日</th><th>加班</th><th>週末</th><th>總天數</th><th>特休</th><th>年假</th><th>其他<br>假別</th></tr>${body}
    </table></div>
    <p class="year-actions"><button class="primary small" data-csv>下載 CSV</button></p>`;
}

/** Saves the CSV through a temporary link (works on desktop and phone browsers). */
function download(stats: YearStats): void {
  const blob = new Blob([yearStatsCsv(stats)], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `年度統計-${stats.year}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Calendar-year stats: colleagues see their own numbers, the manager everyone plus a CSV. */
export function showYearStatsPage(
  app: HTMLElement,
  load: YearStatsLoader,
  isAdmin: boolean,
  done: () => void,
): { refresh: () => Promise<void> } {
  let year: number | undefined;
  let shown: YearStats | null = null;

  function render(stats: YearStats, note: string): void {
    shown = stats;
    const i = stats.years.indexOf(stats.year);
    const prev = stats.years[i - 1];
    const next = stats.years[i + 1];
    const through = stats.through
      ? `統計到 ${mmdd(stats.through)}，只算已公佈的班表（跨年的期別依日期拆開算）。`
      : '這一年還沒有公佈的班表。';
    app.innerHTML = `
      <header><button class="nav" data-back aria-label="返回">✕</button>
        <button class="nav" ${prev ? `data-year="${prev}"` : 'disabled'} aria-label="上一年">◀</button>
        <div class="title"><h1>${stats.year} 年</h1><small>年度統計</small></div>
        ${userBadge()}
        <button class="nav" ${next ? `data-year="${next}"` : 'disabled'} aria-label="下一年">▶</button></header>
      ${note ? `<p class="offline-note">${esc(note)}</p>` : ''}
      <section class="stats-block">
        ${isAdmin ? allHtml(stats) : mineHtml(stats.rows[0])}
        <p class="legend">${through}週末不含國定假日與加班日；總天數含加班日。休假只算已生效的（待核准、已退回、已取消不算）；其他假別＝指定休假。</p>
      </section>`;
  }

  async function reload(top: boolean): Promise<void> {
    try {
      const { stats, note } = await load(year);
      render(stats, note);
      if (top) toTop();
    } catch (err) {
      const message = esc((err as Error).message);
      if (shown) {
        year = shown.year;
        app.querySelector('header')?.insertAdjacentHTML('afterend', `<p class="offline-note">${message}</p>`);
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
    } else if (t.dataset.year) {
      year = Number(t.dataset.year);
      void reload(true);
    } else if (t.hasAttribute('data-csv') && shown) {
      download(shown);
    }
  };
  app.addEventListener('click', onClick);

  app.innerHTML = '<div class="center"><p>讀取中…</p></div>';
  void reload(true);
  return { refresh: () => reload(false) };
}
