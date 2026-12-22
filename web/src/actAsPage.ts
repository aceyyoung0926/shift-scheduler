import type { ActAsTarget } from '../../src/app/impersonation';
import { type PageHandle } from './refreshPage';
import { userBadge } from './ui';

export interface ActAsApi {
  targets(): Promise<ActAsTarget[]>;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * 模擬使用者: the 主管 picks who to act as (listed by Staff id). `onPick`
 * starts acting and leaves this page; the real work is checked on the server.
 */
export function showActAsPage(
  app: HTMLElement,
  api: ActAsApi,
  done: () => void,
  onPick: (target: ActAsTarget) => Promise<void>,
): PageHandle {
  let targets: ActAsTarget[] | null = null;
  let notice = '';
  let busy = false;

  const header = `<header><button class="nav" data-back aria-label="返回">✕</button>
      <div class="title"><h1>模擬使用者</h1><small>以別人的身分操作，看到、做到的和他們一樣</small></div>
      ${userBadge()}</header>`;

  function draw(): void {
    const rows = (targets ?? [])
      .map(
        (t) =>
          `<button class="act-as-row" data-pick="${esc(t.id)}" ${busy ? 'disabled' : ''}><span class="act-as-id">${t.id === 'manager' ? '店長' : esc(t.id)}</span><span>${esc(t.name)}</span><small>${esc(t.label)}</small></button>`,
      )
      .join('');
    app.innerHTML = `${header}<main><section class="panel">
      <p class="fine">選一個人後，畫面和權限就是他本人的；所有寫入都會記在稽核紀錄（同時記下你和他）。手機綁定／核准不能代做。</p>
      ${notice ? `<p class="error">${esc(notice)}</p>` : ''}
      ${targets ? `<div class="act-as-list">${rows || '<p>沒有可模擬的人</p>'}</div>` : '<p>載入中…</p>'}
    </section></main>`;
  }

  async function show(): Promise<void> {
    targets = await api.targets();
    notice = '';
    draw();
  }

  async function load(): Promise<void> {
    try {
      await show();
    } catch (err) {
      notice = (err as Error).message;
      draw();
    }
  }

  const ac = new AbortController();
  app.addEventListener(
    'click',
    (e) => {
      const t = (e.target as HTMLElement).closest<HTMLElement>('[data-back],[data-pick]');
      if (!t) return;
      if (t.hasAttribute('data-back')) {
        ac.abort();
        return done();
      }
      const target = targets?.find((x) => x.id === t.dataset.pick);
      if (!target || busy) return;
      busy = true;
      draw();
      onPick(target).then(
        () => ac.abort(),
        (err: Error) => {
          notice = err.message;
          busy = false;
          draw();
        },
      );
    },
    { signal: ac.signal },
  );

  void load();
  return { refresh: show };
}
