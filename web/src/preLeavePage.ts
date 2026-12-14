import { leaveCountOn, preLeaveWarnings, type PreLeavePerson, type PreLeaveCell, type PreLeaveMark, type PreLeaveOvertime, type PreLeaveView } from '../../src/app/preLeave';
import type { AnnualAccount } from '../../src/app/annualLeave';
import { monthParity } from '../../src/domain/appearance';
import type { ShiftCode } from '../../src/domain/types';
import { annualLine, annualTotals, cellFace, clearOvertimeMark, closedReason, markOf, markRefusal, optimistic, optimisticOvertime, overtimeMark, overtimeRefusal, overtimeTaken, parseGridMode, SHIFT_NAME, specialLabel, colLit, rowLit, toggleHighlight, highlightAfterCellUse, type GridMode, type Highlight } from './preLeaveFace';
import { LEAVE_NAME, LEAVE_SHORT } from './leavePalette';
import { preLeaveSource, rosterToolClick, rosterToolsHtml, setPageCtrlPrint } from './rosterTools';
import { toTop, userBadge } from './ui';

export { cellFace, markOf } from './preLeaveFace';

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];
const SPECIAL_TITLE = { holiday: '國定假日', earlyOnly: '只開早班', overtime: '加班日' } as const;

/** Two taps within this many ms = a double tap; a press held this long = a long press. */
const DOUBLE_TAP_MS = 300;
const LONG_PRESS_MS = 500;
/** A finger that moves this far is scrolling, not tapping. */
const MOVE_PX = 10;

export interface PreLeaveApi {
  view(periodId?: string): Promise<PreLeaveView>;
  set(p: { periodId: string; staffId: string; date: string; mark: PreLeaveMark | '' }): Promise<{ cell: PreLeaveCell | null; overtime: PreLeaveOvertime | null }>;
  /** 主管 only: one person's 剩餘年假天數. */
  setAnnual?(p: { periodId: string; staffId: string; days: number }): Promise<AnnualAccount>;
}

const MODE_KEY = 'preLeave.gridMode';
const MODE_LABEL: Record<GridMode, string> = { all: '全部', early: '早班', late: '晚班' };
const loadMode = (): GridMode => {
  try {
    return parseGridMode(localStorage.getItem(MODE_KEY));
  } catch {
    return 'all';
  }
};
const saveMode = (m: GridMode) => {
  try {
    localStorage.setItem(MODE_KEY, m);
  } catch {
    /* private mode: the choice just isn't remembered across reloads */
  }
};

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const mmdd = (iso: string) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;

/** 「年假 −2＋ 已排1・待排1」: the owner's stepper for 剩餘年假天數 (the 店長 sees the text only). */
function annualHtml(v: PreLeaveView, p: PreLeavePerson): string {
  const a = annualLine(p.annual);
  const step = (d: -1 | 1, label: string, off: boolean) =>
    `<button class="pl-al-b" data-al="${d}" data-al-staff="${p.staffId}" aria-label="${d < 0 ? '減少' : '增加'}${esc(p.name)}的剩餘年假"${off ? ' disabled' : ''}>${label}</button>`;
  const editable = v.canSetAnnual && !v.published;
  return `<span class="pl-al${p.annual.over ? ' pl-bad' : ''}" title="${esc(a.title)}"><span class="pl-al-lab">年假</span>${
    editable ? step(-1, '−', p.annual.remaining <= 0) : ''
  }<b class="pl-al-n">${p.annual.remaining}</b>${editable ? step(1, '＋', p.annual.remaining >= v.dates.length) : ''}<span class="pl-al-st">${a.text.slice(a.text.indexOf('・') + 1)}</span></span>`;
}

/**
 * One grid (早班 or 晚班): the same people and dates in both. The table has
 * a fixed layout and no width of its own, so the six weeks share the width
 * of the window (see .pl-grid in style.css).
 */
export function preLeaveGridHtml(v: PreLeaveView, grid: ShiftCode, hl: Highlight = null, withAnnual = true): string {
  const warn = preLeaveWarnings(v);
  const otOver = new Set(warn.overtime.map((w) => `${w.date}/${w.shift}`));
  const personOver = new Set(warn.people.map((w) => w.staffId));
  // A new week starts at every Monday column (the paper form's thick line).
  const wk = (i: number) => (v.dates[i].weekday === 0 ? ' pl-wk' : '');
  // Header tap targets + the highlight of the picked column / row.
  const dh = (i: number) => ` data-hl-date="${v.dates[i].date}"`;
  const col = (i: number) => (colLit(hl, v.dates[i].date) ? ' pl-lit' : '');

  // Week header: the first week may be short only if the period does not start on a Monday.
  const weeks: string[] = [];
  let n = 0;
  for (let i = 0; i < v.dates.length; ) {
    const span = Math.min(v.dates[i].weekday === 0 ? 7 : 7 - v.dates[i].weekday, v.dates.length - i);
    const range = span >= 5 ? `　${mmdd(v.dates[i].date)}–${mmdd(v.dates[i + span - 1].date)}` : '';
    weeks.push(`<th class="pl-week pl-wk" colspan="${span}">第 ${++n} 週${range}</th>`);
    i += span;
  }

  const head = `<tr><th class="pl-name pl-shiftname pl-${grid}">${SHIFT_NAME[grid]}</th>${weeks.join('')}</tr>
    <tr><th class="pl-name"></th>${v.dates
      .map((d, i) => {
        const sp = d.special;
        const title = sp ? ` title="${esc(`${mmdd(d.date)} ${SPECIAL_TITLE[sp.kind]}${sp.note ? `：${sp.note}` : ''}`)}"` : '';
        return `<th class="pl-date${d.weekday >= 5 ? ' we' : ''}${sp ? ` sp-${sp.kind}` : ` mo-${monthParity(d.date)}`}${wk(i)}${col(i)}"${dh(i)}${title}>${Number(d.date.slice(8, 10))}</th>`;
      })
      .join('')}</tr>
    ${v.dates.some((d) => d.special) ? `<tr><th class="pl-name"></th>${v.dates
      .map((d, i) => `<th class="pl-splabel${d.special ? ` sp-${d.special.kind}` : ''}${wk(i)}${col(i)}"${dh(i)}${d.special ? ` title="${esc(`${mmdd(d.date)} ${SPECIAL_TITLE[d.special.kind]}${d.special.note ? `：${d.special.note}` : ''}`)}"` : ''}>${esc(specialLabel(d))}</th>`)
      .join('')}</tr>` : ''}
    <tr><th class="pl-name"></th>${v.dates
      .map((d, i) => `<th class="pl-wday${wk(i)}${col(i)}"${dh(i)}>${WEEKDAYS[d.weekday]}</th>`)
      .join('')}</tr>`;

  const rows = v.people
    .map((p, pi) => {
      const designated = p.cells.filter((c) => c?.kind === 'leave' && (c.type === 'designated' || c.type === 'special')).length;
      const other = p.cells.filter((c) => c?.kind === 'leave' && c.type === 'annual').length;
      const bad = personOver.has(p.staffId);
      const sep = pi > 0 && p.role !== v.people[pi - 1].role ? ' pl-role-gap' : '';
      const rowOn = rowLit(hl, p.staffId);
      return `<tr class="pl-row ${p.role}${sep}${rowOn ? ' pl-lit-row' : ''}"><th class="pl-name pl-who-th${rowOn ? ' pl-lit' : ''}" data-hl-staff="${p.staffId}"><span class="pl-who">${esc(p.name)}</span>
        <span class="pl-sum${bad ? ' pl-bad' : ''}" title="指定休假＋特休 ${designated}／上限 ${v.designatedCap}${other ? `；年假 ${other} 天（不計入上限）` : ''}">${designated}/${v.designatedCap}${other ? `<small>＋${other}</small>` : ''}</span>${withAnnual ? annualHtml(v, p) : ''}</th>
        ${p.cells
          .map((c, i) => {
            const closed = closedReason(v.dates[i], grid);
            // A closed shift (除夕 晚班): greyed and locked; a whole-day leave already there stays visible.
            const f = closed
              ? { ...cellFace(c, grid), text: c?.kind === 'leave' ? cellFace(c, grid).text : '🔒', cls: `${c?.kind === 'leave' ? cellFace(c, grid).cls : ''} pl-closed`, title: closed }
              : cellFace(c, grid, p.overtime[i]);
            const ot = !!p.overtime[i]?.[grid] && otOver.has(`${v.dates[i].date}/${grid}`);
            const cls = ['pl-cell', f.cls, v.dates[i].weekday >= 5 ? 'we' : '', wk(i).trim(), colLit(hl, v.dates[i].date) ? 'pl-lit' : '', ot ? 'pl-bad-cell' : ''].filter(Boolean).join(' ');
            return `<td class="${cls}" data-staff="${p.staffId}" data-date="${v.dates[i].date}" data-grid="${grid}"${closed ? ' aria-disabled="true"' : ' tabindex="0"'} title="${esc(f.title)}">${f.text}</td>`;
          })
          .join('')}</tr>`;
    })
    .join('');

  // People off per day under the grid: the total on a normal day; 藥師+助理 in red when either role is over its daily cap.
  const counts = `<tr class="pl-count"><th class="pl-name">休假人數</th>${v.dates
    .map((_, i) => {
      const c = leaveCountOn(v, i);
      const detail = `藥師休假 ${c.pharmacist}／上限 ${v.caps.pharmacist[i]}；助理休假 ${c.assistant}／上限 ${v.caps.assistant[i]}`;
      return `<td class="pl-cnt${c.over ? ' pl-alert' : ''}${wk(i)}" title="${detail}">${c.over ? `${c.pharmacist}+${c.assistant}` : c.pharmacist + c.assistant}</td>`;
    })
    .join('')}</tr>`;

  const hasOt = v.dates.some((d) => d.overtimeQuota > 0 && d.special?.kind === 'overtime');
  const otRow = hasOt
    ? `<tr class="pl-count"><th class="pl-name">加班報名</th>${v.dates
        .map((d, i) => {
          if (d.special?.kind !== 'overtime') return `<td class="pl-cnt${wk(i)}"></td>`;
          const taken = overtimeTaken(v.people, i, grid);
          return `<td class="pl-cnt${taken > d.overtimeQuota ? ' pl-bad' : ''}${wk(i)}" title="${SHIFT_NAME[grid]}加班 ${taken}／名額 ${d.overtimeQuota}">${taken}/${d.overtimeQuota}</td>`;
        })
        .join('')}</tr>`
    : '';
  const cols = `<colgroup><col class="pl-col-name">${v.dates.map(() => '<col>').join('')}</colgroup>`;
  return `<table class="pl-grid pl-grid-${grid}" style="--pl-days:${v.dates.length}">${cols}<thead>${head}</thead><tbody>${rows}</tbody><tfoot>${counts}${otRow}</tfoot></table>`;
}

/**
 * 預排休 (店長 and 主管): the whole period on two stacked grids (早班 above, 晚班 below, like
 * the paper form); leave shows in both and is one and the same leave, 加班 only in its shift's grid. One tap on an empty cell = 休,
 * one tap on a filled cell clears it; a double tap, a long press, a right
 * click, or Shift+Enter opens the menu (休假 / 早班 / 晚班 / 特休 / 年假 / 加班 / 清除).
 * `readOnly`: the same grid without any way to change it (no longer used for the 主管, who edits too).
 */
export function showPreLeavePage(app: HTMLElement, api: PreLeaveApi, onDone: () => void, readOnly = false): { refresh: () => Promise<void> } {
  let view: PreLeaveView | null = null;
  let notice = '';
  /** Which grid(s) to show: both stacked, or one filling the window's height. */
  let mode: GridMode = loadMode();
  /** Header-tap highlight (row or column), shared by both grids; not saved anywhere. */
  let hl: Highlight = null;
  let menu: { staffId: string; date: string; grid: ShiftCode; reason: string } | null = null;
  /** Cell changes go to the server one after another, in the order they were made. */
  let queue: Promise<void> = Promise.resolve();
  let pendingWrites = 0;

  const cellAt = (staffId: string, date: string) => {
    if (!view) return null;
    return view.people.find((p) => p.staffId === staffId)?.cells[view.dates.findIndex((d) => d.date === date)] ?? null;
  };
  const overtimeAt = (staffId: string, date: string): PreLeaveOvertime | null => {
    if (!view) return null;
    return view.people.find((p) => p.staffId === staffId)?.overtime[view.dates.findIndex((d) => d.date === date)] ?? null;
  };

  // ---- drawing ----

  const gridHtml = (v: PreLeaveView, grid: ShiftCode): string => preLeaveGridHtml(v, grid, hl, grid === (mode === 'late' ? 'late' : 'early'));

  /** Why some days are coloured: every special day of the period with its rule. */
  const specialSummary = (v: PreLeaveView): string => {
    const rule = { holiday: '國定假日', earlyOnly: '只開早班（晚班鎖定）', overtime: '加班日' } as const;
    const days = v.dates.filter((d) => d.special);
    if (!days.length) return '';
    const items = days.map((d) => {
      const sp = d.special!;
      const quota = sp.kind === 'overtime' ? `，每班名額 ${d.overtimeQuota}` : '';
      return `<span class="pl-spitem sp-${sp.kind}">${mmdd(d.date)}${sp.note ? ` ${esc(sp.note)}` : ''}：${rule[sp.kind]}${quota}</span>`;
    });
    return `<p class="pl-spsum"><b>特殊日期</b> ${items.join('')}</p>`;
  };

  /** Total 年假 of everyone on the grid: 剩餘 / 已排 / 待系統排, with the default each person starts from. */
  const annualSummary = (v: PreLeaveView): string => {
    const t = annualTotals(v.people);
    return `<span class="pl-alsum" title="每人預設剩餘 ${v.annualDefault} 天；主管可逐人調整。自動排班只補「剩餘 − 已手動排」的天數">年假合計：剩餘 ${t.remaining}・已排 ${t.placed}・待系統排 ${t.waiting}</span>`;
  };

  const warningsHtml = (v: PreLeaveView): string => {
    const w = preLeaveWarnings(v);
    const name = (id: string) => v.people.find((p) => p.staffId === id)?.name ?? id;
    const lines = [
      ...w.days.map((x) => `${mmdd(x.date)}（${WEEKDAYS[v.dates.find((d) => d.date === x.date)!.weekday]}）${x.role === 'pharmacist' ? '藥師' : '助理'}休 ${x.taken} 人，每日上限 ${x.cap}`),
      ...w.people.map((x) => `${esc(name(x.staffId))} 指定休假＋特休 ${x.designated} 天，每期上限 ${x.cap}`),
      ...v.people.filter((p) => p.annual.over).map((p) => `${esc(p.name)} 年假已手動排 ${p.annual.manual} 天，超過剩餘 ${p.annual.remaining} 天（不會移除，請確認）`),
      ...w.lateOver.map((x) => `${mmdd(x.date)} 晚班加班報名 ${x.taken} 人，超過晚班人數上限 ${x.cap}`),
      ...w.overtime.map((x) => `${mmdd(x.date)} ${SHIFT_NAME[x.shift]}加班報名 ${x.taken} 人，名額 ${x.quota}`),
    ];
    return lines.length
      ? `<section class="panel pl-warn"><h2>超過上限（${lines.length}）</h2><p class="fine">仍然存檔，排班前請確認。</p><ul>${lines.map((l) => `<li>${l}</li>`).join('')}</ul></section>`
      : '<section class="panel"><p class="fine">目前沒有超過上限的地方。</p></section>';
  };

  const menuHtml = (): string => {
    if (!menu || !view) return '';
    const person = view.people.find((p) => p.staffId === menu!.staffId)!;
    const day = view.dates.find((d) => d.date === menu!.date)!;
    const grid = menu.grid;
    const cell = cellAt(menu.staffId, menu.date);
    const now = markOf(cell);
    const myOt = overtimeAt(menu.staffId, menu.date)?.[grid] ? true : false;
    const isAuto = cell?.kind === 'leave' && !!cell.auto;
    const item = (mark: PreLeaveMark, label: string, extra = '') =>
      `<button class="pl-item${now === mark ? ' on' : ''}${extra}" data-mark="${mark}">${mark === 'annual' && isAuto ? `${label}（系統排的，按這裡改成手動）` : label}</button>`;
    // 加班 is its own sign-up for the shift of the grid it is chosen in (both grids may hold one);
    // choosing it again removes it. Only the day and a whole-day leave can refuse it.
    const why = myOt ? '' : overtimeRefusal(person, day, grid, cell);
    const taken = `${overtimeTaken(view.people, view.dates.indexOf(day), grid)}/${day.overtimeQuota}`;
    const ot = why
      ? `<button class="pl-item off" data-mark-refused="${esc(why)}">加班</button>`
      : myOt
        ? `<button class="pl-item on" data-mark="${clearOvertimeMark(grid)}">加班 ${taken}（再按取消）</button>`
        : item(overtimeMark(grid), `加班 ${taken}`);
    return `<div class="pl-overlay" data-menu-close><div class="pl-menu" role="dialog" aria-label="選擇標記">
        <h3>${esc(person.name)}　${mmdd(day.date)}（${WEEKDAYS[day.weekday]}）<small>${SHIFT_NAME[grid]}格</small></h3>
        <div class="pl-items">
          ${item('designated', LEAVE_NAME.designated, ' t-designated')}${item('earlyOnly', '早班', ' t-early')}${item('lateOnly', '晚班', ' t-late')}
          ${item('special', LEAVE_NAME.special, ' t-special')}${item('annual', LEAVE_NAME.annual, ' t-annual')}${ot}
        </div>
        ${menu.reason ? `<p class="error">${esc(menu.reason)}</p>` : ''}
        <p class="fine">休假、特休、年假＝整天，兩個格子都會標。早班＝這天只上早班（晚班格顯示 ×）；晚班＝這天只上晚班（早班格顯示 ×）。加班記在這個格子的班別，早班、晚班可以同時加班，不受可上班別限制；已請假的那天不能加班。</p>
        <div class="pl-menu-actions">
          ${myOt ? `<button class="primary small danger" data-mark="${clearOvertimeMark(grid)}">清除加班</button>` : ''}
          ${now ? `<button class="primary small danger" data-mark="">清除${myOt ? '標記' : ''}</button>` : ''}
          <button class="primary small" data-menu-close>關閉</button>
        </div></div></div>`;
  };

  const render = () => {
    if (!view) return;
    const v = view;
    const wrap = app.querySelector<HTMLElement>('.pl-scroll');
    const keep = { left: wrap?.scrollLeft ?? 0, top: window.scrollY, had: !!wrap };
    const idx = v.windows.findIndex((w) => w.periodId === v.window.periodId);
    const prev = v.windows[idx - 1];
    const next = v.windows[idx + 1];
    const w = v.window;
    const state = w.state === 'open' ? '登記中' : w.state === 'closed' ? '登記已截止' : '登記尚未開放（店長可先排）';
    app.innerHTML = `
      <header><button class="nav" data-back aria-label="返回">✕</button>
        <div class="title"><h1>預排休</h1><small>${mmdd(w.startDate)} – ${mmdd(w.endDate)}・${state}</small></div>
        <div class="pl-modes" role="group" aria-label="顯示班別">${(['early', 'late', 'all'] as const)
          .map((m) => `<button class="pl-mode${mode === m ? ' on' : ''}" data-mode="${m}" aria-pressed="${mode === m}">${MODE_LABEL[m]}</button>`)
          .join('')}</div>
        ${rosterToolsHtml()}
        ${userBadge()}</header>
      <section class="panel pl-bar">
        <button class="nav pl-nav" ${prev ? `data-goto="${prev.periodId}"` : 'disabled'} aria-label="上一期">◀</button>
        <span class="pl-period">${mmdd(w.startDate)} – ${mmdd(w.endDate)}</span>
        ${annualSummary(v)}
        <button class="nav pl-nav" ${next ? `data-goto="${next.periodId}"` : 'disabled'} aria-label="下一期">▶</button>
      </section>
      ${v.published ? '<section class="panel"><p class="notice">這一期已發佈，預排休只能檢視。</p></section>' : ''}
      ${readOnly ? '<section class="panel"><p class="fine">主管檢視模式：只能查看，不能修改。</p></section>' : ''}
      <section class="panel pl-help">
        <p class="fine">${
          readOnly || v.published
            ? '格子內容：休＝指定休假　特＝特休　年＝年假　早／晚＝只上早班／晚班　×＝不排這個班　加＝加班報名（早班、晚班可同時報名）。'
            : '點一下＝休（再點一下清除）。快速點兩下、長按（或滑鼠右鍵）＝開選單：休假、早班、晚班、特休、年假、加班。'
        }</p>
        <p class="pl-legend">${(["designated", "special", "annual"] as const).map((k) => `<span class="pl-key pl-${k}">${LEAVE_SHORT[k]}</span>${LEAVE_NAME[k]}`).join(" ")}（以上整天，兩格都標） <span class="pl-key pl-only pl-early">早</span>只上早班 <span class="pl-key pl-only pl-late">晚</span>只上晚班 <span class="pl-key pl-blocked">×</span>不排這個班 <span class="pl-key pl-overtime">加</span>加班（記在該班別的格子） <span class="pl-key pl-pending">虛線</span>待核准</p>
        ${specialSummary(v)}
        <p class="fine">姓名旁「3/6」＝指定休假＋特休天數／每期上限（＋N＝年假，不計入上限）；格子下方＝當天休假總人數；超過每日上限（藥師、助理各有上限）時改紅字顯示「藥師+助理」。日期底色：紅＝國定假日、紫＝加班日、橘＝只開早班。</p>
      </section>
      ${notice ? `<section class="panel result">${notice}</section>` : ''}
      <div class="pl-scroll${mode === 'all' ? '' : ' pl-single'} pl-has-al">
        ${mode !== 'late' ? gridHtml(v, 'early') : ''}
        ${mode !== 'early' ? gridHtml(v, 'late') : ''}
      </div>
      ${warningsHtml(v)}
      ${menuHtml()}`;
    // The page redraws after every change: keep the reader where they were.
    const fresh = app.querySelector<HTMLElement>('.pl-scroll');
    if (keep.had) {
      if (fresh) fresh.scrollLeft = keep.left;
      window.scrollTo(0, keep.top);
    }
    fit();
  };

  /**
   * One shift only: stretch its grid down to the bottom of the window (the rows share
   * the extra height, so the cells grow). Never shorter than the natural height.
   */
  const fit = () => {
    const wrap = app.querySelector<HTMLElement>('.pl-scroll');
    const table = wrap?.querySelector<HTMLElement>('.pl-grid');
    if (!wrap || !table) return;
    table.style.height = '';
    if (mode === 'all') return;
    const room = window.innerHeight - wrap.getBoundingClientRect().top - 12 - 8;
    if (room > table.offsetHeight) table.style.height = `${room}px`;
  };
  /**
   * After a 早班 / 晚班 / 全部 press: scroll so the grid starts right under the sticky title bar (its
   * date header is the first thing visible; the help text and summaries above are scrolled away).
   * The single-shift grid is stretched to the window from where it now starts, so fit() runs after
   * the first scroll and the scroll is repeated once the page has its final height.
   */
  const alignGrid = () => {
    const wrap = app.querySelector<HTMLElement>('.pl-scroll');
    if (!wrap) return;
    const bar = app.querySelector<HTMLElement>('header');
    const go = () => window.scrollTo(0, Math.max(0, wrap.getBoundingClientRect().top + window.scrollY - (bar?.offsetHeight ?? 0)));
    go();
    fit();
    go();
  };
  const onResize = () => fit();
  window.addEventListener('resize', onResize);

  // ---- loading and saving ----

  let periodId: string | undefined;
  const reload = async () => {
    view = await api.view(periodId);
    periodId = view.window.periodId;
    render();
  };

  const fail = (err: unknown) => {
    notice = `<p class="error">${esc((err as Error).message)}</p>`;
  };

  /** Shows the change at once, then sends it; a refusal puts the page back as the server has it. */
  const apply = (staffId: string, date: string, mark: PreLeaveMark | '') => {
    if (!view || readOnly || view.published) return;
    const v = view;
    const i = v.dates.findIndex((d) => d.date === date);
    const person = v.people.find((p) => p.staffId === staffId);
    if (!person || i < 0) return;
    // Mistakes the page can tell without asking the server.
    const reason = refusal(v, staffId, date, mark);
    if (reason) {
      if (menu) menu.reason = reason; // shown inside the open menu
      else notice = `<p class="error">${esc(reason)}</p>`;
      render();
      return;
    }
    notice = '';
    menu = null;
    const ot = optimisticOvertime(person.overtime[i], mark);
    if (ot === undefined) person.cells[i] = optimistic(mark);
    else person.overtime[i] = ot;
    render();
    pendingWrites++;
    queue = queue.then(async () => {
      try {
        const res = await api.set({ periodId: v.window.periodId, staffId, date, mark });
        const target = view?.people.find((p) => p.staffId === staffId);
        if (view === v && target) {
          target.cells[i] = res.cell;
          target.overtime[i] = res.overtime;
        }
      } catch (err) {
        fail(err);
        await reload().catch(() => undefined);
      } finally {
        pendingWrites--;
        // Redraw with the server's ids once the last queued change is in.
        if (view === v || !pendingWrites) render();
      }
    });
  };

  /** 剩餘年假 ±1: shown at once, saved in order with the cell changes; a refusal puts the page back as the server has it. */
  const stepAnnual = (staffId: string, delta: number) => {
    const v = view;
    const person = v?.people.find((p) => p.staffId === staffId);
    if (!v || !person || !api.setAnnual || !v.canSetAnnual || v.published) return;
    const days = Math.min(v.dates.length, Math.max(0, person.annual.remaining + delta));
    if (days === person.annual.remaining) return;
    person.annual = { ...person.annual, remaining: days, isDefault: false, toPlace: Math.max(0, days - person.annual.manual), over: person.annual.manual > days };
    notice = '';
    render();
    pendingWrites++;
    queue = queue.then(async () => {
      try {
        const acc = await api.setAnnual!({ periodId: v.window.periodId, staffId, days });
        const target = view?.people.find((p) => p.staffId === staffId);
        if (view === v && target) target.annual = acc;
      } catch (err) {
        fail(err);
        await reload().catch(() => undefined);
      } finally {
        pendingWrites--;
        if (view === v || !pendingWrites) render();
      }
    });
  };

  const refusal = (v: PreLeaveView, staffId: string, date: string, mark: PreLeaveMark | ''): string =>
    markRefusal(v.people.find((p) => p.staffId === staffId)!, v.dates.find((d) => d.date === date)!, mark, cellAt(staffId, date), overtimeAt(staffId, date));

  // ---- gestures ----

  /** One finger / mouse press on a cell: tap, double tap, or long press. */
  let press: { td: HTMLElement; x: number; y: number; timer: number; long: boolean } | null = null;
  let lastTap: { key: string; at: number; timer: number } | null = null;
  const keyOf = (td: HTMLElement) => `${td.dataset.staff}|${td.dataset.date}`;

  const gridOf = (td: HTMLElement): ShiftCode => (td.dataset.grid === 'late' ? 'late' : 'early');
  const openMenu = (staffId: string, date: string, grid: ShiftCode) => {
    if (!view || readOnly || view.published) return;
    hl = highlightAfterCellUse(hl, staffId, date);
    menu = { staffId, date, grid, reason: '' };
    render();
  };

  // A tap removes what the cell shows in ITS grid: this grid's 加班 first, then the cell's own mark, else 休.
  const tapOnce = (staffId: string, date: string, grid: ShiftCode) => {
    hl = highlightAfterCellUse(hl, staffId, date);
    if (overtimeAt(staffId, date)?.[grid]) apply(staffId, date, clearOvertimeMark(grid));
    else apply(staffId, date, cellAt(staffId, date) ? '' : 'designated');
  };

  const cellOfEvent = (e: Event) => (e.target as HTMLElement).closest<HTMLElement>('td.pl-cell:not(.pl-closed)');

  const onDown = (e: PointerEvent) => {
    const td = cellOfEvent(e);
    if (!td || readOnly || menu || e.button > 0) return;
    if (press) clearTimeout(press.timer);
    const p = { td, x: e.clientX, y: e.clientY, long: false, timer: 0 };
    p.timer = window.setTimeout(() => {
      p.long = true;
      if (lastTap) clearTimeout(lastTap.timer);
      lastTap = null;
      openMenu(td.dataset.staff!, td.dataset.date!, gridOf(td));
    }, LONG_PRESS_MS);
    press = p;
  };
  const onMove = (e: PointerEvent) => {
    if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > MOVE_PX) {
      clearTimeout(press.timer);
      press = null; // scrolling
    }
  };
  const onCancel = () => {
    if (press) clearTimeout(press.timer);
    press = null;
  };
  const onUp = (e: PointerEvent) => {
    const p = press;
    press = null;
    if (!p) return;
    clearTimeout(p.timer);
    if (p.long || cellOfEvent(e) !== p.td) return;
    const key = keyOf(p.td);
    if (lastTap && lastTap.key === key && Date.now() - lastTap.at < DOUBLE_TAP_MS) {
      clearTimeout(lastTap.timer);
      lastTap = null;
      openMenu(p.td.dataset.staff!, p.td.dataset.date!, gridOf(p.td));
      return;
    }
    if (lastTap) clearTimeout(lastTap.timer);
    const { staff, date } = p.td.dataset;
    const grid = gridOf(p.td);
    // The single tap waits a moment to see whether a second one follows.
    const timer = window.setTimeout(() => {
      lastTap = null;
      tapOnce(staff!, date!, grid);
    }, DOUBLE_TAP_MS);
    lastTap = { key, at: Date.now(), timer };
  };
  const onContext = (e: MouseEvent) => {
    const td = cellOfEvent(e);
    if (!td || readOnly) return;
    e.preventDefault(); // right click, or the long press of Android / desktop browsers
    if (press) clearTimeout(press.timer);
    press = null;
    if (!menu) openMenu(td.dataset.staff!, td.dataset.date!, gridOf(td));
  };
  const onKey = (e: KeyboardEvent) => {
    if (menu) {
      if (e.key === 'Escape') {
        menu = null;
        render();
      }
      return;
    }
    const td = (e.target as HTMLElement).closest<HTMLElement>('td.pl-cell:not(.pl-closed)');
    if (!td || readOnly) return;
    if (e.key === 'Enter' && e.shiftKey) openMenu(td.dataset.staff!, td.dataset.date!, gridOf(td));
    else if (e.key === 'Enter' || e.key === ' ') tapOnce(td.dataset.staff!, td.dataset.date!, gridOf(td));
    else return;
    e.preventDefault();
  };

  const onClick = (e: MouseEvent) => {
    // 列印 / 下載圖片 in the title bar: the period and the 早班 / 晚班 / 全部 filter on screen, with the palette as saved.
    const tool = rosterToolClick(e.target as HTMLElement, view ? preLeaveSource(view, mode) : null);
    if (tool) {
      void tool.then((note) => {
        if (!note) return;
        notice = `<p class="ok">${note}</p>`;
        render();
      });
      return;
    }
    // A name or date header lights its row / column in both grids; never edits a cell.
    const h = (e.target as HTMLElement).closest('.pl-al-b') ? null : (e.target as HTMLElement).closest<HTMLElement>('th[data-hl-staff], th[data-hl-date]');
    if (h && !menu) {
      hl = toggleHighlight(hl, h.dataset.hlStaff ? { kind: 'row', staffId: h.dataset.hlStaff } : { kind: 'col', date: h.dataset.hlDate! });
      render();
      return;
    }
    if (hl && !menu) {
      // A click on a cell outside the lit row / column (even a locked one) or on blank page clears the highlight.
      const td = (e.target as HTMLElement).closest<HTMLElement>('td.pl-cell');
      const inBlank = !(e.target as HTMLElement).closest('table, button, .pl-overlay');
      const next = td ? highlightAfterCellUse(hl, td.dataset.staff!, td.dataset.date!) : inBlank ? null : hl;
      if (next !== hl) {
        hl = next;
        render();
        return;
      }
    }
    const t = (e.target as HTMLElement).closest<HTMLElement>('button, .pl-overlay');
    if (!t) return;
    if (t.dataset.al) {
      stepAnnual(t.dataset.alStaff!, Number(t.dataset.al));
    } else if (t.hasAttribute('data-back')) {
      detach();
      onDone();
    } else if (t.dataset.mode) {
      mode = parseGridMode(t.dataset.mode);
      saveMode(mode);
      menu = null;
      render();
      alignGrid();
    } else if (t.dataset.goto) {
      periodId = t.dataset.goto;
      hl = null;
      notice = '';
      void reload().catch((err) => {
        fail(err);
        render();
      });
    } else if (t.dataset.markRefused !== undefined && menu) {
      menu.reason = t.dataset.markRefused;
      render();
    } else if (t.dataset.mark !== undefined && menu) {
      const { staffId, date } = menu;
      const mark = t.dataset.mark as PreLeaveMark | '';
      const here = cellAt(staffId, date);
      if (mark && !mark.startsWith('clear') && mark === markOf(here) && !(here?.kind === 'leave' && here.auto)) {
        menu = null; // choosing what is already there
        render();
      } else apply(staffId, date, mark);
    } else if (t.hasAttribute('data-menu-close') && (t.tagName === 'BUTTON' || e.target === t)) {
      menu = null;
      render();
    }
  };

  const detach = () => {
    app.removeEventListener('click', onClick);
    app.removeEventListener('pointerdown', onDown);
    app.removeEventListener('pointermove', onMove);
    app.removeEventListener('pointerup', onUp);
    app.removeEventListener('pointercancel', onCancel);
    app.removeEventListener('contextmenu', onContext);
    app.removeEventListener('keydown', onKey);
    if (press) clearTimeout(press.timer);
    if (lastTap) clearTimeout(lastTap.timer);
    window.removeEventListener('resize', onResize);
    setPageCtrlPrint(null);
    document.body.classList.remove('roster');
  };

  app.addEventListener('click', onClick);
  app.addEventListener('pointerdown', onDown);
  app.addEventListener('pointermove', onMove);
  app.addEventListener('pointerup', onUp);
  app.addEventListener('pointercancel', onCancel);
  app.addEventListener('contextmenu', onContext);
  app.addEventListener('keydown', onKey);

  document.body.classList.add('roster'); // the grid needs the full width
  setPageCtrlPrint(() => (view ? preLeaveSource(view, mode) : null)); // Ctrl+P prints the grids on screen
  app.innerHTML = '<div class="center"><p>讀取中…</p></div>';
  reload().then(toTop, (err) => {
    app.innerHTML = `<div class="center"><p class="error">${esc((err as Error).message)}</p><button class="primary" data-back>返回</button></div>`;
  });
  return { refresh: reload };
}
