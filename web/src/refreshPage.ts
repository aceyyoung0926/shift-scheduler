// The title bar's 「重新整理」 button: reads only the data of the page on screen again and stays there (same period, tab,
// filter). The button itself is put into every title bar by `collapseHeaderTools` (toolsMenu.ts); this module holds
// what a page tells about itself, the busy state, the short result message, and the "you have unsaved changes" bar.

/** What every page hands back to main.ts. */
export interface PageHandle {
  /**
   * Reads the page's data again, keeping everything the person chose or typed. Rejects when it could not (the page
   * stays as it was). A returned text is shown instead of 「已更新」 (e.g. a copy from this device while offline);
   * null = nothing to say (the page itself asked something first).
   */
  refresh(): Promise<string | null | void>;
  /** What a refresh would throw away right now ('' = nothing): main.ts asks first. */
  refreshLoses?(): string;
  /** Something on the page is not sent / saved yet: leaving through the browser (F5, closing the tab) asks first. */
  unsaved?(): boolean;
}

let busy = false;

/** The button; `on` = reading (disabled, the icon turns). */
export function refreshButtonHtml(on = busy): string {
  const text = on ? '讀取中…' : '重新整理';
  return `<button type="button" class="refresh-btn${on ? ' busy' : ''}" data-refresh aria-label="${on ? '讀取中' : '重新整理這一頁'}" title="${on ? '讀取中…' : '重新整理這一頁（留在原頁）'}"${on ? ' disabled aria-busy="true"' : ''}><svg class="refresh-icon" aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M20 12a8 8 0 1 1-2.6-5.9"/><path d="M20.5 2.8v4.6h-4.6"/></svg><span class="refresh-label">${text}</span></button>`;
}

export function setRefreshBusy(on: boolean): void {
  busy = on;
  for (const b of document.querySelectorAll<HTMLElement>('[data-refresh]')) b.outerHTML = refreshButtonHtml(on);
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

let toastTimer = 0;

/** The result, just under the title bar: 「已更新」 leaves by itself; a failure stays longer and can be tapped away. */
export function refreshToast(text: string, kind: 'ok' | 'error' = 'ok'): void {
  clearRefreshUi();
  const el = document.createElement('div');
  el.id = 'refresh-toast';
  el.className = kind;
  el.setAttribute('role', kind === 'error' ? 'alert' : 'status');
  el.innerHTML = `<span>${esc(text)}</span>${kind === 'error' ? '<button type="button" aria-label="關閉">✕</button>' : ''}`;
  el.querySelector('button')?.addEventListener('click', clearRefreshUi);
  document.body.append(el);
  toastTimer = window.setTimeout(clearRefreshUi, kind === 'error' ? 10_000 : 1800);
}

/** Asks before a refresh that would lose `what`; `go` runs on 「放棄並重新整理」. */
export function askBeforeRefresh(what: string, go: () => void): void {
  clearRefreshUi();
  const el = document.createElement('div');
  el.id = 'refresh-ask';
  el.setAttribute('role', 'alertdialog');
  el.setAttribute('aria-label', '尚未儲存的變更');
  el.innerHTML = `<div><strong>${esc(what)}</strong><br><span>重新整理會丟掉這些變更。</span></div>
    <div class="refresh-ask-actions"><button type="button" class="primary small" data-ask-cancel>先不要</button><button type="button" class="primary small danger" data-ask-go>放棄並重新整理</button></div>`;
  el.querySelector('[data-ask-cancel]')!.addEventListener('click', clearRefreshUi);
  el.querySelector('[data-ask-go]')!.addEventListener('click', () => {
    clearRefreshUi();
    go();
  });
  document.body.append(el);
  el.querySelector<HTMLElement>('[data-ask-cancel]')!.focus();
}

/** Removes the message and the question (also when another page opens). */
export function clearRefreshUi(): void {
  clearTimeout(toastTimer);
  document.querySelector('#refresh-toast')?.remove();
  document.querySelector('#refresh-ask')?.remove();
}

/**
 * Draws a page again without losing what was typed straight into it: the reason boxes (`data-note`) and the
 * 「已看過證明」 ticks are not kept in the pages' own state.
 */
export function keepTyped(root: HTMLElement, draw: () => void): void {
  const note = root.querySelector<HTMLTextAreaElement>('[data-note]')?.value ?? '';
  const seen = [...root.querySelectorAll<HTMLInputElement>('[data-proof-seen]:checked')].map((x) => x.dataset.proofSeen);
  draw();
  const box = root.querySelector<HTMLTextAreaElement>('[data-note]');
  if (box && note) box.value = note;
  for (const x of root.querySelectorAll<HTMLInputElement>('[data-proof-seen]')) if (seen.includes(x.dataset.proofSeen)) x.checked = true;
}
