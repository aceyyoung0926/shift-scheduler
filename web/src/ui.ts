// Small UI bits shared by every page.

let userName = '';

/** Set once the viewer is known (after sign-in). */
export function setUserName(name: string): void {
  userName = name;
}

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/**
 * The 變身 / 還原 button label: only when the REAL signed-in account is the 主管 (never for anyone else,
 * nor for the acted-as person's own login); 還原 while acting. null = no button.
 */
export function morphLabel(realIsOwner: boolean, acting: boolean): '變身' | '還原' | null {
  if (!realIsOwner) return null;
  return acting ? '還原' : '變身';
}

let morphProvider: () => '變身' | '還原' | null = () => null;

/** Registered once by main.ts; asked every time a header is drawn. */
export function setMorphProvider(fn: () => '變身' | '還原' | null): void {
  morphProvider = fn;
}

/**
 * Inner HTML of the fixed bar shown on every screen while the 主管 acts as someone: who, plus a 還原 button
 * (`data-morph`, handled by the document-level click listener). Independent of any title bar / ☰ menu.
 */
export function actingBarHtml(name: string): string {
  return `<span>目前以 <b>${esc(name)}</b> 身分檢視（模擬中不會寄出通知）</span><button type="button" class="acting-restore" data-morph>還原</button>`;
}

/** The signed-in person's name at the right end of the green header, with 變身 / 還原 left of it (主管 only). */
export function userBadge(): string {
  if (!userName) return '<span class="nav-space"></span>';
  const m = morphProvider();
  const btn = m ? `<button type="button" class="morph${m === '還原' ? ' on' : ''}" data-morph title="${m === '變身' ? '以別人的身分操作' : '回到我自己的身分'}">${m}</button>` : '';
  return `${btn}<span class="who">${esc(userName)}</span>`;
}

/**
 * Starts a new screen at the top. Call it after the new content is on the
 * page. iOS ignores a scroll request made while the page is still gliding
 * (momentum after a swipe) or before the new layout exists, so it is repeated
 * on the next frame.
 */
export function toTop(): void {
  const go = () => {
    window.scrollTo(0, 0);
    document.documentElement.scrollTop = 0;
    document.body.scrollTop = 0;
  };
  go();
  requestAnimationFrame(go);
}

/** "M/D HH:MM" (or with seconds) in Taipei time. */
export function taipeiTime(ms: number | string, seconds = false): string {
  const d = new Date(ms);
  const parts = new Intl.DateTimeFormat('zh-TW', {
    timeZone: 'Asia/Taipei',
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: seconds ? '2-digit' : undefined,
    hour12: false,
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('month')}/${get('day')} ${get('hour')}:${get('minute')}${seconds ? ':' + get('second') : ''}`;
}
