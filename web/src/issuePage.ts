import { DONE_SHOWN, MAX_ISSUE_TEXT, MINE_SHOWN, type AdminIssue, type AdminIssuesView, type IssueView, type MyIssue, type MyIssuesView } from '../../src/app/issues';
import type { StoredPhoto } from '../../src/app/ports';
import { MAX_BASE64, type ProofInfo } from '../../src/app/proofs';
import type { IssueCategory, IssueStatus } from '../../src/domain/types';
import { MAX_PROOFS, bindProofs, uploadAll, type PendingPhoto, type ProofApi, type ShrinkRule } from './proofPhotos';
import { type PageHandle } from './refreshPage';
import { toTop, userBadge } from './ui';

// 問題回報 (docs/issue-reports.md): the reporter's page (form + own reports) and the 店長 / 主管's page (all reports,
// status and answer). Photos go through the same picker / viewer as 證明照片.

export interface IssueApi {
  mine(): Promise<MyIssuesView>;
  submit(p: { requestId: string; category: IssueCategory; text: string; page: string; device: string }): Promise<{ id: string }>;
  seen(upTo: string): Promise<unknown>;
  all(): Promise<AdminIssuesView>;
  handle(p: { issueId: string; status: IssueStatus; reply: string; seenUpdate: string }): Promise<AdminIssuesView>;
  addPhoto(issueId: string, photo: PendingPhoto): Promise<ProofInfo>;
  photo(photoId: string): Promise<StoredPhoto>;
  removePhoto(photoId: string): Promise<unknown>;
}

export const CATEGORY_LABEL: Record<IssueCategory, string> = { roster: '排班', punch: '打卡', leave: '請假／休假', login: '登入', other: '其他' };
export const STATUS_LABEL: Record<IssueStatus, string> = { open: '未處理', doing: '處理中', done: '已解決' };
const CATEGORIES = Object.keys(CATEGORY_LABEL) as IssueCategory[];
const STATUSES = Object.keys(STATUS_LABEL) as IssueStatus[];

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** "M/D HH:MM" in Taipei time. */
const when = (iso: string) =>
  new Intl.DateTimeFormat('zh-TW', { timeZone: 'Asia/Taipei', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));

const header = (title: string, small: string) => `<header><button class="nav" data-back aria-label="返回">✕</button>
    <div class="title"><h1>${title}</h1><small>${small}</small></div>
    ${userBadge()}</header>`;

const SHORT_SIDE = 1440;
const MAX_PIXELS = 8_000_000;

/**
 * Screenshots are read for their small text: the short side is what counts (1600 px on the long side leaves a
 * scrolled phone screenshot 240 px wide). The pixel limit keeps very long ones within what phones can draw.
 */
export const ISSUE_RULE: ShrinkRule = {
  scale: (w, h) => Math.min(1, SHORT_SIDE / Math.min(w, h), Math.sqrt(MAX_PIXELS / (w * h))),
  maxBase64: MAX_BASE64,
};

/** Photos of one report: open, and (`canRemove`) delete; adding while the server allows it. */
function photosHtml(r: IssueView, canRemove: boolean, busy: boolean): string {
  const off = busy ? ' disabled' : '';
  const items = r.photos.map((p, i) =>
    p.expired
      ? `<span class="fine">照片 ${i + 1}（已過保存年限刪除）</span>`
      : `<span class="proof-item"><button class="chip" data-view-proof="${esc(p.id)}">📷 照片 ${i + 1}</button>${canRemove ? `<button class="link" data-proof-remove="${esc(p.id)}" aria-label="刪除照片 ${i + 1}"${off}>刪除</button>` : ''}</span>`,
  );
  if (r.canAddPhoto && canRemove) items.push(`<label class="chip proof-pick">＋ 補傳截圖或照片<input type="file" accept="image/*" hidden data-proof-add="attendance:${esc(r.id)}"${off}></label>`);
  return items.length ? `<div class="proof-row">${items.join('')}</div>` : '';
}

const headHtml = (r: IssueView, extra = '') =>
  `<div class="iss-head"><span class="tag iss-${r.status}">${STATUS_LABEL[r.status]}</span>${extra}<strong>${CATEGORY_LABEL[r.category]}</strong><span class="fine">${when(r.submittedAt)}</span></div>`;

const replyHtml = (r: IssueView) =>
  r.reply ? `<div class="iss-reply"><span class="fine">店長／主管回覆${r.updatedAt ? `（${when(r.updatedAt)}）` : ''}</span><p class="iss-text">${esc(r.reply)}</p></div>` : '';

export function myIssueHtml(r: MyIssue, canChange: boolean, busy = false): string {
  return `<article class="iss-item">${headHtml(r, r.unread ? `<span class="tag iss-new">${r.reply ? '新回覆' : '新進度'}</span>` : '')}
    <p class="iss-text">${esc(r.text)}</p>${photosHtml(r, canChange, busy)}${replyHtml(r)}</article>`;
}

/** What the 店長 / 主管 is changing on one report. */
export interface IssueEdit {
  id: string;
  status: IssueStatus;
  reply: string;
}

export function adminIssueHtml(r: AdminIssue, edit: IssueEdit | null, busy = false): string {
  const off = busy ? ' disabled' : '';
  const about = [r.page && `頁面：${r.page}`, r.device && `裝置：${r.device}`].filter(Boolean).map((s) => esc(s as string)).join('<br>');
  const body = edit
    ? `<div class="iss-edit"><div class="chips" role="group" aria-label="狀態">${STATUSES.map((s) => `<button type="button" class="chip${edit.status === s ? ' on' : ''}" data-status="${s}" aria-pressed="${edit.status === s}"${off}>${STATUS_LABEL[s]}</button>`).join('')}</div>
        <label class="fine" for="iss-reply">回覆（${esc(r.name)}看得到，可空白）</label>
        <textarea id="iss-reply" data-reply rows="3" maxlength="${MAX_ISSUE_TEXT}"${off}>${esc(edit.reply)}</textarea>
        <div class="actions"><button type="button" class="primary small" data-save${off}>${busy ? '儲存中…' : '儲存'}</button><button type="button" class="link" data-cancel${off}>取消</button></div></div>`
    : `${replyHtml(r)}<div class="actions"><button type="button" class="primary small" data-edit="${esc(r.id)}"${off}>${r.status === 'open' ? '處理／回覆' : '改狀態／回覆'}</button></div>`;
  return `<article class="iss-item" data-issue="${esc(r.id)}">${headHtml(r, `<strong>${esc(r.name)}</strong>`)}
    <p class="iss-text">${esc(r.text)}</p>${about ? `<p class="fine iss-about">${about}</p>` : ''}${photosHtml(r, true, busy)}${body}</article>`;
}

/** The photo picker / viewer of 證明照片, talking to the 問題回報 actions. */
const photoApi = (api: IssueApi): ProofApi => ({
  add: (_type, issueId, photo) => api.addPhoto(issueId, photo),
  remove: (id) => api.removePhoto(id),
  photo: (id) => api.photo(id),
});

const newId = () =>
  typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');

/** The server is older than this page (the new version is only half out). */
const messageOf = (err: unknown) =>
  (err as { code?: string }).code === 'UNKNOWN_ACTION' ? '問題回報的後台還沒更新好，請晚點再試。急事請直接找店長。' : (err as Error).message;

const failedHtml = (err: unknown) => `<div class="center"><p class="error">${esc(messageOf(err))}</p><button class="primary" data-back>返回</button></div>`;

interface Draft {
  requestId: string;
  category: IssueCategory | '';
  text: string;
  photos: PendingPhoto[];
}

const blank = (): Draft => ({ requestId: newId(), category: '', text: '', photos: [] });

/**
 * 問題回報: the form and the viewer's own reports. `from` = the page they were on, `device` = readDevice().
 * `news` runs after the server noted that the answers were seen (the reminders change).
 */
export function showIssuePage(app: HTMLElement, api: IssueApi, done: () => void, about: { from: string; device: Promise<string> }, news: () => void): PageHandle {
  let view: MyIssuesView | null = null;
  let draft = blank();
  let device = '';
  let notice = '';
  let busy = false;
  const ac = new AbortController();

  function formHtml(): string {
    const off = busy ? ' disabled' : '';
    const thumbs = draft.photos
      .map((p, i) => `<span class="proof-thumb"><img src="data:${p.mimeType};base64,${p.data}" alt="照片 ${i + 1}"><button type="button" class="proof-drop" data-photo-drop="${i}" aria-label="移除照片 ${i + 1}"${off}>✕</button></span>`)
      .join('');
    return `<section class="panel iss-form"><h2>發生什麼問題？</h2>
      <p class="fine" id="iss-cat">問題類別（必選）</p>
      <div class="chips" role="group" aria-labelledby="iss-cat">${CATEGORIES.map((c) => `<button type="button" class="chip${draft.category === c ? ' on' : ''}" data-category="${c}" aria-pressed="${draft.category === c}"${off}>${CATEGORY_LABEL[c]}</button>`).join('')}</div>
      <label class="fine" for="iss-text">發生什麼事（必填）</label>
      <textarea id="iss-text" data-text rows="5" maxlength="${MAX_ISSUE_TEXT}" placeholder="例：按了送出沒有反應，畫面一直轉圈"${off}>${esc(draft.text)}</textarea>
      <p class="fine">截圖或照片（可不附，最多 ${MAX_PROOFS} 張）<br>附上出問題那個畫面的截圖，比較快找到原因。</p>
      <p class="iss-warn">截圖或照片裡請不要有病人姓名、處方箋、健保卡等資料。有的話，請先裁掉再附上。</p>
      <div class="proof-row">${thumbs}${draft.photos.length < MAX_PROOFS && !busy ? '<label class="chip proof-pick">＋ 選截圖或拍照<input type="file" accept="image/*" multiple hidden data-photo-pick></label>' : ''}</div>
      <p class="fine iss-about">會一起送出：你的姓名、現在時間<br>頁面：${esc(about.from || '首頁')}<br>裝置：${esc(device || '讀取中…')}</p>
      <button type="button" class="primary iss-send" data-send${off}>${busy ? '送出中…' : '送出'}</button>
      <p class="fine">只有你、店長、主管看得到。店長或主管看到後會在這一頁回覆。</p></section>`;
  }

  function render(): void {
    if (!view) return;
    const form = view.canSend ? formHtml() : '<section class="panel"><p class="fine">變身中不能送出問題回報，請先還原。</p></section>';
    const list = `<section class="panel"><h2>我的回報</h2>
        ${view.items.length ? view.items.map((r) => myIssueHtml(r, view!.canSend, busy)).join('') : '<p class="fine">還沒有回報過問題。</p>'}
        ${view.items.length >= MINE_SHOWN ? `<p class="fine">只列最近 ${MINE_SHOWN} 筆。</p>` : ''}</section>`;
    app.innerHTML = `${header('問題回報', '回報問題、看處理進度')}
      ${notice ? `<section class="panel result">${notice}</section>` : ''}
      <section class="iss-urgent" role="note"><strong>急事請直接找店長</strong><br>例如現在打不了卡。這裡不會馬上通知店長。</section>
      ${view.items.some((r) => r.unread) ? list + form : form + list}`; // a new answer is what they came for
  }

  async function show(): Promise<void> {
    view = await api.mine();
    if (ac.signal.aborted) return;
    render();
    const upTo = view.items.reduce((max, r) => (r.unread && r.updatedAt! > max ? r.updatedAt! : max), '');
    // Best effort: it is shown as new once more otherwise.
    if (upTo && view.canSend) api.seen(upTo).then(news, () => undefined);
  }

  const say = (html: string) => {
    notice = html;
    render();
  };
  const fail = (text: string) => {
    say(`<p class="error">${esc(text)}</p>`);
    toTop();
  };

  async function send(): Promise<void> {
    if (busy || !view) return;
    if (!draft.category) return fail('請選問題類別');
    if (!draft.text.trim()) return fail('請寫發生什麼事');
    busy = true;
    notice = '';
    render();
    const sent = draft;
    try {
      const { id } = await api.submit({ requestId: sent.requestId, category: sent.category as IssueCategory, text: sent.text, page: about.from || '首頁', device });
      const warning = await uploadAll(photoApi(api), 'attendance', id, sent.photos);
      draft = blank();
      notice = `<p class="ok">已送出回報</p><p>${warning ? `<span class="error">${esc(warning)}</span>` : '處理進度和回覆會顯示在這一頁的「我的回報」。'}</p>`;
    } catch (err) {
      busy = false;
      return fail(messageOf(err)); // the draft and its requestId stay: sending again cannot make a second one
    }
    busy = false;
    render();
    toTop();
    await show().catch(() => undefined); // it is saved; the list follows with the next refresh
  }

  app.addEventListener('input', (e) => {
    const t = e.target as HTMLElement;
    if (!t.hasAttribute('data-text')) return;
    draft.text = (t as HTMLTextAreaElement).value;
    // What was missing is being filled in. Taken out in place: drawing the page again would break typing with an IME.
    notice = '';
    app.querySelector('.panel.result')?.remove();
  }, { signal: ac.signal });
  app.addEventListener('click', (e) => {
    const t = (e.target as HTMLElement).closest<HTMLElement>('button');
    if (!t) return;
    if (t.hasAttribute('data-back')) {
      ac.abort();
      done();
    } else if (t.dataset.category) {
      draft.category = t.dataset.category as IssueCategory;
      notice = '';
      render();
      app.querySelector<HTMLElement>(`[data-category="${draft.category}"]`)?.focus({ preventScroll: true });
    } else if (t.hasAttribute('data-send')) void send();
  }, { signal: ac.signal });
  bindProofs(app, photoApi(api), ac.signal, { pending: () => (busy ? null : draft.photos), changed: render, reload: show, say, shrink: ISSUE_RULE, scrollTall: true });

  void about.device.then((d) => {
    device = d;
    if (!ac.signal.aborted && !busy) render();
  });
  app.innerHTML = '<div class="center"><p>讀取中…</p></div>';
  show().then(toTop, (err) => (app.innerHTML = failedHtml(err)));
  return { refresh: show, unsaved: () => busy || !!draft.text.trim() || draft.photos.length > 0 };
}

/** 問題回報處理 (店長 / 主管): every report, the unhandled ones first. */
export function showAdminIssuePage(app: HTMLElement, api: IssueApi, done: () => void, news: () => void): PageHandle {
  let view: AdminIssuesView | null = null;
  let edit: IssueEdit | null = null;
  let notice = '';
  let busy = false;
  const ac = new AbortController();

  const changed = (): boolean => {
    const r = edit && view?.items.find((x) => x.id === edit!.id);
    return !!r && (r.status !== edit!.status || r.reply !== edit!.reply.trim());
  };

  function groupHtml(status: IssueStatus): string {
    const items = (view?.items ?? []).filter((r) => r.status === status);
    if (!items.length && status !== 'open') return '';
    return `<section class="panel"><h2>${STATUS_LABEL[status]}（${items.length}）</h2>
      ${items.length ? items.map((r) => adminIssueHtml(r, edit?.id === r.id ? edit : null, busy)).join('') : '<p class="fine">目前沒有未處理的回報。</p>'}
      ${status === 'done' && items.length >= DONE_SHOWN ? `<p class="fine">只列最近 ${DONE_SHOWN} 筆。</p>` : ''}</section>`;
  }

  function render(): void {
    if (!view) return;
    app.innerHTML = `${header('問題回報處理', '同事回報的問題')}
      ${notice ? `<section class="panel result">${notice}</section>` : ''}
      ${STATUSES.map(groupHtml).join('')}
      <p class="fine iss-foot">回覆只顯示在同事的「問題回報」頁和首頁提醒，不會寄信。截圖或照片裡若有病人資料，請按「刪除」。</p>`;
  }

  async function show(): Promise<void> {
    view = await api.all();
    if (edit && !view.items.some((r) => r.id === edit!.id)) edit = null;
    if (!ac.signal.aborted) render();
  }

  async function save(): Promise<void> {
    const r = view?.items.find((x) => x.id === edit?.id);
    if (busy || !edit || !r) return;
    const e = edit;
    busy = true;
    notice = '';
    render();
    try {
      view = await api.handle({ issueId: e.id, status: e.status, reply: e.reply, seenUpdate: r.updatedAt ?? '' });
      edit = null;
      notice = `<p class="ok">已更新${esc(r.name)}的回報</p>`;
      news();
    } catch (err) {
      notice = `<p class="error">${esc(messageOf(err))}</p>`;
    }
    busy = false;
    if (ac.signal.aborted) return;
    render();
    toTop();
  }

  app.addEventListener('input', (e) => {
    const t = e.target as HTMLElement;
    if (edit && t.hasAttribute('data-reply')) edit.reply = (t as HTMLTextAreaElement).value;
  }, { signal: ac.signal });
  app.addEventListener('click', (e) => {
    const t = (e.target as HTMLElement).closest<HTMLElement>('button');
    if (!t) return;
    if (t.hasAttribute('data-back')) {
      ac.abort();
      done();
      return;
    }
    if (busy || !view) return;
    if (t.dataset.edit) {
      const r = view.items.find((x) => x.id === t.dataset.edit);
      if (!r) return;
      if (changed()) {
        notice = '<p class="error">上一筆還沒儲存，請先儲存或取消</p>';
        render();
        toTop();
        return;
      }
      edit = { id: r.id, status: r.status, reply: r.reply };
      notice = '';
      render();
    } else if (t.dataset.status && edit) {
      edit.status = t.dataset.status as IssueStatus;
      render();
      app.querySelector<HTMLElement>(`[data-status="${edit.status}"]`)?.focus({ preventScroll: true });
    } else if (t.hasAttribute('data-cancel')) {
      edit = null;
      render();
    } else if (t.hasAttribute('data-save')) void save();
  }, { signal: ac.signal });
  bindProofs(app, photoApi(api), ac.signal, {
    pending: () => null,
    scrollTall: true,
    changed: render,
    reload: show,
    say: (html) => {
      notice = html;
      render();
    },
  });

  app.innerHTML = '<div class="center"><p>讀取中…</p></div>';
  show().then(toTop, (err) => (app.innerHTML = failedHtml(err)));
  return { refresh: show, unsaved: changed };
}
