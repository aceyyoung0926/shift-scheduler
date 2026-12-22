import { pageToolsHtml } from './rosterTools';
import { weekdayIndex } from '../../src/domain/dates';
import type { LedgerKind, LedgerLine, TimeBankAccount, TimeBankAdminView, TimeBankView } from '../../src/app/timeBank';
import { type PageHandle } from './refreshPage';
import { NO_MEMORY, type PageMemory } from './routeMemory';
import { toTop, userBadge } from './ui';

export interface TimeBankApi {
  mine(): Promise<TimeBankView>;
  all(): Promise<TimeBankAdminView>;
  adjust(p: { staffId: string; minutes: string; reason: string; date: string }): Promise<TimeBankAdminView>;
}

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];
const KIND_LABEL: Record<LedgerKind, string> = { deposit: '存入', deduct: '扣除', adjust: '調整', missing: '缺打卡' };
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const mdw = (iso: string) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}（${WEEKDAYS[weekdayIndex(iso)]}）`;
const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '0');
const balanceText = (n: number) => (n < 0 ? `欠 ${-n} 分鐘` : `剩 ${n} 分鐘`);

function today(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' }).format(new Date());
}

function linesHtml(lines: LedgerLine[]): string {
  if (!lines.length) return '<p class="fine">還沒有任何紀錄。</p>';
  const rows = lines
    .map(
      (l) => `<tr class="tb-${l.kind}"><td>${mdw(l.date)}</td><td>${KIND_LABEL[l.kind]}</td>
        <td class="num">${l.kind === 'missing' ? '—' : signed(l.minutes)}</td><td class="detail">${esc(l.detail)}</td></tr>`,
    )
    .join('');
  return `<div class="grid-wrap"><table class="grid tb-lines"><tr><th>日期</th><th>項目</th><th>分鐘</th><th class="detail">說明</th></tr>${rows}</table></div>`;
}

function balanceHtml(a: TimeBankAccount, threshold: number): string {
  return `<div class="year-tiles one"><div class="year-tile${a.low ? ' low' : ''}"><b>${balanceText(a.balance)}</b><span>預存時數餘額</span></div></div>
    ${a.low ? `<p class="over-note">低於 ${threshold} 分鐘，請和店長安排補班。</p>` : ''}`;
}

const rulesNote = (startDate: string) =>
  `<p class="legend">${Number(startDate.slice(0, 4))}/${Number(startDate.slice(5, 7))}/${Number(startDate.slice(8, 10))} 起依打卡計算。補班日：從上班打卡（不早於表定上班）到下班打卡，當天超過 4 小時扣休息；一般上班日：比表定下班早走的分鐘從帳戶扣。遲到不扣帳，照樣填出勤異常申請。</p>`;

/**
 * 預存時數. A colleague sees their own account; the 店長 and the 主管 see every
 * enabled account, and the 店長 and the 主管 can add or take away minutes with a reason.
 */
export function showTimeBankPage(
  app: HTMLElement,
  api: TimeBankApi,
  mode: 'mine' | 'manager',
  done: () => void,
  mem: PageMemory = NO_MEMORY,
): PageHandle {
  let view: TimeBankAdminView | null = null;
  let open: string | null = mem.initial.open ?? null;
  let notice = '';
  let busy = false;
  const form = { staffId: '', minutes: '', reason: '', date: today() };

  const header = (tools = '') => `<header><button class="nav" data-back aria-label="返回">✕</button>
      <div class="title"><h1>預存時數</h1><small>${mode === 'mine' ? '我的帳' : '全部啟用的同事'}</small></div>
      ${tools}
      ${userBadge()}</header>`;

  function renderMine(v: TimeBankView): void {
    app.innerHTML = `${header()}
      <section class="panel">${
        v.account
          ? `${balanceHtml(v.account, v.threshold)}<h2>紀錄</h2>${linesHtml(v.account.lines)}${rulesNote(v.startDate)}`
          : '<p class="fine">你沒有使用預存時數。</p>'
      }</section>`;
  }

  function renderAll(): void {
    if (!view) return;
    const v = view;
    const rows = v.accounts
      .map(
        (a) => `<tr class="${a.low ? 'tb-low' : ''}"><th class="name"><button class="link" data-open="${a.staffId}">${esc(a.name)}</button></th>
          <td class="num">${balanceText(a.balance)}</td></tr>
          ${open === a.staffId ? `<tr><td colspan="2">${linesHtml(a.lines)}</td></tr>` : ''}`,
      )
      .join('');
    const enabled = v.staff.filter((s) => s.enabled);
    const adjust =
      mode === 'manager' && enabled.length
        ? `<section class="panel"><h2>手動調整</h2>
          <p class="fine">期初餘額（紙本結轉）、漏打卡等例外。加用正數、扣用負數，必填原因；會留紀錄。</p>
          <div class="form-grid">
            <label>同事 <select data-f="staffId"><option value="">請選擇…</option>${enabled
              .map((s) => `<option value="${s.id}"${form.staffId === s.id ? ' selected' : ''}>${esc(s.name)}</option>`)
              .join('')}</select></label>
            <label>分鐘 <input data-f="minutes" inputmode="numeric" placeholder="例 90 或 -30" value="${esc(form.minutes)}"></label>
            <label>日期 <input data-f="date" type="date" value="${esc(form.date)}"></label>
            <label>原因 <input data-f="reason" placeholder="例 紙本結轉" value="${esc(form.reason)}"></label>
          </div>
        </section>`
        : '';
    app.innerHTML = `${header(adjust ? pageToolsHtml('預存時數', [{ attr: 'data-adjust', label: busy ? '儲存中…' : '送出調整', disabled: busy, primary: true }]) : '')}
      ${notice ? `<section class="panel result">${notice}</section>` : ''}
      <section class="panel">
        ${v.accounts.length
          ? `<div class="grid-wrap"><table class="grid tb-accounts"><tr><th class="name">同事</th><th>餘額</th></tr>${rows}</table></div>
             <p class="fine">紅色＝低於 ${v.threshold} 分鐘。點名字看明細。</p>`
          : '<p class="fine">還沒有人啟用預存時數。請在 Staff 分頁「預存時數」欄填「是」。</p>'}
        ${rulesNote(v.startDate)}
      </section>
      ${adjust}`;
  }

  async function show(): Promise<void> {
    if (mode === 'mine') return renderMine(await api.mine());
    view = await api.all();
    renderAll();
  }

  async function reload(top: boolean): Promise<void> {
    try {
      await show();
      if (top) toTop();
    } catch (err) {
      app.innerHTML = `<div class="center"><p class="error">${esc((err as Error).message)}</p><button class="primary" data-back>返回</button></div>`;
    }
  }

  async function submit(): Promise<void> {
    if (busy) return;
    busy = true;
    notice = '';
    renderAll();
    try {
      view = await api.adjust({ ...form });
      const name = view.staff.find((s) => s.id === form.staffId)?.name ?? form.staffId;
      notice = `<p class="ok">已調整 ${esc(name)} ${esc(form.minutes)} 分鐘。</p>`;
      open = form.staffId;
      form.minutes = '';
      form.reason = '';
    } catch (err) {
      notice = `<p class="error">${esc((err as Error).message)}</p>`;
    }
    busy = false;
    renderAll();
    toTop();
  }

  const ac = new AbortController();
  app.addEventListener(
    'input',
    (e) => {
      const el = e.target as HTMLInputElement | HTMLSelectElement;
      const key = el.dataset.f as keyof typeof form | undefined;
      if (key) form[key] = el.value;
    },
    { signal: ac.signal },
  );
  app.addEventListener(
    'click',
    (e) => {
      const t = (e.target as HTMLElement).closest<HTMLElement>('button');
      if (!t) return;
      if (t.hasAttribute('data-back')) {
        ac.abort();
        done();
      } else if (t.dataset.open) {
        open = open === t.dataset.open ? null : t.dataset.open;
        mem.save({ open: open ?? undefined });
        renderAll();
      } else if (t.hasAttribute('data-adjust')) {
        void submit();
      }
    },
    { signal: ac.signal },
  );

  app.innerHTML = '<div class="center"><p>讀取中…</p></div>';
  void reload(true);
  return { refresh: show, unsaved: () => !!(form.minutes || form.reason) };
}
