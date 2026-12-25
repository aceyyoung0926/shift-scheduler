import type { CancelResult, LeaveDay, LeaveFormAdminView, LeaveFormView } from '../../src/app/leaveForms';
import { proxyLabel } from '../../src/app/formPrint';
import { NO_DEDUCT_KINDS, type LeaveForm, type LeaveKind, type LeavePay } from '../../src/domain/types';

import { pageToolsHtml } from './rosterTools';
import { batchTool, bindFormPrint, byDateThenName, leavePrint, printButton } from './formPrint';
import { MAX_PROOFS, bindProofs, pickerHtml, proofsHtml, uploadAll, type PendingPhoto, type ProofApi } from './proofPhotos';
import { keepTyped, type PageHandle } from './refreshPage';
import { NO_MEMORY, firstLoad, monthOf, type PageMemory } from './routeMemory';
import { toTop, userBadge } from './ui';

// 請假單 pages: the colleague's (fill in, own list, fix returned forms,
// withdraw) and the reviewer's (店長 or 主管: pending list, month list, 核准 / 退回 /
// 駁回, 取消請假 with 拆單, 代填; the 主管 also approves the final level with
// 工資給付 and 全勤, and may change an approved form).

const KINDS: [LeaveKind, string][] = [
  ['personal', '事假'],
  ['sick', '病假'],
  ['special', '特休'],
  ['compTime', '補休'],
  ['official', '公假'],
  ['business', '公差'],
  ['bereavement', '喪假'],
  ['marriage', '婚假'],
  ['maternity', '產假'],
  ['familyCare', '家庭照顧假'],
  ['menstrual', '生理假'],
  ['occupational', '公傷病假'],
  ['prenatal', '產檢假'],
  ['paternity', '陪產檢及陪產假'],
  ['pregnancyRest', '安胎休養'],
  ['other', '其他'],
];
const KIND_LABEL = Object.fromEntries(KINDS) as Record<LeaveKind, string>;
const SHIFT_NAME = { early: '早班', late: '晚班' } as const;
const PAY_LABEL: Record<LeavePay, string> = { full: '發給', half: '折半', none: '不給' };
const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const mmdd = (iso: string) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;
const weekday = (iso: string) => WEEKDAYS[(new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7];
const taipeiToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' }).format(new Date());
const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);

function taipei(iso: string): string {
  const parts = new Intl.DateTimeFormat('zh-TW', {
    timeZone: 'Asia/Taipei',
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(new Date(iso));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('month')}/${get('day')} ${get('hour')}:${get('minute')}`;
}

/** Request fields of a form, as the API takes them. */
export type LeaveFormFields = Record<'kind' | 'dates' | 'from' | 'to' | 'substitutes' | 'reason', string>;

export interface LeaveFormApi {
  day(date: string, formId?: string): Promise<LeaveDay>;
  mine(): Promise<LeaveFormView[]>;
  submit(fields: LeaveFormFields): Promise<LeaveForm>;
  resubmit(formId: string, fields: LeaveFormFields): Promise<LeaveForm>;
  withdraw(formId: string): Promise<LeaveForm>;
}

/** The 主管's choice, as the API takes it: kind (blank = keep), pay full | half | none, deduct yes | no. */
export type OwnerChoice = Record<'kind' | 'pay' | 'deduct', string>;

export interface AdminLeaveFormApi {
  day(date: string, staffId: string): Promise<LeaveDay>;
  list(month?: string): Promise<LeaveFormAdminView>;
  review(formId: string, decision: 'approve' | 'return' | 'reject', note: string, proofSeen?: boolean): Promise<LeaveForm>;
  fileFor(staffId: string, fields: LeaveFormFields): Promise<LeaveForm>;
  cancel(formId: string, note: string, dates: string[]): Promise<CancelResult>;
  ownerApprove(formId: string, choice: OwnerChoice, note: string): Promise<LeaveForm>;
  change(formId: string, choice: OwnerChoice, note: string): Promise<LeaveForm>;
}

// ---- the form editor (shared) ----

interface Draft {
  kind: LeaveKind | '';
  partial: boolean;
  /** The date picker's value, before it is added. */
  pick: string;
  dates: string[];
  from: string;
  to: string;
  /** 職務代理人 by date. */
  subs: Record<string, string>;
  reason: string;
  /** Proof photos picked, uploaded with the form. */
  photos: PendingPhoto[];
}

const emptyDraft = (): Draft => ({ kind: '', partial: false, pick: taipeiToday(), dates: [], from: '', to: '', subs: {}, reason: '', photos: [] });

const draftOf = (f: LeaveForm): Draft => ({
  kind: f.kind,
  partial: !!f.from,
  pick: f.date,
  dates: f.days.map((d) => d.date),
  from: f.from ?? '',
  to: f.to ?? '',
  subs: Object.fromEntries(f.days.filter((d) => d.substitute).map((d) => [d.date, d.substitute!])),
  reason: f.reason,
  photos: [],
});

/** Something was filled in compared with `base` (the date picker's own value does not count). */
const filledIn = (d: Draft, base: Draft): boolean => {
  const key = (x: Draft) => JSON.stringify([x.kind, x.partial, x.dates, x.from, x.to, x.subs, x.reason, x.photos.length]);
  return key(d) !== key(base);
};

const fieldsOf = (d: Draft): LeaveFormFields => ({
  kind: d.kind,
  dates: d.dates.join(','),
  from: d.partial ? d.from : '',
  to: d.partial ? d.to : '',
  substitutes: d.partial ? '' : d.dates.map((date) => `${date}:${d.subs[date] ?? ''}`).join(','),
  reason: d.reason,
});

/** Day info by date: loading (null), loaded, or an error message. */
type Days = Map<string, LeaveDay | null | string>;

function dayRow(date: string, day: LeaveDay | null | string | undefined, d: Draft): string {
  const head = `<strong>${mmdd(date)}（${weekday(date)}）</strong>`;
  const remove = `<button class="link" data-remove="${date}">移除</button>`;
  if (day === null || day === undefined) return `<div class="att-line">${head} 讀取班表中… ${remove}</div>`;
  if (typeof day === 'string') return `<div class="att-line">${head} <span class="error">${esc(day)}</span> ${remove}</div>`;
  if (!day.shifts.length) return `<div class="att-line">${head} <span class="error">沒有排班，不能請假</span> ${remove}</div>`;
  const shift = `${day.shifts.map((s) => SHIFT_NAME[s]).join('＋')} ${day.start}–${day.end}`;
  if (d.partial) return `<div class="att-line">${head} ${shift} ${remove}</div>`;
  const chosen = d.subs[date] ?? '';
  const options = day.candidates
    .map((c) => `<option value="${c.staffId}" ${c.staffId === chosen ? 'selected' : ''}>${esc(c.name)}${c.warnings.length ? '（⚠）' : ''}</option>`)
    .join('');
  const warn = day.candidates.find((c) => c.staffId === chosen)?.warnings ?? [];
  return `<div class="att-line">${head} ${shift} ${remove}
    <label class="att-field">職務代理人 <select data-sub="${date}"><option value="">不指定（班表出現缺口）</option>${options}</select></label>
    ${warn.length ? `<p class="fine error">⚠ ${warn.map(esc).join('；')}（仍可選）</p>` : ''}
    ${day.candidates.length ? '' : '<p class="fine">當天沒有合格的代理人。</p>'}</div>`;
}

function editorHtml(d: Draft, days: Days, extra = '', room = MAX_PROOFS): string {
  const kinds = KINDS.map(([k, label]) => `<button class="chip${d.kind === k ? ' on' : ''}" data-kind="${k}">${label}</button>`).join('');
  const modes = `<button class="chip${!d.partial ? ' on' : ''}" data-partial="no">整班</button>
    <button class="chip${d.partial ? ' on' : ''}" data-partial="yes" ${d.kind === 'special' ? 'disabled' : ''}>部分時數</button>`;
  const rows = d.dates.length ? d.dates.map((date) => dayRow(date, days.get(date), d)).join('') : '<p class="fine">還沒選日期。</p>';
  const hours = (() => {
    if (!d.partial || !d.from || !d.to) return '';
    const m = Number(d.to.slice(0, 2)) * 60 + Number(d.to.slice(3)) - (Number(d.from.slice(0, 2)) * 60 + Number(d.from.slice(3)));
    return m > 0 && m % 60 === 0 ? `${m / 60} 小時` : '以 1 小時為單位';
  })();
  return `<div class="att-form">
    ${extra}
    <h3>假別</h3><div class="chips">${kinds}</div>
    <h3>請假方式</h3><div class="chips">${modes}</div>
    ${d.kind === 'special' ? '<p class="fine">特休只能整班請。</p>' : ''}
    <h3>日期</h3>
    <div class="att-sub" style="margin-left:0"><input type="date" data-f="pick" value="${d.pick}">
      <button class="primary small" data-add>${d.partial ? '選這天' : '加入這天'}</button></div>
    ${rows}
    ${d.partial ? `<div class="att-sub"><label>從 <input type="time" data-f="from" value="${d.from}" step="3600"></label>
      <label>到 <input type="time" data-f="to" value="${d.to}" step="3600"></label> <span class="att-min" data-hours>${hours}</span></div>
      <p class="fine">請部分時數不換人，班表不變。</p>` : ''}
    <h3>事由</h3>
    <textarea data-f="reason" rows="2" maxlength="500" placeholder="${d.kind === 'other' ? '請說明原因（必填）' : '事由（可不填）'}">${esc(d.reason)}</textarea>
    ${pickerHtml('leave', d.photos, room)}
  </div>`;
}

/**
 * Keeps a draft in step with the editor. Typing patches only the hours label
 * (a full re-render would drop the focus); choices re-render.
 */
function bindEditor(
  app: HTMLElement,
  get: () => { draft: Draft } | null,
  rerender: () => void,
  loadDay: (date: string) => void,
  signal: AbortSignal,
): void {
  app.addEventListener('input', (e) => {
    const s = get();
    const t = e.target as HTMLInputElement;
    const key = t.dataset.f as 'pick' | 'from' | 'to' | 'reason' | undefined;
    if (!s || !key) return;
    s.draft[key] = t.value;
    if (key === 'from' || key === 'to') {
      const el = app.querySelector('[data-hours]');
      const d = s.draft;
      if (el && d.from && d.to) {
        const m = Number(d.to.slice(0, 2)) * 60 + Number(d.to.slice(3)) - (Number(d.from.slice(0, 2)) * 60 + Number(d.from.slice(3)));
        el.textContent = m > 0 && m % 60 === 0 ? `${m / 60} 小時` : '以 1 小時為單位';
      }
    }
  }, { signal });
  app.addEventListener('change', (e) => {
    const s = get();
    const t = e.target as HTMLSelectElement;
    if (!s || !t.dataset.sub) return;
    if (t.value) s.draft.subs[t.dataset.sub] = t.value;
    else delete s.draft.subs[t.dataset.sub];
    rerender();
  }, { signal });
  app.addEventListener('click', (e) => {
    const s = get();
    const t = (e.target as HTMLElement).closest<HTMLElement>('button');
    if (!s || !t) return;
    const d = s.draft;
    if (t.dataset.kind) {
      d.kind = t.dataset.kind as LeaveKind;
      if (d.kind === 'special') d.partial = false;
      rerender();
    } else if (t.dataset.partial) {
      d.partial = t.dataset.partial === 'yes';
      if (d.partial && d.dates.length > 1) d.dates = d.dates.slice(0, 1);
      rerender();
    } else if (t.hasAttribute('data-add')) {
      if (!isDate(d.pick)) return;
      if (d.partial) d.dates = [d.pick];
      else if (!d.dates.includes(d.pick)) d.dates = [...d.dates, d.pick].sort();
      loadDay(d.pick);
    } else if (t.dataset.remove) {
      d.dates = d.dates.filter((x) => x !== t.dataset.remove);
      delete d.subs[t.dataset.remove];
      rerender();
    }
  }, { signal });
}

// ---- a form as a line in a list ----

function formLine(f: LeaveFormView, showName: boolean, controls: string, busy = false): string {
  const first = f.days[0].date;
  const last = f.days[f.days.length - 1].date;
  const when = first === last ? `${mmdd(first)}（${weekday(first)}）` : `${mmdd(first)}–${mmdd(last)}`;
  const size = f.from ? `${f.from}–${f.to}（${f.hours} 小時，${f.dayCount} 天）` : `整班 ${f.dayCount} 天`;
  const days = f.from
    ? ''
    : f.days
        .map((d) => `${mmdd(d.date)} ${d.shifts.map((s) => SHIFT_NAME[s]).join('＋')}・代理：${d.substitute ? esc(f.names[d.substitute] ?? d.substitute) : '無'}`)
        .join('；');
  const marks = [
    f.overdue ? '<span class="tag warn">逾期申請</span>' : '',
    f.proxy ? `<span class="tag">${proxyLabel(f.proxyBy)}</span>` : '',
    f.splitFrom ? '<span class="tag">拆單取消</span>' : '',
    `<span class="tag st-${f.status}">${f.statusLabel}</span>`,
  ].join(' ');
  const noteLabel = f.status === 'returned' ? '退回原因' : f.status === 'voided' ? '取消原因' : '原因';
  return `<div class="att-line">
    <div><strong>${showName ? `${esc(f.name)}　` : ''}${when}</strong> ${KIND_LABEL[f.kind]} ${marks} ${printButton(f.id)}</div>
    <div>${size}</div>
    ${days ? `<div class="fine">${days}</div>` : ''}
    <div class="fine">${f.reason ? `事由：${esc(f.reason)}・` : ''}送出 ${taipei(f.submittedAt)}${f.proofSeen ? '・店長已看過證明' : ''}</div>
    ${proofsHtml('leave', f, busy)}
    ${f.note ? `<div class="fine">${noteLabel}：${esc(f.note)}</div>` : ''}
    ${f.pay && f.ownerApprovedAt ? `<div class="fine">工資${PAY_LABEL[f.pay]}・全勤${f.deductAttendance ? '扣' : '不扣'}・主管核准 ${taipei(f.ownerApprovedAt)}</div>` : ''}
    ${controls}
  </div>`;
}

// ---- the colleague's page ----

export function showLeaveFormPage(
  app: HTMLElement,
  api: LeaveFormApi,
  proofApi: ProofApi,
  onDone: () => void,
  /** The 店長 filing their own: forms go straight to the 主管. */
  selfIsManager = false,
): PageHandle {
  const reviewer = selfIsManager ? '主管' : '店長';
  let forms: LeaveFormView[] = [];
  let draft = emptyDraft();
  const days: Days = new Map();
  let fixing: LeaveFormView | null = null;
  let notice = '';
  let busy = false;

  const loadDay = async (date: string) => {
    days.set(date, null);
    render();
    try {
      days.set(date, await api.day(date, fixing?.id));
    } catch (err) {
      days.set(date, (err as Error).message);
    }
    render();
  };

  const render = () => {
    const list = forms.length
      ? forms
          .map((f) =>
            formLine(
              f,
              false,
              `<div class="actions">${f.can.resubmit ? `<button class="primary small" data-fix="${f.id}">修改後重送</button>` : ''}${
                f.can.withdraw ? `<button class="primary small danger" data-withdraw="${f.id}" ${busy ? 'disabled' : ''}>撤回</button>` : ''
              }</div>`,
              busy,
            ),
          )
          .join('')
      : '<p class="fine">還沒有請假單。</p>';
    const locked = fixing?.managerApprovedAt ? '店長已核准、班表已改，日期與代理人不會變，只能改假別、事由、證明文件。' : '';
    const head = fixing
      ? `<p class="notice">修改被退回的請假單（原因：${esc(fixing.note)}），送出後回到${fixing.authority === 'owner' ? '主管' : '店長'}。${locked}</p>`
      : '';
    const room = MAX_PROOFS - (fixing?.proofs.filter((p) => !p.expired).length ?? 0);
    app.innerHTML = `
      <header><button class="nav" data-back aria-label="返回">✕</button>
        <div class="title"><h1>請假單</h1><small>班表發佈後的請假</small></div>
        ${pageToolsHtml('請假單', [fixing && { attr: 'data-fix-cancel', label: '不改了' }, { attr: 'data-submit', label: fixing ? '重送' : '送出', disabled: busy, primary: true }])}
        ${userBadge()}</header>
      ${notice ? `<section class="panel result">${notice}</section>` : ''}
      <section class="panel"><h2>${fixing ? '修改後重送' : '新的請假單'}</h2>
        ${editorHtml(draft, days, head, room)}
        <p class="fine">只能請自己有排班的時段。${reviewer}核准後班表會自動改：有代理人就換人，沒有就出現缺口。${reviewer}核准前可以撤回。休假登記（指定休假）不用填請假單。</p></section>
      <section class="panel"><h2>我的請假單</h2>${list}</section>`;
  };

  const reload = async () => {
    forms = await api.mine();
    render();
  };

  const act = async (fn: () => Promise<unknown>, ok: string | (() => string), reset: boolean) => {
    if (busy) return;
    busy = true;
    notice = '';
    render();
    try {
      const warning = await fn();
      notice = `<p class="ok">${typeof ok === 'string' ? ok : ok()}</p>${typeof warning === 'string' && warning ? `<p class="error">${esc(warning)}</p>` : ''}`;
      if (reset) {
        fixing = null;
        draft = emptyDraft();
        days.clear();
      }
    } catch (err) {
      notice = `<p class="error">${esc((err as Error).message)}</p>`;
    } finally {
      busy = false;
    }
    await reload().catch(() => render());
    toTop();
  };

  const page = new AbortController();
  const { signal } = page;
  bindFormPrint(app, signal, proofApi, {
    find: (id) => {
      const f = forms.find((x) => x.id === id);
      return f ? leavePrint(f) : undefined;
    },
    say: (html) => {
      notice = html ?? '';
      render();
    },
  });
  bindEditor(app, () => ({ draft }), render, (date) => void loadDay(date), signal);
  bindProofs(app, proofApi, signal, {
    pending: () => draft.photos,
    room: () => MAX_PROOFS - (fixing?.proofs.filter((p) => !p.expired).length ?? 0),
    changed: render,
    reload,
    say: (html) => {
      notice = html;
      render();
    },
  });

  app.addEventListener('click', (e) => {
    const t = (e.target as HTMLElement).closest<HTMLElement>('button');
    if (!t) return;
    if (t.hasAttribute('data-back')) {
      page.abort();
      onDone();
    } else if (t.hasAttribute('data-submit')) {
      const f = fieldsOf(draft);
      const photos = [...draft.photos];
      if (fixing) {
        const id = fixing.id;
        // Photos first: once resent, a form the 店長 already approved is locked again.
        void act(async () => {
          const warning = await uploadAll(proofApi, 'leave', id, photos);
          await api.resubmit(id, f);
          return warning;
        }, '已重送', true);
      } else
      {
        // The 店長本人's own form skips the 店長 and goes straight to the 主管.
        let waitsFor = '店長';
        void act(
          async () => {
            const form = await api.submit(f);
            if (form.status === 'ownerPending') waitsFor = '主管';
            return uploadAll(proofApi, 'leave', form.id, photos);
          },
          () => `已送出，等${waitsFor}審核`,
          true,
        );
      }
    } else if (t.dataset.withdraw) {
      const id = t.dataset.withdraw;
      void act(() => api.withdraw(id), '已撤回', fixing?.id === id);
    } else if (t.dataset.fix) {
      fixing = forms.find((f) => f.id === t.dataset.fix) ?? null;
      if (fixing) {
        draft = draftOf(fixing);
        days.clear();
        notice = '';
        for (const d of draft.dates) void loadDay(d);
        toTop();
      }
    } else if (t.hasAttribute('data-fix-cancel')) {
      fixing = null;
      draft = emptyDraft();
      days.clear();
      render();
    }
  }, { signal });

  app.innerHTML = '<div class="center"><p>讀取中…</p></div>';
  reload().then(toTop, (err) => {
    app.innerHTML = `<div class="center"><p class="error">${esc((err as Error).message)}</p><button class="primary" data-back>返回</button></div>`;
  });
  return {
    // The list and the roster of the days in the form; what was filled in stays.
    refresh: async () => {
      await reload();
      await Promise.all(draft.dates.map(loadDay));
    },
    unsaved: () => filledIn(draft, fixing ? draftOf(fixing) : emptyDraft()),
  };
}

// ---- the 店長 / 主管 page ----

/** The 主管's batch: every 主管-approved form with a day in the month, by first day then name. */
const approvedInMonth = (v: LeaveFormAdminView) => v.forms.filter((f) => f.status === 'approved').sort(byDateThenName);

const shiftMonth = (month: string, by: number) => {
  const d = new Date(`${month}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + by);
  return d.toISOString().slice(0, 7);
};

export function showAdminLeaveFormPage(
  app: HTMLElement,
  api: AdminLeaveFormApi,
  proofApi: ProofApi,
  onDone: () => void,
  isOwner: boolean,
  mem: PageMemory = NO_MEMORY,
): PageHandle {
  let view: LeaveFormAdminView | null = null;
  let month: string | undefined = monthOf(mem.initial.month);
  let notice = '';
  let busy = false;
  let noting: { id: string; kind: 'return' | 'reject' | 'cancel'; dates?: string[] } | null = null;
  /** The 主管's choice on a form being approved (主管's level) or changed (already approved). */
  let choosing: { id: string; edit: boolean; kind: LeaveKind; pay: LeavePay | ''; deduct: 'yes' | 'no' | '' } | null = null;
  /** 代填 for a colleague. */
  let proxy: { staffId: string; draft: Draft } | null = null;
  const days: Days = new Map();

  const loadDay = async (date: string) => {
    if (!proxy?.staffId) return;
    const staffId = proxy.staffId;
    days.set(date, null);
    render();
    try {
      days.set(date, await api.day(date, staffId));
    } catch (err) {
      days.set(date, (err as Error).message);
    }
    render();
  };

  const noteBox = (f: LeaveFormView) => {
    if (noting?.id !== f.id) return '';
    const label = { return: '退回原因（必填，同事會看到）', reject: '駁回原因（可不填）', cancel: '取消原因（可不填）' }[noting.kind];
    const verb = { return: '退回', reject: '駁回', cancel: '取消請假' }[noting.kind];
    let hint = '';
    if (noting.kind === 'cancel') {
      const ahead = new Set(f.cancellable);
      const boxes = f.days
        .map((d) => {
          const ok = ahead.has(d.date);
          const on = ok && (noting!.dates?.includes(d.date) ?? true);
          return `<label class="att-check"><input type="checkbox" data-cancel-day="${d.date}" ${on ? 'checked' : ''} ${ok ? '' : 'disabled'}> ${mmdd(d.date)}（${weekday(d.date)}）${ok ? '' : '已開始，不能取消'}</label>`;
        })
        .join('');
      hint = `<p class="fine">勾選要取消的日子：只取消部分日子時會拆單，其餘日子保留（之後可由主管改假別）。取消的日子班表改回：申請人回到原本的班，代理人移除；核准後被手動改過的格子不會動。</p>${boxes}`;
    }
    return `<div class="att-note">${hint}<textarea data-note rows="2" maxlength="500" placeholder="${label}"></textarea>
      <div class="actions"><button class="primary small danger" data-note-ok ${busy ? 'disabled' : ''}>確定${verb}</button>
      <button class="link" data-note-cancel>不要</button></div></div>`;
  };

  const choiceOf = (f: LeaveFormView, edit: boolean, kind: LeaveKind = f.kind): NonNullable<typeof choosing> => {
    const d = kind === f.kind && edit ? { pay: f.pay, deductAttendance: f.deductAttendance } : (view?.payDefaults?.[kind] ?? f.defaults);
    const deduct = NO_DEDUCT_KINDS.has(kind) ? 'no' : d?.deductAttendance == null ? '' : d.deductAttendance ? 'yes' : 'no';
    return { id: f.id, edit, kind, pay: d?.pay ?? '', deduct };
  };

  /** The 主管's panel: type, 工資給付, 全勤 (Rules defaults filled in), then 核准 / 儲存. */
  const choiceBox = (f: LeaveFormView) => {
    if (choosing?.id !== f.id) return '';
    const c = choosing;
    const kinds = KINDS.filter(([k]) => !(k === 'special' && f.from))
      .map(([k, label]) => `<option value="${k}" ${k === c.kind ? 'selected' : ''}>${label}${k === f.kind ? '（原假別）' : ''}</option>`)
      .join('');
    const pays = (['full', 'half', 'none'] as LeavePay[])
      .map((p) => `<button class="chip${c.pay === p ? ' on' : ''}" data-pay="${p}">${PAY_LABEL[p]}</button>`)
      .join('');
    const locked = NO_DEDUCT_KINDS.has(c.kind);
    const deducts = `<button class="chip${c.deduct === 'yes' ? ' on' : ''}" data-deduct="yes" ${locked ? 'disabled' : ''}>扣</button>
      <button class="chip${c.deduct === 'no' ? ' on' : ''}" data-deduct="no">不扣</button>${locked ? '<span class="fine">依法不扣全勤</span>' : ''}`;
    const roster = !c.edit && !f.managerApprovedAt && !f.from ? '（改班表）' : '';
    return `<div class="att-note">
      <label class="att-field">假別 <select data-owner-kind>${kinds}</select></label>
      <h3>工資給付</h3><div class="chips">${pays}</div>
      <h3>全勤</h3><div class="chips">${deducts}</div>
      <p class="fine">預設值依 Rules 分頁「請假預設：假別」；扣全勤由薪資 App 依天數比例扣。無故缺勤可改成「其他」・不給・扣。</p>
      <textarea data-note rows="2" maxlength="500" placeholder="${c.edit ? '修改原因（可不填）' : '備註（可不填）'}"></textarea>
      <div class="actions"><button class="primary small" data-choice-ok ${busy || !c.pay || !c.deduct ? 'disabled' : ''}>${c.edit ? '儲存修改' : `主管核准${roster}`}</button>
      ${c.edit ? '' : `<button class="primary small danger" data-open-note="return" data-id="${f.id}">退回修改</button>`}
      <button class="link" data-choice-cancel>不要</button></div></div>`;
  };

  const controls = (f: LeaveFormView) => {
    const b: string[] = [];
    if (f.can.decide && f.status === 'ownerPending') {
      if (choosing?.id !== f.id) b.push(`<button class="primary small" data-choose="${f.id}">主管核准…</button>`);
    } else if (f.can.decide) {
      if (f.proofs.some((p) => !p.expired)) {
        b.push(`<label class="att-check"><input type="checkbox" data-proof-seen="${f.id}"> 已看過證明</label>`);
      }
      b.push(`<button class="primary small" data-approve="${f.id}" ${busy ? 'disabled' : ''}>核准（改班表）</button>`);
      b.push(`<button class="primary small danger" data-open-note="return" data-id="${f.id}">退回修改</button>`);
      b.push(`<button class="primary small danger" data-open-note="reject" data-id="${f.id}">駁回</button>`);
    }
    if (f.can.edit && choosing?.id !== f.id) b.push(`<button class="primary small" data-edit="${f.id}">修改假別・工資・全勤</button>`);
    if (f.can.cancel) b.push(`<button class="primary small danger" data-open-note="cancel" data-id="${f.id}">取消請假</button>`);
    return `${b.length ? `<div class="actions">${b.join('')}</div>` : ''}${choiceBox(f)}${noteBox(f)}`;
  };

  const render = () => {
    if (!view) return;
    const v = view;
    const pending = v.pending.length ? v.pending.map((f) => formLine(f, true, controls(f), busy)).join('') : '<p class="fine">沒有待審核的請假單。</p>';
    const pendingIds = new Set(v.pending.map((f) => f.id));
    const monthForms = v.forms.filter((f) => !pendingIds.has(f.id));
    const list = monthForms.length ? monthForms.map((f) => formLine(f, true, controls(f), busy)).join('') : '<p class="fine">這個月沒有其他請假單。</p>';
    const [y, m] = v.month.split('-');

    let editor = '';
    if (proxy) {
      const p = proxy;
      const staffSelect = `<label class="att-field">同事 <select data-proxy-staff><option value="">選同事…</option>${v.staff
        .map((s) => `<option value="${s.staffId}" ${s.staffId === p.staffId ? 'selected' : ''}>${esc(s.name)}</option>`)
        .join('')}</select></label>`;
      editor = `<section class="panel"><h2>代填請假單</h2>
        ${p.staffId ? editorHtml(p.draft, days, staffSelect) : staffSelect}
        <p class="fine">代填直接算店長已核准（班表立即改），單上註明「${proxyLabel(isOwner ? 'owner' : 'manager')}」，再送主管；店長本人的單會先送主管。</p></section>`;
    }

    app.innerHTML = `
      <header><button class="nav" data-back aria-label="返回">✕</button>
        <div class="title"><h1>請假單審核</h1><small>核准即改班表</small></div>
        ${pageToolsHtml('代填與批次列印', [
          !proxy && { attr: 'data-proxy', label: '代填請假單' },
          proxy && { attr: 'data-proxy-cancel', label: '取消' },
          !!proxy?.staffId && { attr: 'data-submit', label: '代填送出', disabled: busy, primary: true },
          isOwner && batchTool(approvedInMonth(v).length),
        ])}
        ${userBadge()}</header>
      ${isOwner ? '<section class="panel"><p class="fine">主管：店長能做的這裡都能做，另外做最後核准（工資給付、全勤）。主管只有核准與退回，退回的單由同事修改後直接回到主管。已核准的單會進「LeavePayroll」分頁給薪資 App。</p></section>' : ''}
      ${notice ? `<section class="panel result">${notice}</section>` : ''}
      ${editor}
      <section class="panel"><h2>待審核（${v.pending.length}）</h2>${pending}</section>
      <section class="panel"><div class="att-month"><button class="chip" data-month="-1">◀ 上月</button>
        <h2>${y} 年 ${Number(m)} 月</h2><button class="chip" data-month="1">下月 ▶</button></div>
        ${list}</section>`;
  };

  const reload = async () => {
    view = await api.list(month);
    month = view.month;
    mem.save({ month });
    keepTyped(app, render);
  };

  const act = async (fn: () => Promise<string>) => {
    if (busy) return;
    busy = true;
    notice = '';
    render();
    try {
      const [ok, warning] = (await fn()).split('\n');
      notice = `<p class="ok">${esc(ok)}</p>${warning ? `<p class="error">${esc(warning)}</p>` : ''}`;
      noting = null;
      choosing = null;
      proxy = null;
      days.clear();
    } catch (err) {
      notice = `<p class="error">${esc((err as Error).message)}</p>`;
    } finally {
      busy = false;
    }
    await reload().catch(() => render());
    toTop();
  };

  const page = new AbortController();
  const { signal } = page;
  bindFormPrint(app, signal, proofApi, {
    find: (id) => {
      const f = view && [...view.pending, ...view.forms].find((x) => x.id === id);
      return f ? leavePrint(f) : undefined;
    },
    batch: () => (view ? approvedInMonth(view).map(leavePrint) : []),
    say: (html) => {
      notice = html ?? '';
      render();
    },
  });
  bindEditor(app, () => proxy, render, (date) => void loadDay(date), signal);
  bindProofs(app, proofApi, signal, {
    pending: () => proxy?.draft.photos ?? null,
    changed: render,
    reload,
    say: (html) => {
      notice = html;
      render();
    },
  });

  app.addEventListener('change', (e) => {
    const t = e.target as HTMLSelectElement;
    if (t.hasAttribute('data-cancel-day') && noting) {
      noting.dates = [...app.querySelectorAll<HTMLInputElement>('[data-cancel-day]')].filter((x) => x.checked).map((x) => x.dataset.cancelDay!);
      return;
    }
    if (t.hasAttribute('data-owner-kind') && choosing) {
      const f = [...(view?.pending ?? []), ...(view?.forms ?? [])].find((x) => x.id === choosing!.id);
      if (f) choosing = choiceOf(f, choosing.edit, t.value as LeaveKind);
      render();
      return;
    }
    if (t.hasAttribute('data-proxy-staff') && proxy) {
      proxy.staffId = t.value;
      proxy.draft.subs = {};
      days.clear();
      for (const d of proxy.draft.dates) void loadDay(d);
      render();
    }
  }, { signal });

  app.addEventListener('click', (e) => {
    const t = (e.target as HTMLElement).closest<HTMLElement>('button');
    if (!t) return;
    if (t.hasAttribute('data-back')) {
      page.abort();
      onDone();
      return;
    }
    if (!view) return;
    const v = view;
    const formById = (id: string) => [...v.pending, ...v.forms].find((x) => x.id === id);
    if (t.dataset.choose || t.dataset.edit) {
      const f = formById((t.dataset.choose ?? t.dataset.edit)!);
      if (f) choosing = choiceOf(f, !!t.dataset.edit);
      noting = null;
      render();
      return;
    }
    if (choosing && (t.dataset.pay || t.dataset.deduct)) {
      if (t.dataset.pay) choosing.pay = t.dataset.pay as LeavePay;
      if (t.dataset.deduct && !(t.dataset.deduct === 'yes' && NO_DEDUCT_KINDS.has(choosing.kind))) choosing.deduct = t.dataset.deduct as 'yes' | 'no';
      render();
      return;
    }
    if (t.hasAttribute('data-choice-cancel')) {
      choosing = null;
      render();
      return;
    }
    if (t.hasAttribute('data-choice-ok') && choosing) {
      const c = choosing;
      const note = app.querySelector<HTMLTextAreaElement>('[data-note]')?.value ?? '';
      const choice = { kind: c.kind, pay: c.pay, deduct: c.deduct };
      void act(async () =>
        c.edit ? (await api.change(c.id, choice, note), '已修改，薪資分頁已更新') : (await api.ownerApprove(c.id, choice, note), '主管已核准，已進薪資分頁'),
      );
      return;
    }
    if (t.dataset.approve) {
      const id = t.dataset.approve;
      const seen = !!app.querySelector<HTMLInputElement>(`[data-proof-seen="${CSS.escape(id)}"]`)?.checked;
      void act(async () => (await api.review(id, 'approve', '', seen), '已核准，班表已更新；接著等主管核准'));
    } else if (t.dataset.openNote) {
      noting = { id: t.dataset.id!, kind: t.dataset.openNote as 'return' | 'reject' | 'cancel' };
      choosing = null;
      render();
      app.querySelector<HTMLTextAreaElement>('[data-note]')?.focus();
    } else if (t.hasAttribute('data-note-cancel')) {
      noting = null;
      render();
    } else if (t.hasAttribute('data-note-ok') && noting) {
      const { id, kind } = noting;
      const note = app.querySelector<HTMLTextAreaElement>('[data-note]')?.value ?? '';
      if (kind === 'cancel') {
        const dates = [...app.querySelectorAll<HTMLInputElement>('[data-cancel-day]')].filter((x) => x.checked).map((x) => x.dataset.cancelDay!);
        if (!dates.length) {
          notice = '<p class="error">請至少勾選一天</p>';
          render();
          return;
        }
        void act(async () => {
          const out = await api.cancel(id, note, dates);
          const what = out.split ? `已取消 ${out.split.days.map((d) => mmdd(d.date)).join('、')}（拆單，其餘日子保留）` : '已取消請假';
          return out.warnings.length ? `${what}。注意：${out.warnings.join('；')}` : `${what}，班表已改回`;
        });
      } else void act(async () => (await api.review(id, kind, note), kind === 'return' ? '已退回，等同事修改' : '已駁回，班表不動'));
    } else if (t.dataset.month) {
      month = shiftMonth(view.month, Number(t.dataset.month));
      void reload().catch((err) => {
        notice = `<p class="error">${esc((err as Error).message)}</p>`;
        render();
      });
    } else if (t.hasAttribute('data-proxy')) {
      proxy = { staffId: '', draft: emptyDraft() };
      days.clear();
      render();
      toTop();
    } else if (t.hasAttribute('data-proxy-cancel')) {
      proxy = null;
      render();
    } else if (t.hasAttribute('data-submit') && proxy) {
      const p = proxy;
      const photos = [...p.draft.photos];
      void act(async () => {
        const form = await api.fileFor(p.staffId, fieldsOf(p.draft));
        const warning = await uploadAll(proofApi, 'leave', form.id, photos);
        return `已代填，班表已更新${warning ? `\n${warning}` : ''}`;
      });
    }
  }, { signal });

  app.innerHTML = '<div class="center"><p>讀取中…</p></div>';
  firstLoad(reload, !!month, () => (month = undefined)).then(toTop, (err) => {
    app.innerHTML = `<div class="center"><p class="error">${esc((err as Error).message)}</p><button class="primary" data-back>返回</button></div>`;
  });
  return {
    refresh: reload,
    unsaved: () => (!!proxy && filledIn(proxy.draft, emptyDraft())) || !!app.querySelector<HTMLTextAreaElement>('[data-note]')?.value,
  };
}
