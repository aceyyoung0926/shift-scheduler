import type { BatchResult, DayEntry, DayStatus, RegistrationView } from '../../src/app/leave';
import type { OvertimeEntry } from '../../src/app/overtime';
import { OFF_NAME, offLabel, refuseShiftOff } from '../../src/domain/shiftOff';
import type { LeaveStatus, LeaveType, ShiftCode, SpecialDayKind } from '../../src/domain/types';
import { holidayNoteHtml } from './holidayNote';

import { pageToolsHtml, type ToolButton } from './rosterTools';
import { LEAVE_NAME } from './leavePalette';
import { type PageHandle } from './refreshPage';
import type { CoordinationResult } from '../../src/app/coordination';
import { askedHtml, mineHtml, ongoingOn, requestHtml, unreachedText } from './coordinationHtml';
import { taipeiTime, toTop, userBadge } from './ui';

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];
const TYPE_LABEL: Record<LeaveType, string> = LEAVE_NAME;
const SHIFT_LABEL: Record<ShiftCode, string> = { early: '早班', late: '晚班' };
const SPECIAL_LABEL: Record<SpecialDayKind, string> = { holiday: '國定假日', earlyOnly: '只開早班', overtime: '加班日' };
/** What the next registration is for: a kind of whole-day leave, or one shift off (單班休). */
export type Choice = LeaveType | 'off-early' | 'off-late';
const OFF_OF: Partial<Record<Choice, ShiftCode>> = { 'off-early': 'early', 'off-late': 'late' };
const choiceLabel = (c: Choice): string => (OFF_OF[c] ? OFF_NAME[OFF_OF[c]] : TYPE_LABEL[c as LeaveType]);

/** Calendar label for own whole-day leave: 全天休, or the kind for 特休 / 年假; 待核 while pending. */
function mineLabel(type: LeaveType, status: LeaveStatus): string {
  const kind = type === 'designated' ? '全天休' : type === 'special' ? '特休' : '年假';
  return status === 'pending' ? `${kind}待核` : kind;
}

export interface LeaveApi {
  registration(): Promise<RegistrationView>;
  dayList(date: string): Promise<DayEntry[]>;
  registerMany(dates: string[], type: LeaveType): Promise<BatchResult[]>;
  cancelMany(leaveIds: string[]): Promise<BatchResult[]>;
  registerShiftOffs(dates: string[], off: ShiftCode): Promise<BatchResult[]>;
  cancelShiftOffs(marks: { date: string; off: ShiftCode }[]): Promise<BatchResult[]>;
  overtimeList(date: string): Promise<OvertimeEntry[]>;
  signupOvertime(date: string, shift: ShiftCode): Promise<unknown>;
  cancelOvertime(signupId: string): Promise<unknown>;
  requestCoordination(date: string, type: LeaveType, message: string): Promise<CoordinationResult>;
  answerCoordination(id: string, answer: 'agree' | 'refuse'): Promise<CoordinationResult>;
  withdrawCoordination(id: string): Promise<CoordinationResult>;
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

/** Why the day cannot be chosen for 休早班 / 休晚班 ('' = it can): the server's own rule on what the page knows. */
export function shiftOffRefusal(view: RegistrationView, d: DayStatus, off: ShiftCode, alreadyPicked = 0): string {
  const mine = view.shiftOff;
  if (!mine || !d.shiftOff) return '現在不能選休早班、休晚班';
  const by = d.shiftOff.mine && !d.shiftOff.mine.own ? '（店長設定，要改請找店長）' : '';
  const no = refuseShiftOff({
    date: d.date,
    off,
    allowedShifts: mine.allowedShifts,
    special: d.special,
    onLeave: !!d.mine,
    marked: d.shiftOff.mine?.off ?? [],
    overtime: signedShifts(d).length > 0,
    used: mine.used,
    cap: mine.cap,
    taken: d.shiftOff.taken[off],
    dayCap: d.shiftOff.cap,
  });
  if (no) return no.message + by;
  if (mine.used + alreadyPicked >= mine.cap) {
    return `休早班、休晚班合計每期最多 ${mine.cap} 次：已用 ${mine.used} 次，這次已選 ${alreadyPicked} 天，不能再多選`;
  }
  return '';
}

/** The viewer's own days of the period, split into 全天休 (with its kind), 休早班 and 休晚班. */
export function myDaysHtml(view: RegistrationView): string {
  const line = (cls: string, label: string, unit: string, items: string[]) =>
    `<li><b class="tag-off ${cls}">${label}</b> ${items.length} ${unit}${items.length ? `：${items.join('、')}` : ''}</li>`;
  const whole = view.days
    .filter((d) => d.mine)
    .map((d) => `${mmdd(d.date)}（${TYPE_LABEL[d.mine!.type]}${d.mine!.status === 'pending' ? '・待核准' : ''}）`);
  const offs = (match: (off: ShiftCode[]) => boolean) =>
    view.days
      .filter((d) => d.shiftOff?.mine && match(d.shiftOff.mine.off))
      .map((d) => `${mmdd(d.date)}${d.shiftOff!.mine!.own ? '' : '（店長設定）'}`);
  const early = offs((o) => o.length === 1 && o[0] === 'early');
  const late = offs((o) => o.length === 1 && o[0] === 'late');
  const both = offs((o) => o.length > 1);
  const account = view.shiftOff;
  const showOffs = !!account && (account.options.length > 0 || early.length + late.length > 0);
  if (!showOffs && !whole.length && !both.length && view.window.state !== 'open') return '';
  return `<ul class="my-days">
    ${line('whole', '全天休', '天', whole)}
    ${showOffs ? line('off-early', '休早班', '次', early) + line('off-late', '休晚班', '次', late) : ''}
    ${both.length ? line('', offLabel(['early', 'late']), '天', both) : ''}
  </ul>${
    showOffs ? `<p class="fine">休早班＋休晚班已用 <strong>${account.used} / ${account.cap}</strong> 次（店長設定的也算）。</p>` : ''
  }${account?.note ? `<p class="fine">${esc(account.note)}</p>` : ''}`;
}

/**
 * `picked`: chosen to register; `over`: chosen but past the designated-leave
 * quota; `cancelling`: own day chosen to cancel.
 */
function cellHtml(d: DayStatus, viewing: boolean, picked: boolean, over: boolean, cancelling: boolean, off?: ShiftCode, asking = false): string {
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
  } else if (d.shiftOff?.mine && cancelling) {
    label = '✕ 要取消';
    cls += ' mine cancelling';
  } else if (d.shiftOff?.mine && !picked) {
    const { off: marked } = d.shiftOff.mine;
    label = marked.length === 1 ? OFF_NAME[marked[0]] : '都不排';
    cls += ` mine ${marked.map((s) => `off-${s}`).join(' ')}`;
  } else if (off && d.special?.kind === 'earlyOnly') {
    label = '不能選';
  } else if (off ? d.shiftOff && d.shiftOff.taken[off] >= d.shiftOff.cap : d.full) {
    label = asking && !off ? '協調中' : '已額滿';
    cls += ' full';
  } else if (picked && over) {
    label = '超過預排天數';
    cls += ' picked over';
  } else if (picked) {
    label = '✓ 已選';
    cls += ' picked';
  } else {
    label = `剩 ${off && d.shiftOff ? d.shiftOff.cap - d.shiftOff.taken[off] : d.cap - d.taken}`;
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

/** `linked` = the 協調需求 a mail led to; `onLinkShown` once the page is up. */
export function showLeavePage(app: HTMLElement, api: LeaveApi, onDone: () => void, linked = '', onLinkShown: () => void = () => undefined): PageHandle {
  let view: RegistrationView | null = null;
  let viewing: string | null = null;
  const picked = new Set<string>();
  /** Own days chosen to cancel: date -> leave id, or the shift of a 休早班 / 休晚班. */
  const toCancel = new Map<string, { leaveId: string } | { off: ShiftCode }>();
  /** Result or error of the last action; stays until the next action. */
  let notice = '';
  /** Kind of leave the next registration is for. */
  let choice: Choice = 'designated';
  /** Why the day just tapped cannot be chosen (shown in the bar at the bottom, next to the finger). */
  let hint = '';
  let detail = '';
  let busy = false;
  /** 協調: the action tapped once (see coordinationHtml.ts), and the words being typed for the day shown. */
  let confirming = '';
  let message = '';

  const open = () => view?.window.state === 'open';
  const off = () => OFF_OF[choice];
  /** The own mark a tap would cancel; one the 店長 set is not theirs to cancel. */
  const cancelOf = (d: DayStatus): { leaveId: string } | { off: ShiftCode } | null => {
    if (!open() || d.overtime) return null;
    if (d.mine) return d.mine.status === 'approved' ? null : { leaveId: d.mine.id };
    return d.shiftOff?.mine?.own ? { off: d.shiftOff.mine.off[0] } : null;
  };
  // Whole-day leave may be put on a day the 店長 marked 休早班 / 休晚班: it then replaces that mark.
  const pickable = (d: DayStatus) => {
    if (!open()) return false;
    const shift = off();
    return shift ? !shiftOffRefusal(view!, d, shift) : !d.overtime && !d.mine && !d.shiftOff?.mine?.own && !d.full;
  };
  /** Takes off the picks that the current choice (or fresh data) no longer allows; returns them. */
  const prunePicks = (): string[] => {
    const gone: string[] = [];
    const kept: string[] = [];
    for (const date of [...picked].sort()) {
      const d = view!.days.find((x) => x.date === date);
      const shift = off();
      const ok = !!d && pickable(d) && !(shift && shiftOffRefusal(view!, d, shift, kept.length));
      if (ok) kept.push(date);
      else {
        picked.delete(date);
        gone.push(date);
      }
    }
    return gone;
  };

  /** 發協調需求, under the list of a full day. Drawn on every render: it follows the 假別 chosen above. */
  const coordinationForm = (): string => {
    const d = view!.days.find((x) => x.date === viewing);
    if (!d || !view!.coordination || !open() || !d.full || d.mine || d.overtime || !view!.shiftOff) return '';
    return requestHtml(d, view!.coordination, off() ? null : (choice as LeaveType), message, busy);
  };

  const render = () => {
    if (!view) return;
    const w = view.window;
    const open = w.state === 'open';
    const left = Math.max(0, view.designatedCap - view.designatedUsed);
    const account = view.shiftOff;
    const chips = (label: string, kinds: readonly Choice[]) =>
      `<div class="chips" role="group" aria-label="${label}"><span class="chips-label">${label}</span>${kinds
        .map((t) => `<button class="chip type-${t}${t === choice ? ' on' : ''}" data-type="${t}" aria-pressed="${t === choice}">${choiceLabel(t)}</button>`)
        .join('')}</div>`;
    const typeChips = open
      ? `<div class="chip-groups">${chips('全天', ['designated', 'special', 'annual'])}${
          account?.options.length ? chips('單班', account.options.map((s): Choice => `off-${s}`)) : ''
        }</div>`
      : '';
    const shift = off();
    const typeNote = !open
      ? ''
      : shift
        ? `<p class="fine"><strong>${OFF_NAME[shift]}</strong>＝那天不排${SHIFT_LABEL[shift]}，還是可能排${SHIFT_LABEL[shift === 'early' ? 'late' : 'early']}。登記後直接生效，不算休假天數、不佔全天休名額。</p>`
        : choice !== 'designated'
          ? '<p class="fine">特休、年假不佔每期指定休假天數，但佔每日名額，送出後需店長核准。</p>'
          : '';
    const status = open
      ? `<p class="notice">登記中，<strong>${taipeiTime(w.closesAt)}</strong> 截止</p>
         <p class="fine">指定休假已登記 ${view.designatedUsed} / ${view.designatedCap} 天。點空的日子可一次選多天登記；點自己已登記的日子可一次選多天取消。${
           view.days.some((d) => d.overtime) ? '紫框的是加班日：點進去報名早班、晚班或兩班都報。' : ''
         }</p>
         ${myDaysHtml(view)}
         ${typeNote}
         ${view.annual ? `<p class="fine">年假（本季）：剩餘 ${view.annual.remaining} 天，這期已排 ${view.annual.scheduled} 天${view.annual.reserve ? '，本季保留' : ''}。</p>` : ''}`
      : `<p class="notice">下期登記將於 <strong>${taipeiTime(w.opensAt)}</strong> 開放</p>${myDaysHtml(view)}`;
    // The server registers the earliest dates first, so the quota goes to them;
    // the later picks beyond it are the ones that would need approval.
    // 特休/年假 do not use the designated quota (they are always pending).
    const overDays = new Set(choice === 'designated' ? [...picked].sort().slice(left) : []);
    const firstPad = view.days[0]?.weekday ?? 0;
    const cells =
      '<span></span>'.repeat(firstPad) +
      view.days
        .map((d) => cellHtml(d, d.date === viewing, picked.has(d.date), overDays.has(d.date), toCancel.has(d.date), shift, !!ongoingOn(view!.coordination, d.date)))
        .join('');
    const over = overDays.size > 0;
    const lines = [
      picked.size ? `<strong>登記${choice === 'designated' ? '' : choiceLabel(choice)} ${picked.size} 天</strong>${over ? `<br><span class="over-note">${overDays.size} 天超過預排天數（剩 ${left} 天），需店長核准</span>` : ''}` : '',
      toCancel.size ? `<strong>取消 ${toCancel.size} 天</strong>` : '',
      hint ? `<span class="over-note" role="status">${esc(hint)}</span>` : '',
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
      ${askedHtml(view.coordination, confirming, busy, linked)}
      <section class="panel status-row"><div>${status}</div>${typeChips}</section>
      ${notice ? `<section class="panel result">${notice}</section>` : ''}
      ${mineHtml(view.coordination, busy)}
      <section class="panel pick-${choice}">
        <div class="cal">${WEEKDAYS.map((x) => `<span class="cal-head">${x}</span>`).join('')}${cells}</div>
        ${holidayNoteHtml(view.days)}
      </section>
      <section class="panel" data-detail>${detail || '<p class="fine">點一天查看誰已登記。</p>'}${detail ? coordinationForm() : ''}</section>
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
                <span class="fine">${taipeiTime(e.submittedAt, true)}${e.status === 'pending' ? '・待核准' : ''}</span>${e.type ? ` <small class="kind lv-${e.type}">${TYPE_LABEL[e.type]}</small>` : ''}</li>`,
            )
            .join('')}</ol>`
        : '<p class="fine">還沒有人登記。</p>';
      let action = '';
      if (open && d.mine && d.mine.status === 'approved') {
        action = '<p class="fine">已核准的休假要取消，請找店長。</p>';
      } else if (open && d.shiftOff?.mine && !d.shiftOff.mine.own) {
        action = `<p class="fine">店長已設定這天${offLabel(d.shiftOff.mine.off)}，要取消請找店長。你仍可登記全天休，登記後會取代它。</p>`;
      } else if (open && d.full && !view!.coordination) {
        action = '<p class="fine">這天你的職務已額滿，需要請店長處理。</p>';
      }
      const sp = d.special ? `<p class="fine">${SPECIAL_LABEL[d.special.kind]}${d.special.note ? `：${esc(d.special.note)}` : ''}${d.special.kind === 'earlyOnly' ? '，晚班不排' : '，只排最少人數'}</p>` : '';
      const offNames = (s: ShiftCode) => {
        const who = d.shiftOff?.who?.[s] ?? [];
        return who.length ? `<p class="off-names"><b class="tag-off off-${s}">${OFF_NAME[s]}</b> ${who.map((p) => `<span class="${p.isMe ? 'me' : ''}">${esc(p.name)}${p.role === 'pharmacist' ? '（藥師）' : ''}</span>`).join('、')}</p>` : '';
      };
      const offCounts =
        view!.shiftOff?.options.length && d.shiftOff && d.special?.kind !== 'earlyOnly'
          ? `<p class="fine">同職務休早班 ${d.shiftOff.taken.early} / ${d.shiftOff.cap}、休晚班 ${d.shiftOff.taken.late} / ${d.shiftOff.cap}</p>`
          : '';
      const offs = `${offNames('early')}${offNames('late')}${offCounts}`;
      detail = `<h2>${mmdd(date)}（${WEEKDAYS[d.weekday]}）　全天休 ${d.taken} / ${d.cap}</h2>${sp}${rows}${offs}${action}`;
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
    if (off() && !view.shiftOff?.options.includes(off()!)) choice = 'designated';
    prunePicks();
    for (const date of [...toCancel.keys()]) {
      const d = view.days.find((x) => x.date === date);
      const now = d && cancelOf(d);
      if (now) toCancel.set(date, now);
      else toCancel.delete(date);
    }
    render();
    if (viewing) await showDay(viewing);
  };

  const act = async (fn: () => Promise<string>) => {
    if (busy) return;
    busy = true;
    confirming = '';
    notice = '';
    hint = '';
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

  const summarize = (verb: string, results: BatchResult[], what = '') => {
    const ok = results.filter((r) => r.ok);
    const failed = results.filter((r) => !r.ok);
    return `<p class="ok">${what}${verb}成功 ${ok.length} 天</p>${
      failed.length ? `<p class="error">沒${verb}到 ${failed.length} 天：${failed.map((r) => esc(r.message ?? '')).join('、')}</p>` : ''
    }`;
  };

  const cancelMany = () =>
    act(async () => {
      const leaveIds: string[] = [];
      const offs: { date: string; off: ShiftCode }[] = [];
      for (const [date, x] of toCancel) 'leaveId' in x ? leaveIds.push(x.leaveId) : offs.push({ date, off: x.off });
      const results: BatchResult[] = [];
      if (leaveIds.length) results.push(...(await api.cancelMany(leaveIds)));
      if (offs.length) {
        try {
          results.push(...(await api.cancelShiftOffs(offs)));
        } catch (err) {
          // The whole-day part (if any) is already cancelled: report both.
          if (!results.length) throw err;
          results.push(...offs.map((o) => ({ date: o.date, ok: false, message: `${mmdd(o.date)} ${OFF_NAME[o.off]}：${(err as Error).message}` })));
        }
      }
      toCancel.clear();
      return summarize('取消', results);
    });

  const submit = () =>
    act(async () => {
      const dates = [...picked].sort();
      const shift = off();
      if (shift) {
        const results = await api.registerShiftOffs(dates, shift);
        picked.clear();
        return summarize('登記', results, OFF_NAME[shift]);
      }
      const results = await api.registerMany(dates, choice as LeaveType);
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

  app.addEventListener('input', (e) => {
    const t = e.target as HTMLInputElement;
    if (t.hasAttribute('data-co-message')) message = t.value;
  });

  const answer = (id: string, value: 'agree' | 'refuse') =>
    act(async () => {
      await api.answerCoordination(id, value);
      return `<p class="ok">${value === 'agree' ? '已同意，你那天的休假已取消' : '已回覆不同意'}</p>`;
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
      if (d.date !== viewing) message = '';
      hint = '';
      const cancel = cancelOf(d);
      const shift = off();
      if (picked.has(d.date)) picked.delete(d.date);
      else if (cancel) {
        if (toCancel.has(d.date)) toCancel.delete(d.date);
        else toCancel.set(d.date, cancel);
      } else if (shift && open() && !d.overtime) {
        hint = shiftOffRefusal(view, d, shift, picked.size);
        if (!hint) picked.add(d.date);
      } else if (pickable(d)) picked.add(d.date);
      void showDay(d.date);
    } else if (t.dataset.type) {
      choice = t.dataset.type as Choice;
      const gone = prunePicks();
      hint = gone.length ? `${gone.map(mmdd).join('、')} 不能選${choiceLabel(choice)}，已從選取拿掉` : '';
      render();
    } else if (t.hasAttribute('data-clear')) {
      picked.clear();
      toCancel.clear();
      hint = '';
      render();
    } else if (t.hasAttribute('data-submit')) void submit();
    else if (t.hasAttribute('data-cancel-many')) void cancelMany();
    else if (t.dataset.coConfirm) {
      confirming = t.dataset.coConfirm;
      render();
    } else if (t.hasAttribute('data-co-back')) {
      confirming = '';
      render();
    } else if (t.dataset.coAgree) void answer(t.dataset.coAgree, 'agree');
    else if (t.dataset.coRefuse) void answer(t.dataset.coRefuse, 'refuse');
    else if (t.dataset.coWithdraw) {
      const id = t.dataset.coWithdraw;
      void act(async () => {
        await api.withdrawCoordination(id);
        return '<p class="ok">已撤回協調需求</p>';
      });
    } else if (t.dataset.coRequest) {
      const date = t.dataset.coRequest;
      void act(async () => {
        const sent = await api.requestCoordination(date, choice as LeaveType, message);
        message = '';
        return `<p class="ok">${mmdd(date)} 協調需求已送出${sent.asked ? `，詢問 ${sent.asked} 位同事${!sent.unreached ? '' : sent.unreached.length ? `。${unreachedText(sent.unreached)}` : '，已寄 Email 通知'}` : '；這天沒有可以詢問的同事，已轉給店長／主管'}</p>`;
      });
    } else if (t.dataset.otSignup) {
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
  const first = async () => {
    await reload();
    toTop();
    if (!linked) return;
    onLinkShown();
    if (!app.querySelector('.co-linked')) {
      notice = '<p>信裡的那筆協調需求不用回覆了：已經結束、你已經回覆過，或問的不是這個帳號。</p>';
      render();
    }
    // After toTop, which goes to the top once more on the next frame.
    requestAnimationFrame(() => requestAnimationFrame(() => app.querySelector('.co-linked, .result')?.scrollIntoView({ block: 'center' })));
  };
  first().catch((err) => {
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
