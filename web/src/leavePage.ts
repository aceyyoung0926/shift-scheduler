import type { BatchResult, DayEntry, DayStatus, RegistrationView } from '../../src/app/leave';
import type { OvertimeEntry } from '../../src/app/overtime';
import type { LeaveStatus, LeaveType, ShiftCode, SpecialDayKind } from '../../src/domain/types';

import { pageToolsHtml, type ToolButton } from './rosterTools';
import { LEAVE_NAME } from './leavePalette';
import { type PageHandle } from './refreshPage';
import { toTop, userBadge } from './ui';

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];
const TYPE_LABEL: Record<LeaveType, string> = LEAVE_NAME;
const SHIFT_LABEL: Record<ShiftCode, string> = { early: '早班', late: '晚班' };
const SPECIAL_LABEL: Record<SpecialDayKind, string> = { holiday: '國定假日', earlyOnly: '只開早班', overtime: '加班日' };
const STATUS_LABEL: Partial<Record<LeaveStatus, string>> = { active: '已登記', pending: '待核准', approved: '已核准' };

/** Calendar label for own leave: the kind for 特休/年假, then the status. */
function mineLabel(type: LeaveType, status: LeaveStatus): string {
  if (type === 'designated') return STATUS_LABEL[status] ?? '已登記';
  const kind = type === 'special' ? '特休' : '年假';
  return status === 'pending' ? `${kind}待核` : kind;
}

export interface LeaveApi {
  registration(): Promise<RegistrationView>;
  dayList(date: string): Promise<DayEntry[]>;
  registerMany(dates: string[], type: LeaveType): Promise<BatchResult[]>;
  cancelMany(leaveIds: string[]): Promise<BatchResult[]>;
  overtimeList(date: string): Promise<OvertimeEntry[]>;
  signupOvertime(date: string, shift: ShiftCode): Promise<unknown>;
  cancelOvertime(signupId: string): Promise<unknown>;
}

/** The shifts the viewer signed up for on an overtime day (none, one or both). */
function signedShifts(d: DayStatus): ShiftCode[] {
  if (!d.overtime) return [];
  return (['early', 'late'] as const).filter((s) => d.overtime![s].mine);
}

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

const mmdd = (iso: string) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;

/** "M/D HH:MM" (or with seconds) in Taipei time. */
function taipeiTime(ms: number | string, seconds = false): string {
  const d = new Date(ms);
  const parts = new Intl.DateTimeFormat('zh-TW', {
    timeZone: 'Asia/Taipei',
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: seconds ? '2-digit' : undefined,
    hour12: false,
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('month')}/${get('day')} ${get('hour')}:${get('minute')}${seconds ? ':' + get('second') : ''}`;
}

/**
 * `picked`: chosen to register; `over`: chosen but past the designated-leave
 * quota; `cancelling`: own day chosen to cancel.
 */
function cellHtml(d: DayStatus, viewing: boolean, picked: boolean, over: boolean, cancelling: boolean): string {
  let label: string;
  let cls = d.special ? ` sp-${d.special.kind}` : '';
  // Holidays and early-only days keep normal leave registration, with a tag.
  const tag = d.special && d.special.kind !== 'overtime' ? `<span class="t">${esc(d.special.note || SPECIAL_LABEL[d.special.kind])}</span>` : '';
  if (d.overtime) {
    // Overtime days take sign-ups, not leave.
    const mine = signedShifts(d);
    label = mine.length ? `加班${mine.map((s) => SHIFT_LABEL[s][0]).join('')}` : '加班日';
    cls += mine.length ? ' ot-mine' : ' ot';
  } else if (d.mine && cancelling) {
    label = '✕ 要取消';
    cls += ' mine cancelling';
  } else if (d.mine) {
    label = mineLabel(d.mine.type, d.mine.status);
    // Colour by kind and stage (manager's palette): t-<type> st-<status>.
    cls += ` mine t-${d.mine.type} st-${d.mine.status}`;
  } else if (d.full) {
    label = '已額滿';
    cls += ' full';
  } else if (picked && over) {
    label = '超過預排天數';
    cls += ' picked over';
  } else if (picked) {
    label = '✓ 已選';
    cls += ' picked';
  } else {
    label = `剩 ${d.cap - d.taken}`;
  }
  return `<button class="cal-day ${cls}${d.weekday >= 5 ? ' we' : ''}${viewing ? ' sel' : ''}" data-day="${d.date}">
    <span class="d">${mmdd(d.date)}</span><span class="s">${label}</span>${tag}</button>`;
}

/**
 * Leave registration: calendar of the next period for the colleague's role.
 * Tap free days to pick several, then register them in one go; tapping a day
 * also shows who registered it first. Own days can be cancelled from there.
 */
/** 休假登記 title bar: 清除 / 登記 / 取消 appear once days are picked. */
export function leaveTools(s: { picked: number; toCancel: number; busy: boolean }): ToolButton[] {
  if (!s.picked && !s.toCancel) return [];
  const label = (text: string) => (s.busy ? '處理中…' : text);
  return [
    { attr: 'data-clear', label: '清除' },
    ...(s.picked ? [{ attr: 'data-submit', label: label('登記'), disabled: s.busy, primary: true }] : []),
    // Only cancelling: 取消休假 is what the page is for right now.
    ...(s.toCancel ? [{ attr: 'data-cancel-many', label: label('取消休假'), danger: true, disabled: s.busy, primary: !s.picked }] : []),
  ];
}

export function showLeavePage(app: HTMLElement, api: LeaveApi, onDone: () => void): PageHandle {
  let view: RegistrationView | null = null;
  let viewing: string | null = null;
  const picked = new Set<string>();
  /** Own days chosen to cancel: date -> leave id. */
  const toCancel = new Map<string, string>();
  /** Result or error of the last action; stays until the next action. */
  let notice = '';
  /** Kind of leave the next registration is for. */
  let leaveType: LeaveType = 'designated';
  let detail = '';
  let busy = false;

  const open = () => view?.window.state === 'open';
  const pickable = (d: DayStatus) => open() && !d.overtime && !d.mine && !d.full;
  const cancellable = (d: DayStatus) => open() && !d.overtime && !!d.mine && d.mine.status !== 'approved';

  const render = () => {
    if (!view) return;
    const w = view.window;
    const open = w.state === 'open';
    const left = Math.max(0, view.designatedCap - view.designatedUsed);
    const typeChips = open
      ? `<div class="chips">${(['designated', 'special', 'annual'] as const)
          .map((t) => `<button class="chip type-${t}${t === leaveType ? ' on' : ''}" data-type="${t}">${TYPE_LABEL[t]}</button>`)
          .join('')}</div>`
      : '';
    const typeNote =
      open && leaveType !== 'designated'
        ? '<p class="fine">特休、年假不佔每期指定休假天數，但佔每日名額，送出後需店長核准。</p>'
        : '';
    const status = open
      ? `<p class="notice">登記中，<strong>${taipeiTime(w.closesAt)}</strong> 截止</p>
         <p class="fine">指定休假已登記 ${view.designatedUsed} / ${view.designatedCap} 天。點空的日子可一次選多天登記；點自己已登記的日子可一次選多天取消。${
           view.days.some((d) => d.overtime) ? '紫框的是加班日：點進去報名早班、晚班或兩班都報。' : ''
         }</p>
         ${typeNote}
         ${view.annual ? `<p class="fine">年假（本季）：剩餘 ${view.annual.remaining} 天，這期已排 ${view.annual.scheduled} 天${view.annual.reserve ? '，本季保留' : ''}。</p>` : ''}`
      : `<p class="notice">下期登記將於 <strong>${taipeiTime(w.opensAt)}</strong> 開放</p>`;
    // The server registers the earliest dates first, so the quota goes to them;
    // the later picks beyond it are the ones that would need approval.
    // 特休/年假 do not use the designated quota (they are always pending).
    const overDays = new Set(leaveType === 'designated' ? [...picked].sort().slice(left) : []);
    const firstPad = view.days[0]?.weekday ?? 0;
    const cells =
      '<span></span>'.repeat(firstPad) +
      view.days
        .map((d) => cellHtml(d, d.date === viewing, picked.has(d.date), overDays.has(d.date), toCancel.has(d.date)))
        .join('');
    const over = overDays.size > 0;
    const lines = [
      picked.size ? `<strong>登記${leaveType === 'designated' ? '' : TYPE_LABEL[leaveType]} ${picked.size} 天</strong>${over ? `<br><span class="over-note">${overDays.size} 天超過預排天數（剩 ${left} 天），需店長核准</span>` : ''}` : '',
      toCancel.size ? `<strong>取消 ${toCancel.size} 天</strong>` : '',
    ].filter(Boolean);
    const bar = lines.length
      ? `<div class="pick-bar">
           <div>${lines.join('<br>')}</div>
         </div>`
      : '';
    app.innerHTML = `
      <header><button class="nav" data-back aria-label="返回">✕</button>
        <div class="title"><h1>休假登記</h1><small>${mmdd(w.startDate)} – ${mmdd(w.endDate)}</small></div>
        ${pageToolsHtml('休假登記', leaveTools({ picked: picked.size, toCancel: toCancel.size, busy }))}
        ${userBadge()}</header>
      <section class="panel status-row"><div>${status}</div>${typeChips}</section>
      ${notice ? `<section class="panel result">${notice}</section>` : ''}
      <section class="panel pick-${leaveType}">
        <div class="cal">${WEEKDAYS.map((x) => `<span class="cal-head">${x}</span>`).join('')}${cells}</div>
      </section>
      <section class="panel" data-detail>${detail || '<p class="fine">點一天查看誰已登記。</p>'}</section>
      ${bar}`;
  };

  /** Overtime day: who signed up per shift, and sign-up / cancel buttons. */
  const overtimeDetail = (d: DayStatus, list: OvertimeEntry[]): string => {
    const ot = d.overtime!;
    const isOpen = view!.window.state === 'open';
    const shifts = (['early', 'late'] as const)
      .map((shift) => {
        const slot = ot[shift];
        const names = list.filter((e) => e.shift === shift);
        const rows = names.length
          ? `<ol class="queue">${names
              .map(
                (e) => `<li class="${e.isMe ? 'me' : ''}">${esc(e.name)}${e.role === 'pharmacist' ? '（藥師）' : ''}
                  <span class="fine">${taipeiTime(e.submittedAt, true)}</span></li>`,
              )
              .join('')}</ol>`
          : '<p class="fine">還沒有人報名。</p>';
        let action = '';
        if (isOpen && slot.mine) {
          action = `<button class="primary small danger" data-ot-cancel="${esc(slot.mine)}" ${busy ? 'disabled' : ''}>取消${SHIFT_LABEL[shift]}報名</button>`;
        } else if (isOpen && slot.quota > slot.taken) {
          action = `<button class="primary small" data-ot-signup="${shift}" data-date="${d.date}" ${busy ? 'disabled' : ''}>報名${SHIFT_LABEL[shift]}</button>`;
        } else if (isOpen && slot.quota > 0) {
          action = '<p class="fine">這班已額滿。</p>';
        }
        const quota = `名額 ${slot.taken} / ${slot.quota}`;
        return `<h3>${SHIFT_LABEL[shift]}　<span class="fine">${quota}</span></h3>${rows}${action}`;
      })
      .join('');
    const note = d.special?.note ? `（${esc(d.special.note)}）` : '';
    return `<h2>${mmdd(d.date)}（${WEEKDAYS[d.weekday]}）　加班日${note}</h2>
      <p class="fine">這天不自動排班，只排有報名的人；早班、晚班可以只報一班，也可以兩班都報；先報先上。</p>${shifts}`;
  };

  const showDay = async (date: string) => {
    viewing = date;
    detail = '<p>讀取中…</p>';
    render();
    const day = view!.days.find((x) => x.date === date)!;
    if (day.overtime) {
      try {
        detail = overtimeDetail(day, await api.overtimeList(date));
      } catch (err) {
        detail = `<p class="error">${esc((err as Error).message)}</p>`;
      }
      render();
      return;
    }
    try {
      const list = await api.dayList(date);
      const d = view!.days.find((x) => x.date === date)!;
      const open = view!.window.state === 'open';
      const rows = list.length
        ? `<ol class="queue">${list
            .map(
              (e) => `<li class="${e.isMe ? 'me' : ''}">${esc(e.name)}${e.role === 'pharmacist' ? '（藥師）' : ''}
                <span class="fine">${taipeiTime(e.submittedAt, true)}${e.type ? '・' + TYPE_LABEL[e.type] : ''}${e.status === 'pending' ? '・待核准' : ''}</span></li>`,
            )
            .join('')}</ol>`
        : '<p class="fine">還沒有人登記。</p>';
      let action = '';
      if (open && d.mine && d.mine.status === 'approved') {
        action = '<p class="fine">已核准的休假要取消，請找店長。</p>';
      } else if (open && d.full) {
        action = '<p class="fine">這天你的職務已額滿，需要請店長處理。</p>';
      }
      const sp = d.special ? `<p class="fine">${SPECIAL_LABEL[d.special.kind]}${d.special.note ? `：${esc(d.special.note)}` : ''}${d.special.kind === 'earlyOnly' ? '，晚班不排' : '，只排最少人數'}</p>` : '';
      detail = `<h2>${mmdd(date)}（${WEEKDAYS[d.weekday]}）　已休 ${d.taken} / ${d.cap}</h2>${sp}${rows}${action}`;
    } catch (err) {
      detail = `<p class="error">${esc((err as Error).message)}</p>`;
    }
    render();
  };

  /** Only the newest read counts: a slow 重新整理 must not put the calendar back to before a registration. */
  let reads = 0;
  const reload = async () => {
    const mine = ++reads;
    const fresh = await api.registration();
    if (mine !== reads) return render();
    view = fresh;
    for (const date of [...picked]) {
      const d = view.days.find((x) => x.date === date);
      if (!d || !pickable(d)) picked.delete(date);
    }
    for (const date of [...toCancel.keys()]) {
      const d = view.days.find((x) => x.date === date);
      if (!d || !cancellable(d)) toCancel.delete(date);
    }
    render();
    if (viewing) await showDay(viewing);
  };

  const act = async (fn: () => Promise<string>) => {
    if (busy) return;
    busy = true;
    notice = '';
    render();
    try {
      notice = await fn();
    } catch (err) {
      notice = `<p class="error">${esc((err as Error).message)}</p>`;
    } finally {
      busy = false;
    }
    await reload().catch(() => render());
    toTop(); // the result is shown at the top
  };

  const summarize = (verb: string, results: BatchResult[]) => {
    const ok = results.filter((r) => r.ok);
    const failed = results.filter((r) => !r.ok);
    return `<p class="ok">${verb}成功 ${ok.length} 天</p>${
      failed.length ? `<p class="error">沒${verb}到 ${failed.length} 天：${failed.map((r) => esc(r.message ?? '')).join('、')}</p>` : ''
    }`;
  };

  const cancelMany = () =>
    act(async () => {
      const results = await api.cancelMany([...toCancel.values()]);
      toCancel.clear();
      return summarize('取消', results);
    });

  const submit = () =>
    act(async () => {
      const results = await api.registerMany([...picked].sort(), leaveType);
      picked.clear();
      const ok = results.filter((r) => r.ok);
      const pending = ok.filter((r) => r.status === 'pending');
      const failed = results.filter((r) => !r.ok);
      return `<p class="ok">登記成功 ${ok.length} 天${pending.length ? `（其中 ${pending.length} 天待店長核准）` : ''}</p>${
        failed.length
          ? `<p class="error">沒登記到 ${failed.length} 天：${failed.map((r) => `${mmdd(r.date)} ${esc(r.message ?? '')}`).join('、')}</p>`
          : ''
      }`;
    });

  app.addEventListener('click', function onClick(e) {
    const t = (e.target as HTMLElement).closest<HTMLElement>('button');
    if (!t) return;
    if (t.hasAttribute('data-back')) {
      // Also while loading and after a failed load: a reload comes back to this page, so it must be possible to leave.
      app.removeEventListener('click', onClick);
      onDone();
      return;
    }
    if (!view) return;
    if (t.dataset.day) {
      const d = view.days.find((x) => x.date === t.dataset.day)!;
      if (pickable(d)) {
        if (picked.has(d.date)) picked.delete(d.date);
        else picked.add(d.date);
      } else if (cancellable(d)) {
        if (toCancel.has(d.date)) toCancel.delete(d.date);
        else toCancel.set(d.date, d.mine!.id);
      }
      void showDay(d.date);
    } else if (t.dataset.type) {
      leaveType = t.dataset.type as LeaveType;
      render();
    } else if (t.hasAttribute('data-clear')) {
      picked.clear();
      toCancel.clear();
      render();
    } else if (t.hasAttribute('data-submit')) void submit();
    else if (t.hasAttribute('data-cancel-many')) void cancelMany();
    else if (t.dataset.otSignup) {
      const shift = t.dataset.otSignup as ShiftCode;
      const date = t.dataset.date!;
      void act(async () => {
        await api.signupOvertime(date, shift);
        return `<p class="ok">已報名 ${mmdd(date)} ${SHIFT_LABEL[shift]}加班</p>`;
      });
    } else if (t.dataset.otCancel) {
      const id = t.dataset.otCancel;
      void act(async () => {
        await api.cancelOvertime(id);
        return '<p class="ok">已取消加班報名</p>';
      });
    }
  });

  app.innerHTML = '<div class="center"><p>讀取中…</p></div>';
  // The page is drawn once its data arrives: only then can it start at the top.
  reload().then(toTop, (err) => {
    app.innerHTML = `<div class="center"><p class="error">${esc((err as Error).message)}</p><button class="primary" data-back>返回</button></div>`;
  });
  return {
    // Picked days stay picked; one that got full (or was handled) meanwhile is taken off, and said so.
    refresh: async () => {
      const before = [...picked, ...toCancel.keys()];
      await reload();
      const gone = before.filter((d) => !picked.has(d) && !toCancel.has(d)).sort();
      return gone.length ? `已更新。${gone.map(mmdd).join('、')} 已不能選（可能剛額滿或已處理），已從你的選取拿掉。` : undefined;
    },
    unsaved: () => picked.size + toCancel.size > 0,
  };
}
