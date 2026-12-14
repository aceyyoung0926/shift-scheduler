import { preLeaveWarnings, type PreLeaveCell, type PreLeaveMark, type PreLeaveView } from '../../src/app/preLeave';
import type { LeaveType, ShiftCode } from '../../src/domain/types';
import { toTop, userBadge } from './ui';

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];
const LEAVE_LABEL: Record<LeaveType, string> = { designated: '休', special: '特', annual: '年' };
const LEAVE_NAME: Record<LeaveType, string> = { designated: '休假', special: '特休', annual: '年假' };
const SHIFT_NAME: Record<ShiftCode, string> = { early: '早班', late: '晚班' };
const SPECIAL_TAG = { holiday: '假', earlyOnly: '早', overtime: '加' } as const;
const SPECIAL_TITLE = { holiday: '國定假日', earlyOnly: '只開早班', overtime: '加班日' } as const;

/** Two taps within this many ms = a double tap; a press held this long = a long press. */
const DOUBLE_TAP_MS = 300;
const LONG_PRESS_MS = 500;
/** A finger that moves this far is scrolling, not tapping. */
const MOVE_PX = 10;

export interface PreLeaveApi {
  view(periodId?: string): Promise<PreLeaveView>;
  set(p: { periodId: string; staffId: string; date: string; mark: PreLeaveMark | '' }): Promise<{ cell: PreLeaveCell | null }>;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const mmdd = (iso: string) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;

/** Text and class of a filled cell. */
export function cellFace(c: PreLeaveCell | null): { text: string; cls: string; title: string } {
  if (!c) return { text: '', cls: '', title: '' };
  if (c.kind === 'leave') {
    const pending = c.status === 'pending';
    return {
      text: LEAVE_LABEL[c.type],
      cls: `pl-${c.type}${pending ? ' pl-pending' : ''}`,
      title: `${LEAVE_NAME[c.type]}${pending ? '（待核准）' : ''}`,
    };
  }
  if (c.kind === 'only') return { text: c.shift === 'early' ? '早' : '晚', cls: `pl-only pl-${c.shift}`, title: `只上${SHIFT_NAME[c.shift]}（不排${SHIFT_NAME[c.shift === 'early' ? 'late' : 'early']}）` };
  if (c.kind === 'overtime') return { text: '加', cls: 'pl-overtime', title: `加班（${SHIFT_NAME[c.shift]}）` };
  return { text: '×', cls: 'pl-blocked', title: '早晚班都不排' };
}

/** The mark that goes with a filled cell (to tell whether a menu item is the current one). */
export function markOf(c: PreLeaveCell | null): PreLeaveMark | '' {
  if (!c) return '';
  if (c.kind === 'leave') return c.type;
  if (c.kind === 'only') return c.shift === 'early' ? 'earlyOnly' : 'lateOnly';
  if (c.kind === 'overtime') return c.shift === 'early' ? 'overtimeEarly' : 'overtimeLate';
  return '';
}

/** The cell a mark will show, before the server answers. */
function optimistic(mark: PreLeaveMark | ''): PreLeaveCell | null {
  if (!mark) return null;
  if (mark === 'designated' || mark === 'special' || mark === 'annual') return { kind: 'leave', id: '', type: mark, status: 'approved' };
  if (mark === 'earlyOnly') return { kind: 'only', shift: 'early' };
  if (mark === 'lateOnly') return { kind: 'only', shift: 'late' };
  return { kind: 'overtime', id: '', shift: mark === 'overtimeEarly' ? 'early' : 'late' };
}

/**
 * 預排休 (店長): the whole period on one grid. One tap on an empty cell = 休,
 * one tap on a filled cell clears it; a double tap, a long press, a right
 * click, or Shift+Enter opens the menu (休假 / 早班 / 晚班 / 特休 / 年假 / 加班 / 清除).
 * `readOnly`: the same grid without any way to change it (no longer used for the 主管, who edits too).
 */
export function showPreLeavePage(app: HTMLElement, api: PreLeaveApi, onDone: () => void, readOnly = false): { refresh: () => Promise<void> } {
  let view: PreLeaveView | null = null;
  let notice = '';
  let menu: { staffId: string; date: string; reason: string } | null = null;
  /** Cell changes go to the server one after another, in the order they were made. */
  let queue: Promise<void> = Promise.resolve();
  let pendingWrites = 0;

  const cellAt = (staffId: string, date: string) => {
    if (!view) return null;
    return view.people.find((p) => p.staffId === staffId)?.cells[view.dates.findIndex((d) => d.date === date)] ?? null;
  };

  // ---- drawing ----

  const gridHtml = (v: PreLeaveView): string => {
    const warn = preLeaveWarnings(v);
    const dayOver = new Set(warn.days.map((w) => `${w.date}/${w.role}`));
    const otOver = new Set(warn.overtime.map((w) => `${w.date}/${w.shift}`));
    const personOver = new Set(warn.people.map((w) => w.staffId));
    // A new week starts at every Monday column (the paper form's thick line).
    const wk = (i: number) => (v.dates[i].weekday === 0 ? ' pl-wk' : '');

    // Week header: the first week may be short only if the period does not start on a Monday.
    const weeks: string[] = [];
    let n = 0;
    for (let i = 0; i < v.dates.length; ) {
      const span = Math.min(v.dates[i].weekday === 0 ? 7 : 7 - v.dates[i].weekday, v.dates.length - i);
      weeks.push(`<th class="pl-week pl-wk" colspan="${span}">第 ${++n} 週</th>`);
      i += span;
    }

    const head = `<tr><th class="pl-name"></th>${weeks.join('')}</tr>
      <tr><th class="pl-name"></th>${v.dates
        .map((d, i) => {
          const sp = d.special;
          const tag = sp ? `<span class="sp sp-${sp.kind}" title="${esc(SPECIAL_TITLE[sp.kind] + (sp.note ? `：${sp.note}` : ''))}">${SPECIAL_TAG[sp.kind]}</span>` : '';
          return `<th class="pl-date${d.weekday >= 5 ? ' we' : ''}${wk(i)}">${mmdd(d.date)}<br><small>${WEEKDAYS[d.weekday]}</small>${tag}</th>`;
        })
        .join('')}</tr>
      <tr class="pl-count"><th class="pl-name">休假人數</th>${v.dates
        .map((d, i) => {
          const off = (role: 'pharmacist' | 'assistant') => v.people.filter((p) => p.role === role && p.cells[i]?.kind === 'leave').length;
          const part = (role: 'pharmacist' | 'assistant', label: string) => {
            const bad = dayOver.has(`${d.date}/${role}`);
            return `<span class="${bad ? 'pl-bad' : ''}" title="${label}休假 ${off(role)}／上限 ${v.caps[role][i]}">${off(role)}/${v.caps[role][i]}</span>`;
          };
          return `<td class="${wk(i)}">${part('pharmacist', '藥師')}${part('assistant', '助理')}</td>`;
        })
        .join('')}</tr>`;

    const rows = v.people
      .map((p, pi) => {
        const designated = p.cells.filter((c) => c?.kind === 'leave' && (c.type === 'designated' || c.type === 'special')).length;
        const other = p.cells.filter((c) => c?.kind === 'leave' && c.type === 'annual').length;
        const bad = personOver.has(p.staffId);
        const sep = pi > 0 && p.role !== v.people[pi - 1].role ? ' pl-role-gap' : '';
        return `<tr class="pl-row ${p.role}${sep}"><th class="pl-name"><span class="pl-who">${esc(p.name)}</span>
          <span class="pl-sum${bad ? ' pl-bad' : ''}" title="指定休假＋特休 ${designated}／上限 ${v.designatedCap}${other ? `；年假 ${other} 天（不計入上限）` : ''}">${designated}/${v.designatedCap}${other ? `<small>＋${other}</small>` : ''}</span></th>
          ${p.cells
            .map((c, i) => {
              const f = cellFace(c);
              const ot = c?.kind === 'overtime' && otOver.has(`${v.dates[i].date}/${c.shift}`);
              const cls = ['pl-cell', f.cls, v.dates[i].weekday >= 5 ? 'we' : '', wk(i).trim(), ot ? 'pl-bad-cell' : ''].filter(Boolean).join(' ');
              return `<td class="${cls}" data-staff="${p.staffId}" data-date="${v.dates[i].date}" tabindex="0" title="${esc(f.title)}">${f.text}</td>`;
            })
            .join('')}</tr>`;
      })
      .join('');
    return `<div class="pl-wrap"><table class="pl-grid">${head}${rows}</table></div>`;
  };

  const warningsHtml = (v: PreLeaveView): string => {
    const w = preLeaveWarnings(v);
    const name = (id: string) => v.people.find((p) => p.staffId === id)?.name ?? id;
    const lines = [
      ...w.days.map((x) => `${mmdd(x.date)}（${WEEKDAYS[v.dates.find((d) => d.date === x.date)!.weekday]}）${x.role === 'pharmacist' ? '藥師' : '助理'}休 ${x.taken} 人，每日上限 ${x.cap}`),
      ...w.people.map((x) => `${esc(name(x.staffId))} 指定休假＋特休 ${x.designated} 天，每期上限 ${x.cap}`),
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
    const now = markOf(cellAt(menu.staffId, menu.date));
    const item = (mark: PreLeaveMark, label: string, extra = '') =>
      `<button class="pl-item${now === mark ? ' on' : ''}${extra}" data-mark="${mark}">${label}</button>`;
    const overtime = day.special?.kind === 'overtime';
    const canEarly = person.allowedShifts.includes('early');
    const canLate = person.allowedShifts.includes('late');
    const both = canEarly && canLate;
    const ot: string[] = [];
    if (!overtime) ot.push(`<button class="pl-item off" data-mark-refused="這天不是加班日，不能報名加班">加班</button>`);
    else {
      if (canEarly) ot.push(item('overtimeEarly', both ? '加班・早' : '加班'));
      if (canLate) ot.push(item('overtimeLate', both ? '加班・晚' : '加班'));
    }
    return `<div class="pl-overlay" data-menu-close><div class="pl-menu" role="dialog" aria-label="選擇標記">
        <h3>${esc(person.name)}　${mmdd(day.date)}（${WEEKDAYS[day.weekday]}）</h3>
        <div class="pl-items">
          ${item('designated', '休假', ' t-designated')}${item('earlyOnly', '早班', ' t-early')}${item('lateOnly', '晚班', ' t-late')}
          ${item('special', '特休', ' t-special')}${item('annual', '年假', ' t-annual')}${ot.join('')}
        </div>
        ${menu.reason ? `<p class="error">${esc(menu.reason)}</p>` : ''}
        <p class="fine">早班＝這天只上早班（不排晚班）；晚班＝這天只上晚班。</p>
        <div class="pl-menu-actions">
          ${now ? '<button class="primary small danger" data-mark="">清除</button>' : ''}
          <button class="primary small" data-menu-close>關閉</button>
        </div></div></div>`;
  };

  const render = () => {
    if (!view) return;
    const v = view;
    const wrap = app.querySelector<HTMLElement>('.pl-wrap');
    const keep = wrap ? { left: wrap.scrollLeft, top: wrap.scrollTop } : null;
    const idx = v.windows.findIndex((w) => w.periodId === v.window.periodId);
    const prev = v.windows[idx - 1];
    const next = v.windows[idx + 1];
    const w = v.window;
    const state = w.state === 'open' ? '登記中' : w.state === 'closed' ? '登記已截止' : '登記尚未開放（店長可先排）';
    app.innerHTML = `
      <header><button class="nav" data-back aria-label="返回">✕</button>
        <div class="title"><h1>預排休</h1><small>${mmdd(w.startDate)} – ${mmdd(w.endDate)}・${state}</small></div>
        ${userBadge()}</header>
      <section class="panel pl-bar">
        <button class="nav pl-nav" ${prev ? `data-goto="${prev.periodId}"` : 'disabled'} aria-label="上一期">◀</button>
        <span class="pl-period">${mmdd(w.startDate)} – ${mmdd(w.endDate)}</span>
        <button class="nav pl-nav" ${next ? `data-goto="${next.periodId}"` : 'disabled'} aria-label="下一期">▶</button>
      </section>
      ${v.published ? '<section class="panel"><p class="notice">這一期已發佈，預排休只能檢視。</p></section>' : ''}
      ${readOnly ? '<section class="panel"><p class="fine">主管檢視模式：只能查看，不能修改。</p></section>' : ''}
      <section class="panel pl-help">
        <p class="fine">${
          readOnly || v.published
            ? '格子內容：休＝指定休假　特＝特休　年＝年假　早／晚＝只上早班／晚班　加＝加班報名。'
            : '點一下＝休（再點一下清除）。快速點兩下、長按（或滑鼠右鍵）＝開選單：休假、早班、晚班、特休、年假、加班。'
        }</p>
        <p class="pl-legend"><span class="pl-key pl-designated">休</span>指定休假 <span class="pl-key pl-special">特</span>特休 <span class="pl-key pl-annual">年</span>年假 <span class="pl-key pl-only pl-early">早</span>只上早班 <span class="pl-key pl-only pl-late">晚</span>只上晚班 <span class="pl-key pl-overtime">加</span>加班 <span class="pl-key pl-pending">虛線</span>待核准</p>
        <p class="fine">每人格子旁「3/6」＝指定休假＋特休天數／每期上限（＋N＝年假，不計入上限）；上方「助 2/2」＝當天助理休假人數／上限。紅色＝超過。</p>
      </section>
      ${notice ? `<section class="panel result">${notice}</section>` : ''}
      ${gridHtml(v)}
      ${warningsHtml(v)}
      ${menuHtml()}`;
    const fresh = app.querySelector<HTMLElement>('.pl-wrap');
    if (fresh && keep) {
      fresh.scrollLeft = keep.left;
      fresh.scrollTop = keep.top;
    }
  };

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
      notice = `<p class="error">${esc(reason)}</p>`;
      render();
      return;
    }
    notice = '';
    menu = null;
    person.cells[i] = optimistic(mark);
    render();
    pendingWrites++;
    queue = queue.then(async () => {
      try {
        const res = await api.set({ periodId: v.window.periodId, staffId, date, mark });
        const target = view?.people.find((p) => p.staffId === staffId);
        if (view === v && target) target.cells[i] = res.cell;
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

  const refusal = (v: PreLeaveView, staffId: string, date: string, mark: PreLeaveMark | ''): string => {
    const person = v.people.find((p) => p.staffId === staffId)!;
    const day = v.dates.find((d) => d.date === date)!;
    if (mark === 'earlyOnly' || mark === 'lateOnly') {
      const keep: ShiftCode = mark === 'earlyOnly' ? 'early' : 'late';
      if (!person.allowedShifts.includes(keep)) return `${person.name} 不能上${SHIFT_NAME[keep]}`;
      if (person.allowedShifts.length < 2) return `${person.name} 本來就只上${SHIFT_NAME[keep]}，不用另外標`;
    }
    if (mark === 'overtimeEarly' || mark === 'overtimeLate') {
      if (day.special?.kind !== 'overtime') return `${mmdd(date)} 不是加班日，不能報名加班`;
      const shift: ShiftCode = mark === 'overtimeEarly' ? 'early' : 'late';
      if (!person.allowedShifts.includes(shift)) return `${person.name} 不能上${SHIFT_NAME[shift]}`;
    }
    return '';
  };

  // ---- gestures ----

  /** One finger / mouse press on a cell: tap, double tap, or long press. */
  let press: { td: HTMLElement; x: number; y: number; timer: number; long: boolean } | null = null;
  let lastTap: { key: string; at: number; timer: number } | null = null;
  const keyOf = (td: HTMLElement) => `${td.dataset.staff}|${td.dataset.date}`;

  const openMenu = (staffId: string, date: string) => {
    if (!view || readOnly || view.published) return;
    menu = { staffId, date, reason: '' };
    render();
  };

  const tapOnce = (staffId: string, date: string) => {
    apply(staffId, date, cellAt(staffId, date) ? '' : 'designated');
  };

  const cellOfEvent = (e: Event) => (e.target as HTMLElement).closest<HTMLElement>('td.pl-cell');

  const onDown = (e: PointerEvent) => {
    const td = cellOfEvent(e);
    if (!td || readOnly || menu || e.button > 0) return;
    if (press) clearTimeout(press.timer);
    const p = { td, x: e.clientX, y: e.clientY, long: false, timer: 0 };
    p.timer = window.setTimeout(() => {
      p.long = true;
      if (lastTap) clearTimeout(lastTap.timer);
      lastTap = null;
      openMenu(td.dataset.staff!, td.dataset.date!);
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
      openMenu(p.td.dataset.staff!, p.td.dataset.date!);
      return;
    }
    if (lastTap) clearTimeout(lastTap.timer);
    const { staff, date } = p.td.dataset;
    // The single tap waits a moment to see whether a second one follows.
    const timer = window.setTimeout(() => {
      lastTap = null;
      tapOnce(staff!, date!);
    }, DOUBLE_TAP_MS);
    lastTap = { key, at: Date.now(), timer };
  };
  const onContext = (e: MouseEvent) => {
    const td = cellOfEvent(e);
    if (!td || readOnly) return;
    e.preventDefault(); // right click, or the long press of Android / desktop browsers
    if (press) clearTimeout(press.timer);
    press = null;
    if (!menu) openMenu(td.dataset.staff!, td.dataset.date!);
  };
  const onKey = (e: KeyboardEvent) => {
    if (menu) {
      if (e.key === 'Escape') {
        menu = null;
        render();
      }
      return;
    }
    const td = (e.target as HTMLElement).closest<HTMLElement>('td.pl-cell');
    if (!td || readOnly) return;
    if (e.key === 'Enter' && e.shiftKey) openMenu(td.dataset.staff!, td.dataset.date!);
    else if (e.key === 'Enter' || e.key === ' ') tapOnce(td.dataset.staff!, td.dataset.date!);
    else return;
    e.preventDefault();
  };

  const onClick = (e: MouseEvent) => {
    const t = (e.target as HTMLElement).closest<HTMLElement>('button, .pl-overlay');
    if (!t) return;
    if (t.hasAttribute('data-back')) {
      detach();
      onDone();
    } else if (t.dataset.goto) {
      periodId = t.dataset.goto;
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
      if (mark && mark === markOf(cellAt(staffId, date))) {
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
  app.innerHTML = '<div class="center"><p>讀取中…</p></div>';
  reload().then(toTop, (err) => {
    app.innerHTML = `<div class="center"><p class="error">${esc((err as Error).message)}</p><button class="primary" data-back>返回</button></div>`;
  });
  return { refresh: reload };
}
