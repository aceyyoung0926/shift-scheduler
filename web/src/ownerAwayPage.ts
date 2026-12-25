import { pageToolsHtml, type ToolButton } from './rosterTools';
import { weekdayIndex } from '../../src/domain/dates';
import type { OwnerAway } from '../../src/domain/types';
import { PAST_SHOWN, type OwnerAwayInput, type OwnerAwayView } from '../../src/app/ownerAway';
import { type PageHandle } from './refreshPage';
import { toTop, userBadge } from './ui';

export interface OwnerAwayApi {
  list(): Promise<OwnerAwayView>;
  save(p: OwnerAwayInput): Promise<OwnerAwayView>;
  remove(id: string): Promise<OwnerAwayView>;
}

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const mdw = (iso: string) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}（${WEEKDAYS[weekdayIndex(iso)]}）`;
const span = (a: OwnerAway) => (a.from && a.to ? `${a.from}–${a.to}` : '整天');

interface Form {
  id: string;
  date: string;
  whole: boolean;
  from: string;
  to: string;
  note: string;
}

const blank = (today: string): Form => ({ id: '', date: today, whole: true, from: '', to: '', note: '' });

/** 主管不在 title bar: 新增 while the list shows, 儲存 / 取消 while the form is open. */
export function ownerAwayTools(formOpen: boolean, busy: boolean): ToolButton[] {
  return formOpen
    ? [{ attr: 'data-save', label: busy ? '儲存中…' : '儲存', disabled: busy, primary: true }, { attr: 'data-cancel', label: '取消' }]
    : [{ attr: 'data-add', label: '新增', title: '新增主管不在', primary: true }];
}

/**
 * 主管不在: the 主管 logs the days or hours they are out of the pharmacy.
 * No approval; add, change and delete freely.
 */
export function showOwnerAwayPage(app: HTMLElement, api: OwnerAwayApi, done: () => void): PageHandle {
  let view: OwnerAwayView | null = null;
  let form: Form | null = null;
  let confirmDelete: string | null = null;
  let notice = '';
  let busy = false;

  const header = (tools: string) => `<header><button class="nav" data-back aria-label="返回">✕</button>
      <div class="title"><h1>主管不在</h1><small>登錄不在藥局的日期或時段</small></div>
      ${tools}
      ${userBadge()}</header>`;

  function rowsHtml(items: OwnerAway[]): string {
    return items
      .map((a) => {
        const actions =
          confirmDelete === a.id
            ? `<button class="primary small danger" data-delete-ok="${a.id}" ${busy ? 'disabled' : ''}>確定刪除</button>
               <button class="link" data-delete-cancel>取消</button>`
            : `<button class="link" data-edit="${a.id}">修改</button> · <button class="link" data-delete="${a.id}">刪除</button>`;
        return `<tr><td>${mdw(a.date)}</td><td>${span(a)}</td><td class="detail">${esc(a.note)}</td><td class="away-actions">${actions}</td></tr>`;
      })
      .join('');
  }

  function tableHtml(items: OwnerAway[]): string {
    return `<div class="grid-wrap"><table class="grid away-list"><tr><th>日期</th><th>時間</th><th class="detail">備註</th><th></th></tr>${rowsHtml(items)}</table></div>`;
  }

  function formHtml(f: Form): string {
    return `<section class="panel"><h2>${f.id ? '修改' : '新增'}主管不在</h2>
      <div class="form-grid">
        <label>日期 <input data-f="date" type="date" value="${esc(f.date)}"></label>
        <label>時間 <select data-f="whole"><option value="yes"${f.whole ? ' selected' : ''}>整天</option><option value="no"${f.whole ? '' : ' selected'}>填起訖時間</option></select></label>
        ${f.whole ? '' : `<label>開始 <input data-f="from" type="time" value="${esc(f.from)}"></label>
        <label>結束 <input data-f="to" type="time" value="${esc(f.to)}"></label>`}
        <label>備註（可空白） <input data-f="note" maxlength="200" placeholder="例 拜訪廠商" value="${esc(f.note)}"></label>
      </div>
    </section>`;
  }

  function render(): void {
    if (!view) return;
    const v = view;
    app.innerHTML = `${header(pageToolsHtml('主管不在', ownerAwayTools(!!form, busy)))}
      ${notice ? `<section class="panel result">${notice}</section>` : ''}
      ${form ? formHtml(form) : `<section class="panel">
        <p class="fine">不需簽核，不進統計與薪資。儲存後，店長和所有同事在首頁的班表上看得到日期和時間；備註只有主管看得到。</p></section>`}
      <section class="panel"><h2>今天起</h2>
        ${v.upcoming.length ? tableHtml(v.upcoming) : '<p class="fine">目前沒有登錄。</p>'}
      </section>
      ${v.past.length ? `<section class="panel"><h2>已過去</h2>${tableHtml(v.past)}${v.past.length >= PAST_SHOWN ? `<p class="fine">只列最近 ${PAST_SHOWN} 筆。</p>` : ''}</section>` : ''}`;
  }

  async function show(): Promise<void> {
    view = await api.list();
    render();
  }

  async function reload(top: boolean): Promise<void> {
    try {
      await show();
      if (top) toTop();
    } catch (err) {
      app.innerHTML = `<div class="center"><p class="error">${esc((err as Error).message)}</p><button class="primary" data-back>返回</button></div>`;
    }
  }

  async function run(action: () => Promise<OwnerAwayView>, ok: string): Promise<void> {
    if (busy) return;
    busy = true;
    notice = '';
    render();
    try {
      view = await action();
      notice = `<p class="ok">${esc(ok)}</p>`;
      form = null;
      confirmDelete = null;
    } catch (err) {
      notice = `<p class="error">${esc((err as Error).message)}</p>`;
    }
    busy = false;
    render();
    toTop();
  }

  function save(): void {
    if (!form) return;
    const f = form;
    const input: OwnerAwayInput = { id: f.id, date: f.date, from: f.whole ? '' : f.from, to: f.whole ? '' : f.to, note: f.note };
    void run(() => api.save(input), `已${f.id ? '修改' : '新增'} ${f.date ? mdw(f.date) : ''}。`);
  }

  function edit(id: string): void {
    const a = [...(view?.upcoming ?? []), ...(view?.past ?? [])].find((x) => x.id === id);
    if (!a) return;
    form = { id: a.id, date: a.date, whole: !a.from, from: a.from ?? '', to: a.to ?? '', note: a.note };
    confirmDelete = null;
    notice = '';
    render();
    toTop();
  }

  const ac = new AbortController();
  const onField = (e: Event) => {
    const el = e.target as HTMLInputElement | HTMLSelectElement;
    const key = el.dataset.f;
    if (!form || !key) return;
    if (key === 'whole') {
      form.whole = el.value === 'yes';
      render();
    } else if (key === 'date' || key === 'from' || key === 'to' || key === 'note') {
      form[key] = el.value;
    }
  };
  app.addEventListener('input', onField, { signal: ac.signal });
  app.addEventListener('change', onField, { signal: ac.signal });
  app.addEventListener(
    'click',
    (e) => {
      const t = (e.target as HTMLElement).closest<HTMLElement>('button');
      if (!t) return;
      if (t.hasAttribute('data-back')) {
        ac.abort();
        done();
        return;
      }
      if (!view) return;
      if (t.hasAttribute('data-add')) {
        form = blank(view.today);
        confirmDelete = null;
        notice = '';
        render();
      } else if (t.hasAttribute('data-cancel')) {
        form = null;
        render();
      } else if (t.hasAttribute('data-save')) {
        save();
      } else if (t.dataset.edit) {
        edit(t.dataset.edit);
      } else if (t.dataset.delete) {
        confirmDelete = t.dataset.delete;
        render();
      } else if (t.hasAttribute('data-delete-cancel')) {
        confirmDelete = null;
        render();
      } else if (t.dataset.deleteOk) {
        const id = t.dataset.deleteOk;
        void run(() => api.remove(id), '已刪除。');
      }
    },
    { signal: ac.signal },
  );

  app.innerHTML = '<div class="center"><p>讀取中…</p></div>';
  void reload(true);
  return { refresh: show, unsaved: () => !!form };
}
