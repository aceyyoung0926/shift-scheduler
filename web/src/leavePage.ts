import type { DayEntry, DayStatus, RegistrationView } from '../../src/app/leave';
import type { LeaveStatus, LeaveType } from '../../src/domain/types';

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];
const TYPE_LABEL: Record<LeaveType, string> = { designated: '指定休假', special: '特休', annual: '年假' };
const STATUS_LABEL: Partial<Record<LeaveStatus, string>> = { active: '已登記', pending: '待核准', approved: '已核准' };

export interface LeaveApi {
  registration(): Promise<RegistrationView>;
  dayList(date: string): Promise<DayEntry[]>;
  register(date: string): Promise<unknown>;
  cancel(leaveId: string): Promise<unknown>;
}

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

const mmdd = (iso: string) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;

/** "M/D HH:MM" (or with seconds) in Taipei time. */
function taipeiTime(ms: number | string, seconds = false): string {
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

function cellHtml(d: DayStatus, selected: boolean): string {
  let label: string;
  let cls = '';
  if (d.mine) {
    label = STATUS_LABEL[d.mine.status] ?? '已登記';
    cls = d.mine.status === 'pending' ? 'mine pending' : 'mine';
  } else if (d.full) {
    label = '已額滿';
    cls = 'full';
  } else {
    label = `剩 ${d.cap - d.taken}`;
  }
  return `<button class="cal-day ${cls}${d.weekday >= 5 ? ' we' : ''}${selected ? ' sel' : ''}" data-day="${d.date}">
    <span class="d">${mmdd(d.date)}</span><span class="s">${label}</span></button>`;
}

/**
 * Leave registration: calendar of the next period for the colleague's role,
 * day details with who registered first, register / cancel.
 */
export function showLeavePage(app: HTMLElement, api: LeaveApi, onDone: () => void): { refresh: () => Promise<void> } {
  let view: RegistrationView | null = null;
  let selected: string | null = null;
  let detail = '';
  let busy = false;

  const render = () => {
    if (!view) return;
    const w = view.window;
    const open = w.state === 'open';
    const status = open
      ? `<p class="notice">登記中，<strong>${taipeiTime(w.closesAt)}</strong> 截止</p>
         <p class="fine">指定休假已登記 ${view.designatedUsed} / ${view.designatedCap} 天，超過的天數需主管核准。</p>`
      : `<p class="notice">下期登記將於 <strong>${taipeiTime(w.opensAt)}</strong> 開放</p>`;
    const firstPad = view.days[0]?.weekday ?? 0;
    const cells =
      '<span></span>'.repeat(firstPad) + view.days.map((d) => cellHtml(d, d.date === selected)).join('');
    app.innerHTML = `
      <header><button class="nav" data-back aria-label="返回">✕</button>
        <div class="title"><h1>休假登記</h1><small>${mmdd(w.startDate)} – ${mmdd(w.endDate)}</small></div>
        <span class="nav-space"></span></header>
      <section class="panel">${status}</section>
      <section class="panel">
        <div class="cal">${WEEKDAYS.map((x) => `<span class="cal-head">${x}</span>`).join('')}${cells}</div>
      </section>
      <section class="panel" data-detail>${detail || '<p class="fine">點一天查看誰已登記，或登記、取消。</p>'}</section>`;
  };

  const showDay = async (date: string) => {
    selected = date;
    detail = '<p>讀取中…</p>';
    render();
    try {
      const list = await api.dayList(date);
      const d = view!.days.find((x) => x.date === date)!;
      const open = view!.window.state === 'open';
      const rows = list.length
        ? `<ol class="queue">${list
            .map(
              (e) => `<li class="${e.isMe ? 'me' : ''}">${esc(e.name)}${e.role === 'pharmacist' ? '（藥師）' : ''}
                <span class="fine">${taipeiTime(e.submittedAt, true)}${e.type ? '・' + TYPE_LABEL[e.type] : ''}${e.status === 'pending' ? '・待核准' : ''}</span></li>`,
            )
            .join('')}</ol>`
        : '<p class="fine">還沒有人登記。</p>';
      let action = '';
      if (open && d.mine && d.mine.status !== 'approved') {
        action = `<button class="primary danger" data-cancel="${d.mine.id}">取消這天</button>`;
      } else if (open && d.mine) {
        action = '<p class="fine">已核准的休假要取消，請找主管。</p>';
      } else if (open && !d.full) {
        action = `<button class="primary" data-register="${date}">登記這天休假</button>`;
      } else if (open) {
        action = '<p class="fine">這天你的職務已額滿，需要請主管處理。</p>';
      }
      detail = `<h2>${mmdd(date)}（${WEEKDAYS[d.weekday]}）　已休 ${d.taken} / ${d.cap}</h2>${rows}${action}`;
    } catch (err) {
      detail = `<p class="error">${esc((err as Error).message)}</p>`;
    }
    render();
  };

  const reload = async () => {
    view = await api.registration();
    render();
    if (selected) await showDay(selected);
  };

  const act = async (fn: () => Promise<unknown>) => {
    if (busy) return;
    busy = true;
    try {
      await fn();
      await reload();
    } catch (err) {
      detail = `<p class="error">${esc((err as Error).message)}</p>` + detail;
      render();
      await reload().catch(() => undefined);
    } finally {
      busy = false;
    }
  };

  app.addEventListener('click', function onClick(e) {
    const t = (e.target as HTMLElement).closest<HTMLElement>('button');
    if (!t) return;
    if (t.hasAttribute('data-back')) {
      app.removeEventListener('click', onClick);
      onDone();
    } else if (t.dataset.day) void showDay(t.dataset.day);
    else if (t.dataset.register) void act(() => api.register(t.dataset.register!));
    else if (t.dataset.cancel) void act(() => api.cancel(t.dataset.cancel!));
  });

  app.innerHTML = '<div class="center"><p>讀取中…</p></div>';
  reload().catch((err) => {
    app.innerHTML = `<div class="center"><p class="error">${esc((err as Error).message)}</p><button class="primary" data-back>返回</button></div>`;
  });
  return { refresh: reload };
}
