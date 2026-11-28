import './style.css';
import { addDays } from '../../src/domain/dates';
import type { RosterPerson, WeekRoster } from '../../src/app/getWeekRoster';
import { fetchWeekRoster, isDemo } from './api';

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];
const SHIFT_LABEL = { early: '早', late: '晚' } as const;

// T1 has no login yet: "me" comes from ?me=<staff id> and is remembered.
const params = new URLSearchParams(location.search);
if (params.has('me')) localStorage.setItem('me', params.get('me') ?? '');
const me = localStorage.getItem('me') || undefined;

const app = document.querySelector<HTMLDivElement>('#app')!;
let current: WeekRoster | null = null;
let requested: string | undefined; // undefined = "this week" (server decides)
let firstRender = true;

const mmdd = (iso: string) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function people(list: RosterPerson[]): string {
  if (!list.length) return '<span class="empty">—</span>';
  return list
    .map((p) => `<span class="person ${p.role}${p.isMe ? ' me' : ''}">${esc(p.name)}</span>`)
    .join('');
}

function render(week: WeekRoster): void {
  const summary = week.me
    ? `<p class="summary">你本週：${
        week.me.shifts.map((s) => WEEKDAYS[s.weekday] + SHIFT_LABEL[s.shift]).join(' ') || '沒有排班'
      }（${week.me.days} 天）</p>`
    : '';

  const days = week.days
    .map(
      (d) => `
      <section class="day${d.isToday ? ' today' : ''}${d.weekday >= 5 ? ' weekend' : ''}" data-date="${d.date}">
        <h2>${mmdd(d.date)}（${WEEKDAYS[d.weekday]}）${d.isToday ? '<span class="badge">今天</span>' : ''}</h2>
        <div class="shift"><span class="label early">早</span><div class="names">${people(d.early)}</div></div>
        <div class="shift"><span class="label late">晚</span><div class="names">${people(d.late)}</div></div>
      </section>`,
    )
    .join('');

  const isThisWeek = week.days.some((d) => d.isToday);
  app.innerHTML = `
    <header>
      <button class="nav" data-step="-7" aria-label="上一週">◀</button>
      <div class="title">
        <h1>${mmdd(week.weekStart)} – ${mmdd(week.weekEnd)}</h1>
        ${isThisWeek ? '<small>本週</small>' : '<button class="link" data-today>回到本週</button>'}
      </div>
      <button class="nav" data-step="7" aria-label="下一週">▶</button>
    </header>
    ${isDemo ? '<p class="demo">示範資料（假名）</p>' : ''}
    ${summary}
    <main>${days}</main>`;

  if (firstRender && isThisWeek) {
    app.querySelector('.day.today')?.scrollIntoView({ block: 'start' });
  } else {
    window.scrollTo(0, 0);
  }
  firstRender = false;
}

async function load(week: string | undefined): Promise<void> {
  requested = week;
  app.classList.add('loading');
  try {
    const result = await fetchWeekRoster(week, me);
    if (requested !== week) return; // a newer request superseded this one
    current = result;
    render(result);
  } catch (err) {
    app.innerHTML = `<p class="error">載入失敗：${esc(String((err as Error).message ?? err))}<br><button data-retry>重試</button></p>`;
  } finally {
    app.classList.remove('loading');
  }
}

function step(days: number): void {
  if (current) void load(addDays(current.weekStart, days));
}

app.addEventListener('click', (e) => {
  const t = e.target as HTMLElement;
  if (t.dataset.step) step(Number(t.dataset.step));
  else if (t.hasAttribute('data-today')) void load(undefined);
  else if (t.hasAttribute('data-retry')) void load(requested);
});

// Horizontal swipe switches week; vertical scrolling is left alone.
let touchStart: { x: number; y: number } | null = null;
app.addEventListener('touchstart', (e) => {
  touchStart = { x: e.touches[0].clientX, y: e.touches[0].clientY };
}, { passive: true });
app.addEventListener('touchend', (e) => {
  if (!touchStart) return;
  const dx = e.changedTouches[0].clientX - touchStart.x;
  const dy = e.changedTouches[0].clientY - touchStart.y;
  touchStart = null;
  if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) step(dx < 0 ? 7 : -7);
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowLeft') step(-7);
  if (e.key === 'ArrowRight') step(7);
});

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  void navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`);
}

void load(undefined);
