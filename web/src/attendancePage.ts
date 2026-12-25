import { proxyLabel } from '../../src/app/formPrint';
import type { AttendanceAdminView, AttendanceView, DayShift } from '../../src/app/attendance';
import type { AttendanceForm, AttendanceReason } from '../../src/domain/types';

import { pageToolsHtml } from './rosterTools';
import { attendancePrint, batchTool, bindFormPrint, byDateThenName, printButton, proofSeenBy } from './formPrint';
import { MAX_PROOFS, bindProofs, pickerHtml, proofsHtml, uploadAll, type PendingPhoto, type ProofApi } from './proofPhotos';
import { keepTyped, type PageHandle } from './refreshPage';
import { NO_MEMORY, firstLoad, monthOf, type PageMemory } from './routeMemory';
import { toTop, userBadge } from './ui';

// 出勤異常申請 pages: the colleague's (fill in, own list, fix returned forms,
// withdraw) and the reviewer's (店長 / 主管: pending list, month list, edit /
// void approved forms, 代填 for the 店長).

const REASONS: [AttendanceReason, string][] = [
  ['traffic', '交通'],
  ['family', '家庭'],
  ['health', '身體不適'],
  ['other', '其他'],
];
const SHIFT_NAME = { early: '早班', late: '晚班' } as const;
const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const mmdd = (iso: string) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;
const weekday = (iso: string) => WEEKDAYS[(new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7];
const mins = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
const taipeiToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' }).format(new Date());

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
export type AttendanceFields = Record<'date' | 'late' | 'early' | 'makeupDate' | 'makeupFrom' | 'makeupTo' | 'reasonKind' | 'reason', string>;

export interface AttendanceApi {
  day(date: string, staffId?: string): Promise<DayShift>;
  mine(): Promise<AttendanceView[]>;
  submit(fields: AttendanceFields): Promise<AttendanceForm>;
  resubmit(formId: string, fields: AttendanceFields): Promise<AttendanceForm>;
  withdraw(formId: string): Promise<AttendanceForm>;
}

export interface AdminAttendanceApi {
  day(date: string, staffId: string): Promise<DayShift>;
  list(month?: string): Promise<AttendanceAdminView>;
  /** seenUpdate (review / edit / void) = the form's `updatedAt` as shown: refused when somebody was faster. */
  review(formId: string, decision: 'approve' | 'return' | 'reject', note: string, proofSeen: boolean, seenUpdate: string): Promise<AttendanceForm>;
  fileFor(staffId: string, fields: AttendanceFields): Promise<AttendanceForm>;
  edit(formId: string, fields: AttendanceFields, seenUpdate: string): Promise<AttendanceForm>;
  void(formId: string, note: string, seenUpdate: string): Promise<AttendanceForm>;
}

// ---- the form editor (shared) ----

interface Draft {
  date: string;
  late: boolean;
  lateAt: string;
  early: boolean;
  earlyAt: string;
  makeup: boolean;
  makeupDate: string;
  makeupFrom: string;
  makeupTo: string;
  reasonKind: AttendanceReason | '';
  reason: string;
  /** Proof photos picked, uploaded with the form. */
  photos: PendingPhoto[];
}

const emptyDraft = (): Draft => ({
  date: taipeiToday(),
  late: false,
  lateAt: '',
  early: false,
  earlyAt: '',
  makeup: false,
  makeupDate: '',
  makeupFrom: '',
  makeupTo: '',
  reasonKind: '',
  reason: '',
  photos: [],
});

const draftOf = (f: AttendanceForm): Draft => ({
  date: f.date,
  late: !!f.lateArrival,
  lateAt: f.lateArrival ?? '',
  early: !!f.earlyLeave,
  earlyAt: f.earlyLeave ?? '',
  makeup: !!f.makeupFrom,
  makeupDate: f.makeupDate ?? '',
  makeupFrom: f.makeupFrom ?? '',
  makeupTo: f.makeupTo ?? '',
  reasonKind: f.reasonKind,
  reason: f.reason,
  photos: [],
});

/** Something was filled in compared with `base` (a changed date alone does not count). */
const filledIn = (d: Draft, base: Draft): boolean => {
  const key = (x: Draft) => JSON.stringify({ ...x, date: '', photos: x.photos.length });
  return key(d) !== key(base);
};

const fieldsOf = (d: Draft): AttendanceFields => ({
  date: d.date,
  late: d.late ? d.lateAt : '',
  early: d.early ? d.earlyAt : '',
  makeupDate: d.makeup ? d.makeupDate || d.date : '',
  makeupFrom: d.makeup ? d.makeupFrom : '',
  makeupTo: d.makeup ? d.makeupTo : '',
  reasonKind: d.reasonKind,
  reason: d.reason,
});

/** Minutes shown next to each part while typing (the server works them out again). */
function minutesText(d: Draft, day: DayShift | null): { late: string; early: string; makeup: string } {
  const out = { late: '', early: '', makeup: '' };
  if (day?.start && d.lateAt) {
    const m = mins(d.lateAt) - mins(day.start);
    out.late = m > 0 ? `遲到 ${m} 分鐘` : '要晚於上班時間';
  }
  if (day?.end && d.earlyAt) {
    const m = mins(day.end) - mins(d.earlyAt);
    out.early = m > 0 ? `早退 ${m} 分鐘` : '要早於下班時間';
  }
  if (d.makeupFrom && d.makeupTo) {
    const m = mins(d.makeupTo) - mins(d.makeupFrom);
    out.makeup = m > 0 ? `補 ${m} 分鐘` : '結束要晚於開始';
  }
  return out;
}

function dayText(day: DayShift | null): string {
  if (!day) return '讀取班表中…';
  if (!day.shifts.length) return `${mmdd(day.date)}（${weekday(day.date)}）沒有排班：只能申請補時數`;
  return `${mmdd(day.date)}（${weekday(day.date)}）${day.shifts.map((s) => SHIFT_NAME[s]).join('＋')} ${day.start}–${day.end}`;
}

/** room: photos that may still be added; null = no photo picker (editing an approved form). */
function editorHtml(d: Draft, day: DayShift | null, extra = '', room: number | null = MAX_PROOFS): string {
  const m = minutesText(d, day);
  const scheduled = !!day?.shifts.length;
  const check = (key: 'late' | 'early' | 'makeup', label: string, disabled = false) =>
    `<label class="att-check"><input type="checkbox" data-f="${key}" ${d[key] ? 'checked' : ''} ${disabled ? 'disabled' : ''}> ${label}</label>`;
  return `<div class="att-form">
    ${extra}
    <label class="att-field">日期 <input type="date" data-f="date" value="${d.date}"></label>
    <p class="fine" data-day-text>${esc(dayText(day))}</p>
    ${check('late', '遲到', !scheduled)}
    ${d.late && scheduled ? `<div class="att-sub"><label>實際到達 <input type="time" data-f="lateAt" value="${d.lateAt}"></label> <span class="att-min" data-min="late">${m.late}</span></div>` : ''}
    ${check('early', '早退', !scheduled)}
    ${d.early && scheduled ? `<div class="att-sub"><label>實際或預計離開 <input type="time" data-f="earlyAt" value="${d.earlyAt}"></label> <span class="att-min" data-min="early">${m.early}</span></div>` : ''}
    ${check('makeup', '補時數')}
    ${d.makeup ? `<div class="att-sub"><label>日期 <input type="date" data-f="makeupDate" value="${d.makeupDate || d.date}"></label>
      <label>從 <input type="time" data-f="makeupFrom" value="${d.makeupFrom}"></label>
      <label>到 <input type="time" data-f="makeupTo" value="${d.makeupTo}"></label> <span class="att-min" data-min="makeup">${m.makeup}</span></div>` : ''}
    <h3>事由</h3>
    <div class="chips">${REASONS.map(([k, label]) => `<button class="chip${d.reasonKind === k ? ' on' : ''}" data-reason="${k}">${label}</button>`).join('')}</div>
    <textarea data-f="reason" rows="2" maxlength="500" placeholder="${d.reasonKind === 'other' ? '請說明原因（必填）' : '補充說明（可不填）'}">${esc(d.reason)}</textarea>
    ${room === null ? '' : pickerHtml('attendance', d.photos, room)}
  </div>`;
}

/**
 * Keeps a draft in step with the editor's inputs. Typing only patches the
 * minute labels (a full re-render would drop the focus); toggles re-render.
 */
function bindEditor(
  app: HTMLElement,
  get: () => { draft: Draft; day: DayShift | null } | null,
  rerender: () => void,
  onDate: (date: string) => void,
  signal: AbortSignal,
): void {
  const patchMinutes = () => {
    const s = get();
    if (!s) return;
    const m = minutesText(s.draft, s.day);
    for (const key of ['late', 'early', 'makeup'] as const) {
      const el = app.querySelector(`[data-min="${key}"]`);
      if (el) el.textContent = m[key];
    }
  };
  app.addEventListener('input', (e) => {
    const s = get();
    const t = e.target as HTMLInputElement;
    const key = t.dataset.f as keyof Draft | undefined;
    if (!s || !key || t.type === 'checkbox') return;
    (s.draft as unknown as Record<string, string>)[key] = t.value;
    if (key === 'date') onDate(t.value);
    else patchMinutes();
  }, { signal });
  app.addEventListener('change', (e) => {
    const s = get();
    const t = e.target as HTMLInputElement;
    const key = t.dataset.f as 'late' | 'early' | 'makeup' | undefined;
    if (!s || !key || t.type !== 'checkbox') return;
    s.draft[key] = t.checked;
    rerender();
  }, { signal });
  app.addEventListener('click', (e) => {
    const s = get();
    const t = (e.target as HTMLElement).closest<HTMLElement>('button');
    if (!s || !t) return;
    if (t.dataset.reason) {
      s.draft.reasonKind = t.dataset.reason as AttendanceReason;
      rerender();
    }
  }, { signal });
}

// ---- a form as a line in a list ----

function formLine(f: AttendanceView, showName: boolean, controls: string, busy = false): string {
  const parts: string[] = [];
  if (f.lateMinutes) parts.push(`遲到 ${f.lateMinutes} 分（${f.lateArrival} 到）`);
  if (f.earlyMinutes) parts.push(`早退 ${f.earlyMinutes} 分（${f.earlyLeave} 離開）`);
  if (f.makeupMinutes) parts.push(`補時數 ${mmdd(f.makeupDate!)} ${f.makeupFrom}–${f.makeupTo}（${f.makeupMinutes} 分）`);
  const shift = f.shifts.length ? `${f.shifts.map((s) => SHIFT_NAME[s]).join('＋')} ${f.shiftStart}–${f.shiftEnd}` : '未排班';
  const reason = REASONS.find(([k]) => k === f.reasonKind)?.[1] ?? '';
  const marks = [
    f.overdue ? '<span class="tag warn">逾期申請</span>' : '',
    f.proxy ? `<span class="tag">${proxyLabel(f.proxyBy)}</span>` : '',
    `<span class="tag st-${f.status}">${f.statusLabel}</span>`,
  ].join(' ');
  return `<div class="att-line">
    <div><strong>${showName ? `${esc(f.name)}　` : ''}${mmdd(f.date)}（${weekday(f.date)}）</strong> ${marks} ${printButton(f.id)}</div>
    <div>${parts.join('・')}</div>
    <div class="fine">${shift}・事由：${reason}${f.reason ? `，${esc(f.reason)}` : ''}・送出 ${taipei(f.submittedAt)}${f.proofSeen ? `・${proofSeenBy(f)}已看過證明` : ''}</div>
    ${proofsHtml('attendance', f, busy)}
    ${f.note ? `<div class="fine">${f.status === 'returned' ? '退回原因' : f.status === 'voided' ? '作廢原因' : '原因'}：${esc(f.note)}</div>` : ''}
    ${controls}
  </div>`;
}

// ---- the colleague's page ----

export function showAttendancePage(
  app: HTMLElement,
  api: AttendanceApi,
  proofApi: ProofApi,
  onDone: () => void,
  /** The 店長 filing their own: forms go straight to the 主管. */
  selfIsManager = false,
): PageHandle {
  const reviewer = selfIsManager ? '主管' : '店長或主管';
  let forms: AttendanceView[] = [];
  let draft = emptyDraft();
  let day: DayShift | null = null;
  /** The returned form being fixed, if any. */
  let fixing: AttendanceView | null = null;
  let notice = '';
  let busy = false;
  let dayReq = 0;

  const loadDay = async (date: string) => {
    const req = ++dayReq;
    day = null;
    render();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
    try {
      const d = await api.day(date);
      if (req === dayReq) day = d;
    } catch (err) {
      notice = `<p class="error">${esc((err as Error).message)}</p>`;
    }
    if (req === dayReq) render();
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
      : '<p class="fine">還沒有申請。</p>';
    const room = MAX_PROOFS - (fixing?.proofs.filter((p) => !p.expired).length ?? 0);
    const head = fixing
      ? `<p class="notice">修改 ${mmdd(fixing.date)} 被退回的申請（原因：${esc(fixing.note)}），送出後回到${fixing.authority === 'owner' ? '主管' : '店長或主管'}。</p>`
      : '';
    app.innerHTML = `
      <header><button class="nav" data-back aria-label="返回">✕</button>
        <div class="title"><h1>出勤異常申請</h1><small>遲到・早退・補時數</small></div>
        ${pageToolsHtml('申請', [fixing && { attr: 'data-fix-cancel', label: '不改了' }, { attr: 'data-submit', label: fixing ? '重送' : '送出', disabled: busy, primary: true }])}
        ${userBadge()}</header>
      ${notice ? `<section class="panel result">${notice}</section>` : ''}
      <section class="panel"><h2>${fixing ? '修改後重送' : '新的申請'}</h2>
        ${editorHtml(draft, day, head, room)}
        <p class="fine">送出後由${reviewer}審核；不影響班表與薪資。超過時限才送出會標記「逾期申請」。</p></section>
      <section class="panel"><h2>我的申請</h2>${list}</section>`;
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
        void loadDay(draft.date);
      }
    } catch (err) {
      notice = `<p class="error">${esc((err as Error).message)}</p>`;
    } finally {
      busy = false;
    }
    await reload().catch(() => render());
    toTop();
  };

  // Every listener of this page goes when it closes, so a later page never sees them.
  const page = new AbortController();
  const { signal } = page;
  bindFormPrint(app, signal, proofApi, {
    find: (id) => {
      const f = forms.find((x) => x.id === id);
      return f ? attendancePrint(f) : undefined;
    },
    say: (html) => {
      notice = html ?? '';
      render();
    },
  });
  bindEditor(app, () => ({ draft, day }), render, (date) => void loadDay(date), signal);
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
        void act(async () => {
          const warning = await uploadAll(proofApi, 'attendance', id, photos);
          await api.resubmit(id, f);
          return warning;
        }, '已重送', true);
      } else
      {
        // The 店長本人's own form skips the 店長 and goes straight to the 主管.
        let waitsFor = '店長或主管';
        void act(
          async () => {
            const form = await api.submit(f);
            if (form.status === 'ownerPending') waitsFor = '主管';
            return uploadAll(proofApi, 'attendance', form.id, photos);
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
        notice = '';
        void loadDay(draft.date);
        toTop();
      }
    } else if (t.hasAttribute('data-fix-cancel')) {
      fixing = null;
      draft = emptyDraft();
      void loadDay(draft.date);
    }
  }, { signal });

  app.innerHTML = '<div class="center"><p>讀取中…</p></div>';
  reload().then(
    () => {
      void loadDay(draft.date);
      toTop();
    },
    (err) => {
      app.innerHTML = `<div class="center"><p class="error">${esc((err as Error).message)}</p><button class="primary" data-back>返回</button></div>`;
    },
  );
  return {
    // The list and the roster of the chosen day; what was filled in stays.
    refresh: async () => {
      await reload();
      await loadDay(draft.date);
    },
    unsaved: () => filledIn(draft, fixing ? draftOf(fixing) : emptyDraft()),
  };
}

// ---- the 店長 / 主管 page ----

const shiftMonth = (month: string, by: number) => {
  const d = new Date(`${month}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + by);
  return d.toISOString().slice(0, 7);
};

/** The 主管's batch: every approved form dated in the month, by date then name. */
const approvedInMonth = (v: AttendanceAdminView) => v.forms.filter((f) => f.status === 'approved').sort(byDateThenName);

export function showAdminAttendancePage(
  app: HTMLElement,
  api: AdminAttendanceApi,
  proofApi: ProofApi,
  onDone: () => void,
  isOwner: boolean,
  mem: PageMemory = NO_MEMORY,
): PageHandle {
  let view: AttendanceAdminView | null = null;
  let month: string | undefined = monthOf(mem.initial.month);
  let notice = '';
  let busy = false;
  /** Form whose return / reject / void reason box is open. */
  let noting: { id: string; kind: 'return' | 'reject' | 'void' } | null = null;
  /** The editor: 代填 for a colleague, or editing an approved form. */
  let editing: { mode: 'proxy' | 'edit'; formId?: string; seenUpdate?: string; staffId: string; draft: Draft; day: DayShift | null } | null = null;
  let dayReq = 0;

  const loadDay = async (date: string) => {
    if (!editing) return;
    const req = ++dayReq;
    editing.day = null;
    render();
    if (!editing.staffId || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
    try {
      const d = await api.day(date, editing.staffId);
      if (req === dayReq && editing) editing.day = d;
    } catch (err) {
      notice = `<p class="error">${esc((err as Error).message)}</p>`;
    }
    if (req === dayReq) render();
  };

  /** `updatedAt` of a form as it is on screen. */
  const seenUpdate = (id: string) => [...(view?.pending ?? []), ...(view?.forms ?? [])].find((f) => f.id === id)?.updatedAt ?? '';

  const noteBox = (f: AttendanceView) => {
    if (noting?.id !== f.id) return '';
    if (!(noting.kind === 'void' ? f.can.void : f.can.decide)) return ''; // somebody else handled it meanwhile
    const label = { return: '退回原因（必填，同事會看到）', reject: '駁回原因（可不填）', void: '作廢原因（必填）' }[noting.kind];
    const verb = { return: '退回', reject: '駁回', void: '作廢' }[noting.kind];
    return `<div class="att-note"><textarea data-note rows="2" maxlength="500" placeholder="${label}"></textarea>
      <div class="actions"><button class="primary small danger" data-note-ok ${busy ? 'disabled' : ''}>確定${verb}</button>
      <button class="link" data-note-cancel>取消</button></div></div>`;
  };

  const controls = (f: AttendanceView) => {
    const b: string[] = [];
    if (f.can.decide) {
      if (f.proofs.some((p) => !p.expired)) {
        b.push(`<label class="att-check"><input type="checkbox" data-proof-seen="${f.id}"> 已看過證明</label>`);
      }
      b.push(`<button class="primary small" data-approve="${f.id}" ${busy ? 'disabled' : ''}>核准</button>`);
      b.push(`<button class="primary small danger" data-open-note="return" data-id="${f.id}">退回修改</button>`);
      b.push(`<button class="primary small danger" data-open-note="reject" data-id="${f.id}">駁回</button>`);
    }
    if (f.can.edit) b.push(`<button class="primary small" data-edit="${f.id}">修改</button>`);
    if (f.can.void) b.push(`<button class="primary small danger" data-open-note="void" data-id="${f.id}">作廢</button>`);
    return `${b.length ? `<div class="actions">${b.join('')}</div>` : ''}${noteBox(f)}`;
  };

  const render = () => {
    if (!view) return;
    const v = view;
    const pending = v.pending.length ? v.pending.map((f) => formLine(f, true, controls(f), busy)).join('') : '<p class="fine">沒有待審核的申請。</p>';
    const pendingIds = new Set(v.pending.map((f) => f.id));
    const monthForms = v.forms.filter((f) => !pendingIds.has(f.id));
    const list = monthForms.length ? monthForms.map((f) => formLine(f, true, controls(f), busy)).join('') : '<p class="fine">這個月沒有其他申請。</p>';
    const [y, m] = v.month.split('-');

    let editor = '';
    if (editing) {
      const e = editing;
      const staffSelect =
        e.mode === 'proxy'
          ? `<label class="att-field">同事 <select data-proxy-staff><option value="">選同事…</option>${v.staff
              .map((s) => `<option value="${s.staffId}" ${s.staffId === e.staffId ? 'selected' : ''}>${esc(s.name)}</option>`)
              .join('')}</select></label>`
          : `<p class="notice">修改 ${esc(v.forms.find((f) => f.id === e.formId)?.name ?? '')} 已核准的申請（留 AuditLog）。</p>`;
      editor = `<section class="panel"><h2>${e.mode === 'proxy' ? '代填' : '修改'}</h2>
        ${e.staffId ? editorHtml(e.draft, e.day, staffSelect, e.mode === 'proxy' ? MAX_PROOFS : null) : staffSelect}
        ${e.mode === 'proxy' ? `<p class="fine">店長或主管代填直接算已核准，單上註明「${proxyLabel(isOwner ? 'owner' : 'manager')}」；店長本人的單會送主管。</p>` : ''}</section>`;
    }

    app.innerHTML = `
      <header><button class="nav" data-back aria-label="返回">✕</button>
        <div class="title"><h1>出勤異常審核</h1><small>遲到・早退・補時數</small></div>
        ${pageToolsHtml('代填與批次列印', [
          !editing && { attr: 'data-proxy', label: '代填申請' },
          editing && { attr: 'data-edit-cancel', label: '取消' },
          !!editing?.staffId && { attr: 'data-submit', label: editing.mode === 'proxy' ? '代填送出' : '儲存修改', disabled: busy, primary: true },
          isOwner && batchTool(approvedInMonth(v).length),
        ])}
        ${userBadge()}</header>
      ${isOwner ? '<section class="panel"><p class="fine">同事的申請，店長或主管任一人處理就算完成；店長本人的申請只有主管能審核。</p></section>' : ''}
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

  const act = async (fn: () => Promise<unknown>, ok: string) => {
    if (busy) return;
    busy = true;
    notice = '';
    render();
    try {
      const warning = await fn();
      notice = `<p class="ok">${ok}</p>${typeof warning === 'string' && warning ? `<p class="error">${esc(warning)}</p>` : ''}`;
      noting = null;
      editing = null;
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
      return f ? attendancePrint(f) : undefined;
    },
    batch: () => (view ? approvedInMonth(view).map(attendancePrint) : []),
    say: (html) => {
      notice = html ?? '';
      render();
    },
  });
  bindEditor(app, () => editing, render, (date) => void loadDay(date), signal);
  bindProofs(app, proofApi, signal, {
    pending: () => (editing?.mode === 'proxy' ? editing.draft.photos : null),
    changed: render,
    reload,
    say: (html) => {
      notice = html;
      render();
    },
  });

  app.addEventListener('change', (e) => {
    const t = e.target as HTMLSelectElement;
    if (t.hasAttribute('data-proxy-staff') && editing) {
      editing.staffId = t.value;
      void loadDay(editing.draft.date);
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
    if (t.dataset.approve) {
      const id = t.dataset.approve;
      const seen = !!app.querySelector<HTMLInputElement>(`[data-proof-seen="${CSS.escape(id)}"]`)?.checked;
      void act(() => api.review(id, 'approve', '', seen, seenUpdate(id)), '已核准');
    } else if (t.dataset.openNote) {
      noting = { id: t.dataset.id!, kind: t.dataset.openNote as 'return' | 'reject' | 'void' };
      render();
      app.querySelector<HTMLTextAreaElement>('[data-note]')?.focus();
    } else if (t.hasAttribute('data-note-cancel')) {
      noting = null;
      render();
    } else if (t.hasAttribute('data-note-ok') && noting) {
      const { id, kind } = noting;
      const note = app.querySelector<HTMLTextAreaElement>('[data-note]')?.value ?? '';
      if (kind === 'void') void act(() => api.void(id, note, seenUpdate(id)), '已作廢');
      else void act(() => api.review(id, kind, note, false, seenUpdate(id)), kind === 'return' ? '已退回，等同事修改' : '已駁回');
    } else if (t.dataset.month) {
      month = shiftMonth(view.month, Number(t.dataset.month));
      void reload().catch((err) => {
        notice = `<p class="error">${esc((err as Error).message)}</p>`;
        render();
      });
    } else if (t.hasAttribute('data-proxy')) {
      editing = { mode: 'proxy', staffId: '', draft: emptyDraft(), day: null };
      render();
      toTop();
    } else if (t.dataset.edit) {
      const f = view.forms.find((x) => x.id === t.dataset.edit) ?? view.pending.find((x) => x.id === t.dataset.edit);
      if (!f) return;
      editing = { mode: 'edit', formId: f.id, seenUpdate: f.updatedAt, staffId: f.staffId, draft: draftOf(f), day: null };
      void loadDay(f.date);
      toTop();
    } else if (t.hasAttribute('data-edit-cancel')) {
      editing = null;
      render();
    } else if (t.hasAttribute('data-submit') && editing) {
      const e = editing;
      const fields = fieldsOf(e.draft);
      const photos = [...e.draft.photos];
      if (e.mode === 'proxy') void act(async () => uploadAll(proofApi, 'attendance', (await api.fileFor(e.staffId, fields)).id, photos), '已代填');
      else void act(() => api.edit(e.formId!, fields, e.seenUpdate ?? ''), '已修改');
    }
  }, { signal });

  app.innerHTML = '<div class="center"><p>讀取中…</p></div>';
  firstLoad(reload, !!month, () => (month = undefined)).then(toTop, (err) => {
    app.innerHTML = `<div class="center"><p class="error">${esc((err as Error).message)}</p><button class="primary" data-back>返回</button></div>`;
  });
  return {
    refresh: reload,
    unsaved: () => {
      const e = editing;
      const base = e?.mode === 'edit' ? view?.forms.find((f) => f.id === e.formId) : undefined;
      return (!!e && filledIn(e.draft, base ? draftOf(base) : emptyDraft())) || !!app.querySelector<HTMLTextAreaElement>('[data-note]')?.value;
    },
  };
}
