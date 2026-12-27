import { LEAVE_STAT_KINDS, LEAVE_STAT_LABEL, SICK_DAYS_LIMIT, type LeaveAmount, type LeaveStatKind } from '../../src/app/formStats';
import {
  attendanceStatsCsv,
  leaveStatsCsv,
  yearStatsCsv,
  type AttendanceStatRow,
  type LeaveStatRow,
  type YearRow,
  type YearStats,
} from '../../src/app/yearStats';
import type { AnnualSection } from '../../src/app/annualLeave';
import { annualQuotaWarningHtml, pageToolsHtml, type ToolButton } from './rosterTools';
import { type PageHandle } from './refreshPage';
import { NO_MEMORY, type PageMemory } from './routeMemory';
import { toTop, userBadge } from './ui';

const mmdd = (iso: string) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** Loads a year (undefined = this year) and a month (null = whole year); `note` explains a cached copy shown offline. */
export type YearStatsLoader = (year: number | undefined, month: number | null) => Promise<{ stats: YearStats; note: string }>;

export type Tab = 'work' | 'leave' | 'attendance';
const TABS: [Tab, string][] = [
  ['work', '上班'],
  ['leave', '請假'],
  ['attendance', '出勤異常'],
];

const tile = (label: string, value: string | number, cls = '') => `<div class="year-tile${cls}"><b>${value}</b><span>${label}</span></div>`;
const num = (n: number) => String(Math.round(n * 100) / 100);
/** "2", "3h", "2・3h", or "" for nothing. */
const amount = (a: LeaveAmount) => [a.days ? num(a.days) : '', a.hours ? `${num(a.hours)}h` : ''].filter(Boolean).join('・');
const isEmpty = (a: LeaveAmount) => !a.days && !a.hours;

// ---- 上班 ----

function workMine(r: YearRow | undefined): string {
  if (!r) return '<p class="year-actions">這段期間沒有你的班表資料。</p>';
  return `<div class="year-tiles">
      ${tile('國定假日上班', r.holidayDays)}${tile('加班天數', r.overtimeDays)}
      ${tile('週末天數', r.weekendDays)}${tile('總上班天數', r.totalDays)}
    </div>`;
}

/** The CSV download of the tab on screen, a title-bar button (null = this viewer gets none on this tab). */
export function csvTool(tab: Tab, stats: Pick<YearStats, 'owner'>, isAdmin: boolean): ToolButton | null {
  if (!isAdmin) return null;
  if (tab === 'work') return { attr: 'data-csv="work"', label: '下載 CSV' };
  if (tab === 'leave') return stats.owner ? { attr: 'data-csv="leave"', label: '下載請假 CSV' } : null;
  return stats.owner ? { attr: 'data-csv="attendance"', label: '下載出勤異常 CSV' } : null;
}

function workAll(stats: YearStats): string {
  const body = stats.rows
    .map(
      (r, i) => `<tr class="${r.role}${r.isMe ? ' me' : ''}"><td class="num">${i + 1}</td><th class="name">${esc(r.name)}</th>
        <td class="num">${r.holidayDays}</td><td class="num">${r.overtimeDays}</td><td class="num">${r.weekendDays}</td>
        <td class="num sum">${r.totalDays}</td></tr>`,
    )
    .join('');
  return `<div class="grid-wrap"><table class="grid stats">
      <tr><th>排名</th><th class="name"></th><th>國定<br>假日</th><th>加班</th><th>週末</th><th>總天數</th></tr>${body}
    </table></div>`;
}

function workLegend(stats: YearStats): string {
  const through = stats.through
    ? `統計到 ${mmdd(stats.through)}，只算已公佈的班表（跨年、跨月的期別依日期拆開算）。`
    : '這段期間還沒有公佈的班表。';
  return `${through}週末不含國定假日與加班日（只計薪、照常排班的假日仍算週末）；總天數含加班日。`;
}

// ---- 請假 ----

/** Kinds worth a column: the three 休假登記 kinds always, the rest only when someone has some. */
function shownKinds(rows: LeaveStatRow[]): LeaveStatKind[] {
  return LEAVE_STAT_KINDS.filter(
    (k) => k === 'designated' || k === 'special' || k === 'annual' || rows.some((r) => !isEmpty(r.byKind[k])),
  );
}

/** Blank when none; otherwise the days and whether the year is still under 10. */
const sickYear = (r: LeaveStatRow) =>
  r.sick.yearDays ? `${num(r.sick.yearDays)}（${r.sick.underTen ? '未滿' : '已滿'} ${SICK_DAYS_LIMIT} 日）` : '';

function leaveMine(r: LeaveStatRow | undefined): string {
  if (!r) return '<p class="year-actions">沒有你的資料。</p>';
  const kinds = shownKinds([r]);
  const tiles = kinds.map((k) => tile(LEAVE_STAT_LABEL[k], amount(r.byKind[k]) || 0)).join('');
  const comp = isEmpty(r.byKind.compTime) ? '' : `<p class="legend">補休已用 ${num(r.compTimeHours)} 小時。</p>`;
  return `<div class="year-tiles three">${tiles}</div>${comp}
    <h2 class="stats-title">病假</h2>
    <div class="year-tiles">
      ${tile('這段期間', amount(r.sick.range) || 0)}${tile(`全年（${r.sick.underTen ? '未滿' : '已滿'} ${SICK_DAYS_LIMIT} 日）`, num(r.sick.yearDays))}
    </div>`;
}

function leaveAll(stats: YearStats): string {
  const kinds = shownKinds(stats.leave);
  const pay = stats.owner;
  const head = `<tr><th class="name"></th>${kinds.map((k) => `<th>${LEAVE_STAT_LABEL[k]}</th>`).join('')}<th>補休<br>時數</th>${
    pay ? '<th>工資<br>折半</th><th>工資<br>不給</th><th>扣全勤</th>' : ''
  }</tr>`;
  const body = stats.leave
    .map(
      (r) => `<tr class="${r.role}${r.isMe ? ' me' : ''}"><th class="name">${esc(r.name)}</th>
        ${kinds.map((k) => `<td class="num">${amount(r.byKind[k])}</td>`).join('')}
        <td class="num">${r.compTimeHours ? num(r.compTimeHours) : ''}</td>
        ${r.pay ? `<td class="num">${r.pay.halfPayDays ? num(r.pay.halfPayDays) : ''}</td><td class="num">${r.pay.noPayDays ? num(r.pay.noPayDays) : ''}</td><td class="num sum">${r.pay.deductDays ? num(r.pay.deductDays) : ''}</td>` : ''}</tr>`,
    )
    .join('');
  const sick = stats.leave
    .map(
      (r) => `<tr class="${r.role}${r.isMe ? ' me' : ''}"><th class="name">${esc(r.name)}</th>
        <td class="num">${amount(r.sick.range)}</td><td class="num${r.sick.underTen ? '' : ' high'}">${sickYear(r)}</td></tr>`,
    )
    .join('');
  return `<div class="grid-wrap"><table class="grid stats">${head}${body}</table></div>
    <h2 class="stats-title">病假</h2>
    <div class="grid-wrap"><table class="grid stats"><tr><th class="name"></th><th>這段期間</th><th>全年（天）</th></tr>${sick}</table></div>`;
}

const LEAVE_LEGEND =
  '數字＝天數，h＝時數（以小時請的假）。含休假登記已生效的假（指定休假、特休、年假）與主管已核准的請假單；跨月的請假依日期拆開算。病假另列，不進其他統計。';

// ---- 年假 ----

const mdText = (iso: string) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;

/** An adjustment as the 主管 reads it: +1, -1, 0. */
const signedText = (n: number) => (n > 0 ? `+${n}` : String(n));

/**
 * The 年假 section of the 請假 tab: one row per person (colleagues: their own), 姓名 | 自動 | 調整（＋／−） | 剩餘年假 |
 * 已預排年假 | 本季保留 | 待補天數. 剩餘 = max(0, 自動 + 調整) (owner 2026-12-21: 每人每季 2 天, the 主管 only types the
 * ＋／− adjustment). The 主管 (`a.canEdit`) gets a number box for the adjustment (0 / blank = none) and a checkbox for
 * 本季保留; everyone else sees the numbers only. The 主管／店長 also see the warning about AnnualQuota rows the system
 * ignores.
 */
export function annualSectionHtml(a: AnnualSection): string {
  const title = '<h2 class="stats-title">年假</h2>';
  const warning = annualQuotaWarningHtml(a.quotaWarning);
  if (!a.season) {
    return `${title}${warning}<p class="legend">${mdText(a.startDate)}–${mdText(a.endDate)} 這一期不在年假季內（年假季＝初一前後各幾週，初一取自 SpecialDays）。</p>`;
  }
  const edit = a.canEdit;
  const body = a.rows
    .map((r) => {
      const adjust = r.adjust ?? 0; // an old offline copy has no auto / adjust
      const auto = r.auto ?? r.remaining;
      const adjustCell = edit
        ? `<input type="number" class="annual-days" min="-31" max="31" step="1" value="${adjust}" data-annual-adjust="${esc(r.staffId)}" aria-label="${esc(r.name)}剩餘年假調整（加減天數）" title="調整量：正數＝多給幾天、負數＝少給幾天；0 或清空＝不調整">`
        : signedText(adjust);
      return `<tr><th class="name">${esc(r.name)}</th>
        <td class="num">${auto}</td>
        <td class="num">${adjustCell}</td>
        <td class="num" title="自動 ${auto} ${adjust < 0 ? '−' : '＋'} 調整 ${Math.abs(adjust)}">${r.remaining}</td>
        <td class="num">${r.scheduled}</td>
        <td class="num">${edit ? `<input type="checkbox" data-annual-reserve="${esc(r.staffId)}"${r.reserve ? ' checked' : ''} aria-label="${esc(r.name)}本季保留">` : r.reserve ? '是' : ''}</td>
        <td class="num sum">${r.toFill}</td></tr>`;
    })
    .join('');
  return `${title}${warning}<div class="grid-wrap"><table class="grid stats">
      <tr><th class="name"></th><th>自動</th><th>調整<br>（＋／−）</th><th>剩餘<br>年假</th><th>已預排<br>年假</th><th>本季<br>保留</th><th>待補<br>天數</th></tr>${body}
    </table></div>
    <p class="legend">年假季 ${mdText(a.season.startDate)}–${mdText(a.season.endDate)}（初一 ${mdText(a.season.chuyi)} 前後）；每人每季 ${a.perSeason} 天可分配。年假統計範圍 ${mdText(a.season.countStartDate)}–${mdText(a.season.endDate)}（含年假季前、同一期的日子）。本期 ${mdText(a.startDate)}–${mdText(a.endDate)}。自動＝${a.perSeason} − 本期以外已有的年假天數；調整＝主管填的加減天數（＋多給、−少給，0＝不調整）；剩餘＝自動＋調整（最少 0）；待補＝剩餘 − 已預排，本季保留為 0。主管在排班頁按「補排年假」寫進草稿。</p>`;
}

// ---- 出勤異常 ----

function attendanceMine(r: AttendanceStatRow | undefined): string {
  if (!r) return '<p class="year-actions">沒有你的資料。</p>';
  return `<div class="year-tiles">
      ${tile('遲到（次）', r.lateCount)}${tile('遲到（分鐘）', r.lateMinutes)}
      ${tile('早退（次）', r.earlyCount)}${tile('早退（分鐘）', r.earlyMinutes)}
      ${tile('補時數（分鐘）', r.makeupMinutes)}${tile('淨缺少（分鐘）', r.netMissingMinutes)}
    </div>`;
}

function attendanceAll(stats: YearStats): string {
  const body = stats.attendance
    .map(
      (r) => `<tr class="${r.role}${r.isMe ? ' me' : ''}"><th class="name">${esc(r.name)}</th>
        <td class="num">${r.lateCount}</td><td class="num">${r.lateMinutes}</td>
        <td class="num">${r.earlyCount}</td><td class="num">${r.earlyMinutes}</td>
        <td class="num">${r.makeupMinutes}</td><td class="num sum">${r.netMissingMinutes}</td></tr>`,
    )
    .join('');
  return `<div class="grid-wrap"><table class="grid stats">
      <tr><th class="name"></th><th>遲到<br>次數</th><th>遲到<br>分鐘</th><th>早退<br>次數</th><th>早退<br>分鐘</th><th>補時數<br>分鐘</th><th>淨缺少<br>分鐘</th></tr>${body}
    </table></div>`;
}

const ATTENDANCE_LEGEND = '只算已核准的出勤異常。淨缺少＝遲到＋早退−補時數（最少 0）；次數不因補時數抵銷。病假不在這張表。';

// ---- CSV ----

/** Saves the CSV through a temporary link (works on desktop and phone browsers). */
function download(stats: YearStats, which: Tab): void {
  const csv = which === 'work' ? yearStatsCsv(stats) : which === 'leave' ? leaveStatsCsv(stats) : attendanceStatsCsv(stats);
  const name = { work: '年度統計', leave: '請假統計', attendance: '出勤異常統計' }[which];
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${name}-${stats.year}${stats.month ? `-${String(stats.month).padStart(2, '0')}` : ''}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/**
 * Year / month stats: 上班, 請假 and 出勤異常 tabs. Colleagues see their own
 * numbers, the 店長 everyone (no pay / 全勤), the 主管 everything plus CSVs.
 */
export function showYearStatsPage(
  app: HTMLElement,
  load: YearStatsLoader,
  isAdmin: boolean,
  done: () => void,
  /** The 主管's edit of one person's 剩餘年假 adjustment (＋／−) / 本季保留 (absent = read only). */
  setAnnual?: (p: { periodId: string; staffId: string; adjust?: string; reserve?: 'yes' | 'no' }) => Promise<unknown>,
  mem: PageMemory = NO_MEMORY,
): PageHandle {
  const was = mem.initial;
  let year: number | undefined = /^\d{4}$/.test(was.year ?? '') ? Number(was.year) : undefined;
  let month: number | null = /^([1-9]|1[0-2])$/.test(was.month ?? '') ? Number(was.month) : null;
  let tab: Tab = TABS.find(([k]) => k === was.tab)?.[0] ?? 'work';
  let shown: YearStats | null = null;
  let shownNote = '';

  function render(stats: YearStats, note: string): void {
    shown = stats;
    shownNote = note;
    mem.save({ year: year === undefined ? undefined : String(stats.year), month: stats.month ? String(stats.month) : undefined, tab });
    const i = stats.years.indexOf(stats.year);
    const prev = stats.years[i - 1];
    const next = stats.years[i + 1];
    const months = [null, ...Array.from({ length: 12 }, (_, m) => m + 1)]
      .map((m) => `<button class="chip${stats.month === m ? ' on' : ''}" data-month="${m ?? ''}">${m ? `${m}月` : '全年'}</button>`)
      .join('');
    const tabs = TABS.map(([k, label]) => `<button class="chip${tab === k ? ' on' : ''}" data-tab="${k}">${label}</button>`).join('');
    const [content, legend] =
      tab === 'work'
        ? [isAdmin ? workAll(stats) : workMine(stats.rows[0]), workLegend(stats)]
        : tab === 'leave'
          ? [isAdmin ? leaveAll(stats) : leaveMine(stats.leave[0]), LEAVE_LEGEND]
          : [isAdmin ? attendanceAll(stats) : attendanceMine(stats.attendance[0]), ATTENDANCE_LEGEND];
    const extra = tab === 'leave' && stats.annual ? annualSectionHtml(stats.annual) : ''; // an old offline copy has no 年假 part
    app.innerHTML = `
      <header><button class="nav" data-back aria-label="返回">✕</button>
        <button class="nav" ${prev ? `data-year="${prev}"` : 'disabled'} aria-label="上一年">◀</button>
        <div class="title"><h1>${stats.year} 年${stats.month ? ` ${stats.month} 月` : ''}</h1><small>${stats.month ? '月' : '年度'}統計</small></div>
        ${pageToolsHtml('下載', [csvTool(tab, stats, isAdmin)])}
        ${userBadge()}
        <button class="nav" ${next ? `data-year="${next}"` : 'disabled'} aria-label="下一年">▶</button></header>
      ${note ? `<p class="offline-note">${esc(note)}</p>` : ''}
      <section class="stats-block">
        <div class="chips year-months">${months}</div>
        <div class="chips year-tabs">${tabs}</div>
        ${content}
        <p class="legend">${legend}</p>
        ${extra}
      </section>`;
  }

  /** Draws what `load` gives; the returned note says when it is this device's copy. */
  async function show(): Promise<string> {
    const [y, m] = [year, month];
    const { stats, note } = await load(y, m);
    if (y !== year || m !== month) return ''; // another year / month was chosen meanwhile
    render(stats, note);
    return note;
  }

  async function reload(top: boolean): Promise<void> {
    try {
      await show();
      if (top) toTop();
    } catch (err) {
      if (!shown && (year !== undefined || month !== null)) {
        year = undefined; // the remembered year / month does not open: this year instead
        month = null;
        return reload(top);
      }
      const message = esc((err as Error).message);
      if (shown) {
        year = shown.year;
        month = shown.month;
        app.querySelector('header')?.insertAdjacentHTML('afterend', `<p class="offline-note">${message}</p>`);
        return;
      }
      app.innerHTML = `<div class="center"><p class="error">${message}</p><button class="primary" data-back>返回</button></div>`;
    }
  }

  const onClick = (e: Event) => {
    const t = (e.target as HTMLElement).closest<HTMLElement>('button') ?? (e.target as HTMLElement);
    if (t.hasAttribute('data-back')) {
      app.removeEventListener('click', onClick);
      app.removeEventListener('change', onChange);
      done();
    } else if (t.dataset.year) {
      year = Number(t.dataset.year);
      void reload(true);
    } else if (t.dataset.month !== undefined) {
      year = shown?.year ?? year;
      month = t.dataset.month ? Number(t.dataset.month) : null;
      void reload(false);
    } else if (t.dataset.tab && shown) {
      tab = t.dataset.tab as Tab;
      render(shown, shownNote);
    } else if (t.dataset.csv && shown) {
      download(shown, t.dataset.csv as Tab);
    }
  };
  app.addEventListener('click', onClick);
  const onChange = (e: Event) => {
    const t = e.target as HTMLInputElement;
    if (!setAnnual || !shown?.annual?.canEdit) return;
    const adjust = t.dataset.annualAdjust;
    const reserve = t.dataset.annualReserve;
    if (adjust === undefined && reserve === undefined) return;
    const periodId = shown.annual.periodId;
    const change = adjust !== undefined ? { staffId: adjust, adjust: t.value.trim() } : { staffId: reserve!, reserve: t.checked ? ('yes' as const) : ('no' as const) };
    void setAnnual({ periodId, ...change })
      .then(() => reload(false))
      .catch((err) => {
        app.querySelector('header')?.insertAdjacentHTML('afterend', `<p class="offline-note">${esc((err as Error).message)}</p>`);
        void reload(false);
      });
  };
  app.addEventListener('change', onChange);

  app.innerHTML = '<div class="center"><p>讀取中…</p></div>';
  void reload(true);
  return {
    refresh: async () => {
      const note = await show();
      return note ? `讀不到新資料，先顯示這台裝置上存的（${note}）` : undefined;
    },
  };
}
