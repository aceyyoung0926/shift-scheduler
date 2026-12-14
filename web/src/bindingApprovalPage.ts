import { DECIDED_SHOWN, type ApprovalRow, type BindingApprovalView } from '../../src/app/bindingApproval';
import { toTop, userBadge } from './ui';

export interface BindingApprovalApi {
  list(): Promise<BindingApprovalView>;
  decide(id: string, requestedAt: string, decision: 'approve' | 'reject'): Promise<BindingApprovalView>;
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

const KIND = { first: '第一支手機', change: '換手機' } as const;
const RESULT = { approved: '已核准', rejected: '已退回' } as const;

/**
 * 手機核准: the punch-clock host's pending phone requests (BindingRequests tab,
 * no photo) with 核准 / 退回, which append to BindingDecisions. Only approvers
 * listed in Rules get here; the server checks who may decide each row.
 */
export function showBindingApprovalPage(app: HTMLElement, api: BindingApprovalApi, done: () => void): { refresh: () => Promise<void> } {
  let view: BindingApprovalView | null = null;
  /** Row waiting for the second tap (id + decision). */
  let confirming: { id: string; decision: 'approve' | 'reject' } | null = null;
  let notice = '';
  let busy = false;

  const header = `<header><button class="nav" data-back aria-label="返回">✕</button>
      <div class="title"><h1>手機核准</h1><small>核准同事的打卡手機</small></div>
      ${userBadge()}</header>`;

  function actionsHtml(p: ApprovalRow): string {
    if (p.sent) return '<span class="fine">已送出，等打卡主機處理</span>';
    if (!p.canDecide) return `<span class="fine">${p.kind === 'change' ? '換手機只有主管可以核准' : '請另一位核准人處理'}</span>`;
    if (confirming?.id === p.id) {
      const word = confirming.decision === 'approve' ? '核准' : '退回';
      return `<span class="fine">確定${word}？</span>
        <button class="primary small${confirming.decision === 'reject' ? ' danger' : ''}" data-confirm ${busy ? 'disabled' : ''}>確定${word}</button>
        <button class="link" data-cancel>取消</button>`;
    }
    return `<button class="primary small" data-approve="${esc(p.id)}" ${busy ? 'disabled' : ''}>核准</button>
      <button class="primary small danger" data-reject="${esc(p.id)}" ${busy ? 'disabled' : ''}>退回</button>`;
  }

  function pendingHtml(items: ApprovalRow[]): string {
    if (!items.length) return '<section class="panel"><h2>待核准</h2><p class="fine">目前沒有待核准的手機。</p></section>';
    const rows = items
      .map(
        (p) =>
          `<tr><td>${esc(p.name)}<br><span class="fine">${KIND[p.kind]}</span></td><td>${taipeiTime(p.requestedAt)}</td><td class="detail">${esc(p.device)}</td><td class="check-code">${esc(p.checkCode)}</td><td>${actionsHtml(p)}</td></tr>`,
      )
      .join('');
    return `<section class="panel"><h2>待核准</h2>
      <p class="fine">照片不會放在這裡。請當面請對方唸出 4 位數核對碼，和下表一致再核准。</p>
      <div class="grid-wrap"><table class="grid"><tr><th>同事</th><th>申請時間</th><th class="detail">裝置</th><th>核對碼</th><th></th></tr>${rows}</table></div>
      <p class="fine">決定送出後，打卡主機約幾分鐘內套用；套用前這裡會顯示「已送出」。</p></section>`;
  }

  function decidedHtml(items: ApprovalRow[]): string {
    if (!items.length) return '';
    const rows = items
      .map(
        (p) =>
          `<tr><td>${esc(p.name)}<br><span class="fine">${KIND[p.kind]}</span></td><td>${p.status === 'approved' || p.status === 'rejected' ? RESULT[p.status] : ''}</td><td class="detail">${esc(p.device)}</td><td>${p.decidedBy ? esc(p.decidedBy) : ''}</td><td>${p.decidedAt ? taipeiTime(p.decidedAt) : ''}</td></tr>`,
      )
      .join('');
    return `<section class="panel"><h2>已處理</h2>
      <div class="grid-wrap"><table class="grid"><tr><th>同事</th><th>結果</th><th class="detail">裝置</th><th>處理人</th><th>處理時間</th></tr>${rows}</table></div>
      ${items.length >= DECIDED_SHOWN ? `<p class="fine">只列最近 ${DECIDED_SHOWN} 筆。</p>` : ''}</section>`;
  }

  function render(): void {
    if (!view) return;
    app.innerHTML = `${header}
      ${notice ? `<section class="panel result">${notice}</section>` : ''}
      ${pendingHtml(view.pending)}
      ${decidedHtml(view.decided)}`;
  }

  async function reload(top: boolean): Promise<void> {
    try {
      view = await api.list();
      confirming = null;
      render();
      if (top) toTop();
    } catch (err) {
      app.innerHTML = `<div class="center"><p class="error">${esc((err as Error).message)}</p><button class="primary" data-back>返回</button></div>`;
    }
  }

  async function submit(): Promise<void> {
    const pick = confirming;
    const p = view?.pending.find((r) => r.id === pick?.id);
    if (busy || !pick || !p) return;
    busy = true;
    notice = '';
    render();
    try {
      view = await api.decide(p.id, p.requestedAt, pick.decision);
      notice = `<p class="ok">已${pick.decision === 'approve' ? '核准' : '退回'}${esc(p.name)}的手機，等打卡主機套用。</p>`;
    } catch (err) {
      notice = `<p class="error">${esc((err as Error).message)}</p>`;
    }
    confirming = null;
    busy = false;
    render();
    toTop();
  }

  const ac = new AbortController();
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
      if (t.dataset.approve !== undefined) confirming = { id: t.dataset.approve, decision: 'approve' };
      else if (t.dataset.reject !== undefined) confirming = { id: t.dataset.reject, decision: 'reject' };
      else if (t.hasAttribute('data-cancel')) confirming = null;
      else if (t.hasAttribute('data-confirm')) {
        void submit();
        return;
      } else return;
      render();
    },
    { signal: ac.signal },
  );

  app.innerHTML = '<div class="center"><p>讀取中…</p></div>';
  void reload(true);
  return { refresh: () => reload(false) };
}
