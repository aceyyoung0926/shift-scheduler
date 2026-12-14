import { pageToolsHtml } from './rosterTools';
import { DECIDED_SHOWN, type BindingCodeIssued, type PhoneBindingRow, type PhoneBindingView } from '../../src/app/phoneBinding';
import { toTop, userBadge } from './ui';

export interface PhoneBindingApi {
  list(): Promise<PhoneBindingView>;
  issue(staffId: string): Promise<BindingCodeIssued>;
  decide(deviceId: string, requestedAt: string, decision: 'approve' | 'reject'): Promise<PhoneBindingView>;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** "M/D HH:MM" in Taipei time; the text as is when it is not a time stamp. */
function taipeiTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const parts = new Intl.DateTimeFormat('zh-TW', {
    timeZone: 'Asia/Taipei',
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('month')}/${get('day')} ${get('hour')}:${get('minute')}`;
}

const STATUS = { pending: '待核准', approved: '核准', rejected: '退回' } as const;

/**
 * 打卡手機 (punch-clock): the 店長 issues one-time binding codes and approves or
 * rejects the phones the punch-clock host reports. The 店長本人's own phone is
 * the 主管's to decide; the server checks who may act on each row.
 */
export function showPhoneBindingPage(app: HTMLElement, api: PhoneBindingApi, done: () => void): { refresh: () => Promise<void> } {
  let view: PhoneBindingView | null = null;
  let staffId = '';
  /** The code just issued: shown once, gone after the next action or leaving the page. */
  let issued: BindingCodeIssued | null = null;
  let notice = '';
  let busy = false;

  const header = (tools = '') => `<header><button class="nav" data-back aria-label="返回">✕</button>
      <div class="title"><h1>打卡手機</h1><small>發綁定碼、核准同事的打卡手機</small></div>
      ${tools}
      ${userBadge()}</header>`;

  function issueHtml(v: PhoneBindingView): string {
    if (!v.staff.length) return '';
    const options = v.staff.map((s) => `<option value="${esc(s.id)}"${s.id === staffId ? ' selected' : ''}>${esc(s.name)}</option>`).join('');
    const shown = issued
      ? `<div class="binding-code"><p>${esc(issued.name)}的綁定碼</p><p class="code">${esc(issued.code)}</p>
          <p class="fine">${taipeiTime(issued.expiresAt)} 前有效，只顯示這一次。請當面交給本人，在打卡手機上輸入。</p></div>`
      : '';
    return `<section class="panel"><h2>發綁定碼</h2>
      <div class="form-grid">
        <label>同事 <select data-staff><option value="">請選擇</option>${options}</select></label>
      </div>
      ${shown}
      <p class="fine">同一人重發時，舊的碼立即失效。系統只存雜湊，之後無法再查到碼。</p>
    </section>`;
  }

  function codesHtml(v: PhoneBindingView): string {
    if (!v.codes.length) return '';
    const rows = v.codes.map((c) => `<tr><td>${esc(c.name)}</td><td>${taipeiTime(c.issuedAt)}</td><td>${taipeiTime(c.expiresAt)}</td></tr>`).join('');
    return `<section class="panel"><h2>有效中的綁定碼</h2>
      <div class="grid-wrap"><table class="grid"><tr><th>同事</th><th>發出</th><th>到期</th></tr>${rows}</table></div></section>`;
  }

  function pendingHtml(items: PhoneBindingRow[]): string {
    if (!items.length) return '<section class="panel"><h2>待核准</h2><p class="fine">目前沒有待核准的手機。</p></section>';
    const rows = items
      .map((p, i) => {
        const actions = p.canDecide
          ? `<button class="primary small" data-approve="${i}" ${busy ? 'disabled' : ''}>核准</button>
             <button class="primary small danger" data-reject="${i}" ${busy ? 'disabled' : ''}>退回</button>`
          : '<span class="fine">由主管核准</span>';
        return `<tr><td>${esc(p.name)}</td><td>${taipeiTime(p.requestedAt)}</td><td class="detail">${esc(p.description)}</td><td>${actions}</td></tr>`;
      })
      .join('');
    return `<section class="panel"><h2>待核准</h2>
      <div class="grid-wrap"><table class="grid"><tr><th>同事</th><th>申請時間</th><th class="detail">裝置</th><th></th></tr>${rows}</table></div></section>`;
  }

  function decidedHtml(items: PhoneBindingRow[]): string {
    if (!items.length) return '';
    const rows = items
      .map(
        (p) =>
          `<tr><td>${esc(p.name)}</td><td>${STATUS[p.status]}</td><td class="detail">${esc(p.description)}</td><td>${p.decidedAt ? taipeiTime(p.decidedAt) : ''}</td></tr>`,
      )
      .join('');
    return `<section class="panel"><h2>已處理</h2>
      <div class="grid-wrap"><table class="grid"><tr><th>同事</th><th>結果</th><th class="detail">裝置</th><th>處理時間</th></tr>${rows}</table></div>
      ${items.length >= DECIDED_SHOWN ? `<p class="fine">只列最近 ${DECIDED_SHOWN} 筆。</p>` : ''}</section>`;
  }

  function render(): void {
    if (!view) return;
    app.innerHTML = `${header(view.staff.length ? pageToolsHtml('綁定碼', [{ attr: 'data-issue', label: busy ? '產生中…' : '產生綁定碼', disabled: busy || !staffId }]) : '')}
      ${notice ? `<section class="panel result">${notice}</section>` : ''}
      ${issueHtml(view)}
      ${pendingHtml(view.pending)}
      ${codesHtml(view)}
      ${decidedHtml(view.decided)}`;
  }

  async function reload(top: boolean): Promise<void> {
    try {
      view = await api.list();
      render();
      if (top) toTop();
    } catch (err) {
      app.innerHTML = `<div class="center"><p class="error">${esc((err as Error).message)}</p><button class="primary" data-back>返回</button></div>`;
    }
  }

  async function run(action: () => Promise<void>): Promise<void> {
    if (busy) return;
    busy = true;
    notice = '';
    issued = null;
    render();
    try {
      await action();
    } catch (err) {
      notice = `<p class="error">${esc((err as Error).message)}</p>`;
    }
    busy = false;
    render();
    toTop();
  }

  function issue(): void {
    const id = staffId;
    if (!id) return;
    void run(async () => {
      const out = await api.issue(id);
      view = out.view;
      issued = out;
    });
  }

  function decide(index: number, decision: 'approve' | 'reject'): void {
    const p = view?.pending[index];
    if (!p) return;
    void run(async () => {
      view = await api.decide(p.deviceId, p.requestedAt, decision);
      notice = `<p class="ok">已${decision === 'approve' ? '核准' : '退回'}${esc(p.name)}的手機。</p>`;
    });
  }

  const ac = new AbortController();
  app.addEventListener(
    'change',
    (e) => {
      const el = e.target as HTMLSelectElement;
      if (!el.hasAttribute('data-staff')) return;
      staffId = el.value;
      render();
    },
    { signal: ac.signal },
  );
  app.addEventListener(
    'click',
    (e) => {
      const t = (e.target as HTMLElement).closest<HTMLElement>('button');
      if (!t) return;
      if (t.hasAttribute('data-back')) {
        issued = null;
        ac.abort();
        done();
        return;
      }
      if (!view) return;
      if (t.hasAttribute('data-issue')) issue();
      else if (t.dataset.approve) decide(Number(t.dataset.approve), 'approve');
      else if (t.dataset.reject) decide(Number(t.dataset.reject), 'reject');
    },
    { signal: ac.signal },
  );

  app.innerHTML = '<div class="center"><p>讀取中…</p></div>';
  void reload(true);
  return { refresh: () => reload(false) };
}
