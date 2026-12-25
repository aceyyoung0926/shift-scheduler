import type { BatchResult } from '../../src/app/leave';
import type { LeaveOverview, OverviewDay, OverviewEntry } from '../../src/app/leaveAdmin';
import { weekdayIndex } from '../../src/domain/dates';
import type { LeaveStatus, LeaveType } from '../../src/domain/types';

import { LEAVE_NAME } from './leavePalette';
import { pageToolsHtml, type ToolButton } from './rosterTools';
import { type PageHandle } from './refreshPage';
import { escalatedHtml } from './coordinationHtml';
import { toTop, userBadge } from './ui';

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];
const TYPE_LABEL: Record<LeaveType, string> = LEAVE_NAME;
const STATUS_LABEL: Record<LeaveStatus, string> = {
  active: '有效',
  pending: '待核准',
  approved: '已核准',
  rejected: '已退回',
  cancelled: '已取消',
};

export interface AdminLeaveApi {
  overview(): Promise<LeaveOverview>;
  approve(ids: string[]): Promise<BatchResult[]>;
  reject(ids: string[]): Promise<BatchResult[]>;
  registerFor(staffId: string, dates: string[], type: LeaveType): Promise<BatchResult[]>;
  cancelFor(ids: string[]): Promise<BatchResult[]>;
  decideCoordination(id: string, decision: 'approve' | 'decline'): Promise<unknown>;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const mmdd = (iso: string) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;

function taipei(ms: number | string, seconds = false): string {
  const parts = new Intl.DateTimeFormat('zh-TW', {
    timeZone: 'Asia/Taipei',
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: seconds ? '2-digit' : undefined,
    hour12: false,
  }).formatToParts(new Date(ms));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('month')}/${get('day')} ${get('hour')}:${get('minute')}${seconds ? ':' + get('second') : ''}`;
}

/**
 * 店長's leave page: pending requests (approve / reject), who has not
 * registered, per-person totals, a per-day calendar with cancel-on-behalf, and
 * register-on-behalf (past full days, approved at once). `readOnly`: the same page without any of
 * the controls that change something (no longer used: the 主管 approves too).
 */
/** What the 休假管理 title bar holds, left to right: 預排休, the pending-approval batch, 代取消, 代登記. */
export function adminLeaveTools(s: { readOnly: boolean; hasPreLeave: boolean; pending: number; picked: number; cancelPicked: number; proxyDays: number; busy: boolean }): ToolButton[] {
  const out: ToolButton[] = [];
  if (s.hasPreLeave) out.push({ attr: 'data-open-pre-leave', label: '預排休', title: '開啟預排休' });
  if (s.readOnly) return out;
  if (s.pending) {
    out.push({ attr: 'data-pick-all', label: '全選待核准' });
    // Main action (left of the name) unless 代登記 is in progress, which then is.
    out.push({ attr: 'data-approve', label: `核准${s.picked ? ` ${s.picked}` : ''}`, disabled: !s.picked || s.busy, primary: !s.proxyDays });
    out.push({ attr: 'data-reject', label: `退回${s.picked ? ` ${s.picked}` : ''}`, danger: true, disabled: !s.picked || s.busy });
  }
  if (s.cancelPicked) out.push({ attr: 'data-cancel-for', label: `代取消 ${s.cancelPicked} 筆`, danger: true, disabled: s.busy });
  if (s.proxyDays) {
    out.push({ attr: 'data-proxy-clear', label: '清除代登記' });
    out.push({ attr: 'data-proxy-submit', label: `代登記 ${s.proxyDays} 天`, disabled: s.busy, primary: true });
  }
  return out;
}

export function showAdminLeavePage(
  app: HTMLElement,
  api: AdminLeaveApi,
  onDone: () => void,
  readOnly = false,
  onOpenPreLeave?: () => void,
): PageHandle {
  let view: LeaveOverview | null = null;
  let notice = '';
  let busy = false;
  let viewing: string | null = null;
  /** 協調不成: the decision tapped once, as "approve:<id>". */
  let confirming = '';
  const pendingPicked = new Set<string>();
  const cancelPicked = new Set<string>();
  /** Register-on-behalf mode: chosen colleague, kind, and picked dates. */
  let proxyStaff = '';
  let proxyType: LeaveType = 'designated';
  const proxyDates = new Set<string>();

  const entryLine = (e: OverviewEntry, box: 'pending' | 'cancel' | null) => {
    const checked = box === 'pending' ? pendingPicked.has(e.leaveId) : cancelPicked.has(e.leaveId);
    const input = box && !readOnly ? `<input type="checkbox" data-${box}="${e.leaveId}" ${checked ? 'checked' : ''}>` : '';
    return `<label class="row">${input}<span><strong>${esc(e.name)}</strong>${e.role === 'pharmacist' ? '（藥師）' : ''}
      ${box === 'pending' ? `${mmdd(e.date)}（${WEEKDAYS[weekdayIndex(e.date)]}）` : ''}
      ${TYPE_LABEL[e.type]}・${STATUS_LABEL[e.status]}
      <span class="fine">${taipei(e.submittedAt, true)}</span></span></label>`;
  };

  const dayCell = (d: OverviewDay) => {
    const proxy = proxyDates.has(d.date);
    const cls = `cal-day${d.full ? ' full' : ''}${proxy ? ' picked' : ''}${d.weekday >= 5 ? ' we' : ''}${d.date === viewing ? ' sel' : ''}`;
    return `<button class="${cls}" data-day="${d.date}"><span class="d">${mmdd(d.date)}</span>
      <span class="s">${proxy ? '✓ 代登記' : `藥${d.pharmacist.taken}/${d.pharmacist.cap} 助${d.assistant.taken}/${d.assistant.cap}`}</span></button>`;
  };

  const render = () => {
    if (!view) return;
    const w = view.window;
    const state =
      w.state === 'open'
        ? `登記中，${taipei(w.closesAt)} 截止`
        : w.state === 'closed'
          ? `登記已於 ${taipei(w.closesAt)} 截止，可處理核准後排班`
          : `將於 ${taipei(w.opensAt)} 開放登記`;

    const pending = view.pending.length
      ? `${view.pending.map((e) => entryLine(e, 'pending')).join('')}
`
      : '<p class="fine">沒有待核准的申請。</p>';

    const people = `<table class="tally"><tr><th></th><th class="lv-head lv-designated">指定</th><th class="lv-head lv-special">${LEAVE_NAME.special}</th><th class="lv-head lv-annual">${LEAVE_NAME.annual}</th><th>待核</th></tr>${view.people
      .map(
        (p) => `<tr><th>${esc(p.name)}</th><td class="${p.designated > view!.designatedCap ? 'warn' : ''}">${p.designated}/${view!.designatedCap}</td>
          <td>${p.special}</td><td>${p.annual}</td><td>${p.pending || ''}</td></tr>`,
      )
      .join('')}</table>`;

    const pad = '<span></span>'.repeat(view.days[0]?.weekday ?? 0);
    const calendar = `<div class="cal admin">${WEEKDAYS.map((x) => `<span class="cal-head">${x}</span>`).join('')}${pad}${view.days.map(dayCell).join('')}</div>`;

    let dayDetail = `<p class="fine">點一天看當天名單${readOnly ? '' : '，可勾選代取消'}。</p>`;
    const day = viewing ? view.days.find((d) => d.date === viewing) : undefined;
    if (day) {
      dayDetail = `<h3>${mmdd(day.date)}（${WEEKDAYS[day.weekday]}）　藥師 ${day.pharmacist.taken}/${day.pharmacist.cap}・助理 ${day.assistant.taken}/${day.assistant.cap}</h3>
        ${day.entries.length ? day.entries.map((e) => entryLine(e, 'cancel')).join('') : '<p class="fine">沒有人休假。</p>'}
`;
    }

    const staffOptions = view.people
      .map((p) => `<option value="${p.staffId}" ${p.staffId === proxyStaff ? 'selected' : ''}>${esc(p.name)}</option>`)
      .join('');
    const proxy = readOnly ? '' : `<div class="proxy">
        <select data-proxy-staff><option value="">代登記：選同事…</option>${staffOptions}</select>
        ${(['designated', 'special', 'annual'] as const)
          .map((t) => `<button class="chip${t === proxyType ? ' on' : ''}" data-proxy-type="${t}">${TYPE_LABEL[t]}</button>`)
          .join('')}
      </div>
      <p class="fine">${proxyStaff ? '在下方月曆點選日期，再按上方標題列的「代登記」。店長代登記可突破額滿，直接算已核准。' : '選了同事之後，點月曆上的日期就是幫他代登記。'}</p>`;

    const bar = !readOnly && proxyStaff && proxyDates.size
      ? `<div class="pick-bar"><div><strong>替 ${esc(view.people.find((p) => p.staffId === proxyStaff)?.name ?? '')} 代登記 ${proxyDates.size} 天</strong><br><span class="fine">${TYPE_LABEL[proxyType]}</span></div></div>`
      : '';

    app.innerHTML = `
      <header><button class="nav" data-back aria-label="返回">✕</button>
        <div class="title"><h1>休假管理</h1><small>${mmdd(w.startDate)} – ${mmdd(w.endDate)}</small></div>
        ${pageToolsHtml('休假管理', adminLeaveTools({ readOnly, hasPreLeave: !!onOpenPreLeave, pending: view.pending.length, picked: pendingPicked.size, cancelPicked: cancelPicked.size, proxyDays: proxyStaff ? proxyDates.size : 0, busy }))}
        ${userBadge()}</header>
      <section class="panel"><p class="notice">${state}</p>${readOnly ? '<p class="fine">主管檢視模式：只能查看，不能修改。</p>' : ''}</section>
      ${notice ? `<section class="panel result">${notice}</section>` : ''}
      ${readOnly ? '' : escalatedHtml(view.coordination, confirming, busy)}
      <section class="panel"><h2>待核准（${view.pending.length}）</h2>${pending}</section>
      <section class="panel"><h2>尚未登記（${view.notRegistered.length}）</h2>
        <p>${view.notRegistered.map((p) => `<span class="tag">${esc(p.name)}</span>`).join(' ') || '<span class="fine">大家都登記了。</span>'}</p></section>
      <section class="panel"><h2>每人天數</h2>${people}</section>
      <section class="panel pick-${proxyType}"><h2>每日狀況</h2>${proxy}${calendar}</section>
      <section class="panel">${dayDetail}</section>
      ${bar}`;
  };

  const reload = async () => {
    view = await api.overview();
    const ids = new Set(view.days.flatMap((d) => d.entries.map((e) => e.leaveId)));
    for (const id of [...pendingPicked]) if (!view.pending.some((e) => e.leaveId === id)) pendingPicked.delete(id);
    for (const id of [...cancelPicked]) if (!ids.has(id)) cancelPicked.delete(id);
    render();
  };

  const summarize = (verb: string, results: BatchResult[]) => {
    const ok = results.filter((r) => r.ok);
    const failed = results.filter((r) => !r.ok);
    return `<p class="ok">${verb}成功 ${ok.length} 筆</p>${
      failed.length ? `<p class="error">沒${verb}到 ${failed.length} 筆：${failed.map((r) => esc(r.message ?? '')).join('、')}</p>` : ''
    }`;
  };

  const act = (verb: string, fn: () => Promise<BatchResult[]>) => run(async () => summarize(verb, await fn()));

  const run = async (fn: () => Promise<string>) => {
    if (busy) return;
    busy = true;
    confirming = '';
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
    toTop();
  };

  app.addEventListener('change', (e) => {
    const t = e.target as HTMLInputElement | HTMLSelectElement;
    if (t.dataset.pending) {
      if ((t as HTMLInputElement).checked) pendingPicked.add(t.dataset.pending);
      else pendingPicked.delete(t.dataset.pending);
      render();
    } else if (t.dataset.cancel) {
      if ((t as HTMLInputElement).checked) cancelPicked.add(t.dataset.cancel);
      else cancelPicked.delete(t.dataset.cancel);
      render();
    } else if (t.hasAttribute('data-proxy-staff')) {
      proxyStaff = t.value;
      proxyDates.clear();
      render();
    }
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
    if (t.hasAttribute('data-open-pre-leave') && onOpenPreLeave) {
      app.removeEventListener('click', onClick);
      onOpenPreLeave();
    } else if (t.dataset.coConfirm) {
      confirming = t.dataset.coConfirm;
      render();
    } else if (t.dataset.coApprove || t.dataset.coDecline) {
      const id = (t.dataset.coApprove ?? t.dataset.coDecline)!;
      const decision = t.dataset.coApprove ? 'approve' : 'decline';
      void run(async () => {
        await api.decideCoordination(id, decision);
        return `<p class="ok">${decision === 'approve' ? '已同意，休假已登記' : '已回覆不同意'}</p>`;
      });
    } else if (t.dataset.day) {
      const date = t.dataset.day;
      if (proxyStaff) {
        if (proxyDates.has(date)) proxyDates.delete(date);
        else proxyDates.add(date);
      }
      viewing = date;
      cancelPicked.clear();
      render();
    } else if (t.hasAttribute('data-pick-all')) {
      const all = view.pending.every((p) => pendingPicked.has(p.leaveId));
      for (const p of view.pending) all ? pendingPicked.delete(p.leaveId) : pendingPicked.add(p.leaveId);
      render();
    } else if (t.hasAttribute('data-approve')) {
      void act('核准', () => api.approve([...pendingPicked]));
    } else if (t.hasAttribute('data-reject')) {
      void act('退回', () => api.reject([...pendingPicked]));
    } else if (t.hasAttribute('data-cancel-for')) {
      void act('代取消', () => api.cancelFor([...cancelPicked]));
    } else if (t.dataset.proxyType) {
      proxyType = t.dataset.proxyType as LeaveType;
      render();
    } else if (t.hasAttribute('data-proxy-clear')) {
      proxyDates.clear();
      render();
    } else if (t.hasAttribute('data-proxy-submit')) {
      const dates = [...proxyDates].sort();
      proxyDates.clear();
      void act('代登記', () => api.registerFor(proxyStaff, dates, proxyType));
    }
  });

  app.innerHTML = '<div class="center"><p>讀取中…</p></div>';
  // The page is drawn once its data arrives: only then can it start at the top.
  reload().then(toTop, (err) => {
    app.innerHTML = `<div class="center"><p class="error">${esc((err as Error).message)}</p><button class="primary" data-back>返回</button></div>`;
  });
  return { refresh: reload, unsaved: () => proxyDates.size > 0 };
}
