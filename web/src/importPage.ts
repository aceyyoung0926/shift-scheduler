import type { ImportPayload, ImportResult } from '../../src/app/importPeriod';
import { parseRosterSheet } from '../../src/import/rosterWorkbook';
import { readFirstSheet } from '../../src/import/xlsx';
import { pageToolsHtml } from './rosterTools';
import { type PageHandle } from './refreshPage';
import { userBadge } from './ui';

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

export type ImportCall = (payload: ImportPayload, dryRun: boolean) => Promise<ImportResult>;

/**
 * Manager-only page: pick the hand-made roster workbook, preview what would be
 * written (server-side dry run), then confirm. The file is read in the browser
 * and never uploaded anywhere but as the parsed roster.
 */
export function showImportPage(app: HTMLElement, callImport: ImportCall, onDone: () => void): PageHandle {
  let pending: ImportPayload | null = null;
  let pendingNotes: string[] = [];

  /** 確認匯入 lives in the title bar; it is only drawn once a file has been previewed. */
  const header = () => `<header><button class="nav" data-back aria-label="返回">✕</button>
      <div class="title"><h1>匯入班表</h1><small>店長手排的 Excel（.xlsx / .xlsm）</small></div>${pageToolsHtml('匯入', pending ? [{ attr: 'data-confirm', label: '確認匯入', primary: true }] : [])}${userBadge()}</header>`;
  const drawHeader = () => {
    const h = app.querySelector('header');
    if (h) h.outerHTML = header();
  };

  app.innerHTML = `
    ${header()}
    <section class="panel">
      <p>選擇 Excel 檔後會先預覽，<strong>按「確認匯入」才會寫入</strong>。同一期再匯入一次會整期覆蓋。</p>
      <input type="file" accept=".xlsx,.xlsm" data-file />
      <div data-result></div>
    </section>`;

  const result = app.querySelector<HTMLDivElement>('[data-result]')!;
  const show = (html: string) => (result.innerHTML = html);

  app.querySelector<HTMLInputElement>('[data-file]')!.addEventListener('change', async (e) => {
    const file = (e.target as HTMLInputElement).files?.[0];
    pending = null;
    drawHeader();
    if (!file) return show('');
    show('<p>讀取中…</p>');
    try {
      const { payload, notes } = parseRosterSheet(await readFirstSheet(await file.arrayBuffer()));
      const preview = await callImport(payload, true);
      pending = payload;
      pendingNotes = notes;
      showPreview(preview, notes);
      drawHeader();
    } catch (err) {
      drawHeader();
      show(`<p class="error">${esc((err as Error).message).replace(/\n/g, '<br>')}</p>`);
    }
  });

  const showPreview = (preview: ImportResult, notes: string[]) =>
      show(`
        <h2>預覽</h2>
        <ul>
          <li>期間：${preview.startDate} ～ ${preview.endDate}</li>
          <li>排班：${preview.rosterCount} 格</li>
          <li>休假：${preview.leaveCount} 天</li>
          <li>不排此班：${preview.unavailableCount} 格</li>
        </ul>
        ${list('請確認', preview.warnings)}
        ${list('讀檔備註', notes)}`);

  app.addEventListener('click', async function onClick(e) {
    const t = e.target as HTMLElement;
    if (t.hasAttribute('data-back')) {
      app.removeEventListener('click', onClick);
      onDone();
    } else if (t.hasAttribute('data-confirm') && pending) {
      t.setAttribute('disabled', '');
      try {
        const done = await callImport(pending, false);
        show(`<p class="ok">已匯入 ${done.startDate} ～ ${done.endDate}：排班 ${done.rosterCount} 格、休假 ${done.leaveCount} 天、不排此班 ${done.unavailableCount} 格。</p>
          <button class="primary" data-back>查看班表</button>`);
        pending = null;
        drawHeader();
      } catch (err) {
        t.removeAttribute('disabled');
        show(`<p class="error">${esc((err as Error).message)}</p>`);
      }
    }
  });

  return {
    // The chosen file stays; its preview (a dry run) is checked against the server's data again.
    refresh: async () => {
      const payload = pending;
      if (!payload) return '這一頁沒有要重新讀取的資料；選了檔案後可以重新檢查預覽。';
      const preview = await callImport(payload, true);
      if (pending === payload) showPreview(preview, pendingNotes);
      return;
    },
    unsaved: () => !!pending,
  };
}

function list(title: string, items: string[]): string {
  if (!items.length) return '';
  return `<h3>${title}（${items.length}）</h3><ul class="small">${items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>`;
}
