import './style.css';
import { addDays } from '../../src/domain/dates';
import type { Banner } from '../../src/app/banners';
import type { RosterPerson, WeekRoster } from '../../src/app/getWeekRoster';
import {
  ApiError,
  clearSession,
  demoEmail,
  fetchBanners,
  fetchPeriodGrid,
  fetchWeekRoster,
  importPeriod,
  leaveApi,
  adminLeaveApi,
  adminRosterApi,
  isDemo,
  loadSession,
  login,
  type Session,
} from './api';
import { consumeRedirect, startGoogleLogin } from './googleLogin';
import { gridHtml } from './grid';
import { showImportPage } from './importPage';
import { showLeavePage } from './leavePage';
import { showAdminLeavePage } from './adminLeavePage';
import { showAdminRosterPage } from './adminRosterPage';
import { installPullToRefresh } from './pullRefresh';
import { setUserName, toTop, userBadge } from './ui';

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];
const SHIFT_LABEL = { early: '早', late: '晚' } as const;

const app = document.querySelector<HTMLDivElement>('#app')!;
let session: Session | null = null;
let current: WeekRoster | null = null;
let requested: string | undefined; // undefined = "this week" (server decides)
let firstRender = true;
let gridPeriod: string | undefined; // undefined = current period
let importing = false; // a sub-page is open: don't re-render views under it
/** Reminder banners for the top of the home page (fetched alongside each view). */
let banners: Banner[] = [];
/** Refresh hook of the open sub-page, if it has one. */
let subPageRefresh: (() => Promise<void>) | null = null;

// Landscape phones, tablets and desktops get the six-week grid.
const wideQuery = matchMedia('(min-width: 900px), (orientation: landscape) and (min-width: 600px)');
const isWide = () => wideQuery.matches;

const mmdd = (iso: string) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

// ---- screens ----

const BANNER_OPENS = { leave: 'data-leave', adminLeave: 'data-admin-leave', adminRoster: 'data-admin-roster' } as const;

function bannersHtml(): string {
  if (!banners.length) return '<div class="banners" data-banners></div>';
  const items = banners
    .map((b) =>
      b.opens
        ? `<button class="banner ${b.kind}" ${BANNER_OPENS[b.opens]}>${esc(b.text)} ›</button>`
        : `<p class="banner ${b.kind}">${esc(b.text)}</p>`,
    )
    .join('');
  return `<div class="banners" data-banners>${items}</div>`;
}

/** Re-fetches the banners and patches them into the current view. */
async function loadBanners(): Promise<void> {
  if (!session) return;
  try {
    banners = await fetchBanners(session);
  } catch {
    return; // a reminder is not worth an error message
  }
  const slot = app.querySelector('[data-banners]');
  if (slot) slot.outerHTML = bannersHtml();
}

function showMessage(html: string): void {
  app.innerHTML = `<div class="center">${html}</div>`;
}

function showLogin(notice = ''): void {
  current = null;
  showMessage(`
    <h1 class="brand">藥局排班</h1>
    ${notice ? `<p class="notice">${esc(notice)}</p>` : ''}
    <button class="primary" data-login>用 Google 帳號登入</button>
    <p class="fine">只會取得你的 email，用來確認你在同事名單上。<br>
    <a href="${import.meta.env.BASE_URL}privacy.html">隱私權政策</a></p>`);
}

function showNotOnList(email: string): void {
  current = null;
  showMessage(`
    <h1 class="brand">藥局排班</h1>
    <p class="notice">${email ? `<strong>${esc(email)}</strong> ` : ''}不在同事名單上。<br>請找主管把這個 Google 帳號加進名單。</p>
    <button class="primary" data-login>換一個帳號登入</button>`);
}

function people(list: RosterPerson[]): string {
  if (!list.length) return '<span class="empty">—</span>';
  return list
    .map((p) => `<span class="person ${p.role}${p.isMe ? ' me' : ''}">${esc(p.name)}</span>`)
    .join('');
}

function renderRoster(week: WeekRoster): void {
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
      ${userBadge()}
      <button class="nav" data-step="7" aria-label="下一週">▶</button>
    </header>
    ${isDemo ? '<p class="demo">示範資料（假名）</p>' : ''}
    ${bannersHtml()}
    ${week.notice ? `<p class="week-notice">${esc(week.notice)}</p>` : ''}
    ${summary}
    <main>${days}</main>
    ${footerHtml()}`;

  if (firstRender && isThisWeek) {
    app.querySelector('.day.today')?.scrollIntoView({ block: 'start' });
  } else {
    toTop();
  }
  firstRender = false;
}

function footerHtml(): string {
  const v = session!.viewer;
  const admin = v.isAdmin ? ' · <button class="link" data-import>匯入班表</button>' : '';
  const leave = v.staffId
    ? '<button class="primary small" data-leave>休假登記</button>'
    : v.isAdmin
      ? '<button class="primary small" data-admin-roster>排班</button><button class="primary small" data-admin-leave>休假管理</button>'
      : '';
  return `<footer>${leave}<div>${esc(v.name)}${v.isAdmin && v.name !== '主管' ? '（主管）' : ''}${admin} · <button class="link" data-logout>登出</button></div></footer>`;
}

/**
 * Opens a full-screen sub-page (leave registration, import) at the top. The
 * roster view leaves the window scrolled down (today pinned to the top), so
 * without this the new page would open on blank space.
 */
function openSubPage(show: (done: () => void) => (() => Promise<void>) | null): void {
  importing = true;
  document.body.classList.add('subpage');
  toTop();
  subPageRefresh = show(() => {
    importing = false;
    subPageRefresh = null;
    document.body.classList.remove('subpage');
    toTop();
    firstRender = true; // back on the roster: pin today again
    void loadView();
  });
}

// ---- flows ----

function handleAuthError(err: unknown, email = ''): boolean {
  if (!(err instanceof ApiError)) return false;
  if (err.code === 'UNAUTHENTICATED') showLogin('登入已過期，請重新登入');
  else if (err.code === 'NOT_ON_LIST') showNotOnList(email || session?.viewer.email || '');
  else if (err.code === 'INVALID_ID_TOKEN') showLogin(err.message);
  else return false;
  session = null;
  return true;
}

/** Shows whichever view fits the screen. */
function loadView(): Promise<void> {
  document.body.classList.toggle('wide', isWide());
  const view = isWide() ? loadGrid(gridPeriod) : loadWeek(current?.weekStart);
  return Promise.all([view, loadBanners()]).then(() => undefined);
}

async function loadGrid(periodId: string | undefined): Promise<void> {
  if (!session) return;
  setUserName(session.viewer.name);
  gridPeriod = periodId;
  app.classList.add('loading');
  try {
    const grid = await fetchPeriodGrid(session, periodId);
    if (gridPeriod !== periodId || !isWide()) return;
    app.innerHTML = bannersHtml() + gridHtml(grid) + footerHtml();
    // New screen: start at the top; only the grid itself slides sideways to today.
    toTop();
    const wrap = app.querySelector<HTMLElement>('.grid-wrap');
    const today = app.querySelector<HTMLElement>('.grid .today');
    if (wrap && today) wrap.scrollLeft = today.offsetLeft - wrap.clientWidth / 2;
  } catch (err) {
    if (handleAuthError(err)) return;
    if (err instanceof ApiError && err.code === 'NOT_FOUND') {
      // No published period yet: keep the footer so the manager can import one.
      app.innerHTML = `${bannersHtml()}<div class="center"><p>目前還沒有公佈的班表。</p></div>${footerHtml()}`;
      return;
    }
    showMessage(`<p class="error">載入失敗：${esc((err as Error).message)}</p><button class="primary" data-retry>重試</button>`);
  } finally {
    app.classList.remove('loading');
  }
}

async function loadWeek(week: string | undefined): Promise<void> {
  if (!session) return;
  setUserName(session.viewer.name);
  requested = week;
  app.classList.add('loading');
  try {
    const result = await fetchWeekRoster(session, week);
    if (requested !== week || isWide() || importing) return; // superseded, wide now, or a sub-page opened
    current = result;
    renderRoster(result);
  } catch (err) {
    if (handleAuthError(err)) return;
    showMessage(`<p class="error">載入失敗：${esc((err as Error).message)}</p><button class="primary" data-retry>重試</button>`);
  } finally {
    app.classList.remove('loading');
  }
}

async function boot(): Promise<void> {
  if (isDemo) {
    // No Google in the demo: "sign in" as the fictional colleague from ?me=.
    session = await login(demoEmail());
    return loadView();
  }

  const redirect = consumeRedirect();
  if (redirect.kind === 'error') return showLogin(redirect.message);
  if (redirect.kind === 'token') {
    showMessage('<p>登入中…</p>');
    try {
      session = await login(redirect.idToken);
    } catch (err) {
      if (handleAuthError(err, redirect.email)) return;
      return showLogin(`登入失敗：${(err as Error).message}`);
    }
  } else {
    session = loadSession();
  }

  if (!session) return showLogin();
  return loadView();
}

// ---- events ----

function step(days: number): void {
  if (current) void loadWeek(addDays(current.weekStart, days));
}

app.addEventListener('click', (e) => {
  const t = e.target as HTMLElement;
  if (importing) return; // the import page handles its own clicks
  if (t.dataset.step) step(Number(t.dataset.step));
  else if (t.hasAttribute('data-today')) void loadWeek(undefined);
  else if (t.dataset.period) void loadGrid(t.dataset.period);
  else if (t.hasAttribute('data-retry')) void (isWide() ? loadGrid(gridPeriod) : loadWeek(requested));
  else if (t.hasAttribute('data-login')) startGoogleLogin();
  else if (t.hasAttribute('data-leave') && session) {
    const s = session;
    openSubPage((done) => showLeavePage(app, leaveApi(s), done).refresh);
  } else if (t.hasAttribute('data-admin-leave') && session) {
    const s = session;
    openSubPage((done) => showAdminLeavePage(app, adminLeaveApi(s), done).refresh);
  } else if (t.hasAttribute('data-admin-roster') && session) {
    const s = session;
    openSubPage((done) => showAdminRosterPage(app, adminRosterApi(s), done).refresh);
  } else if (t.hasAttribute('data-import') && session) {
    const s = session;
    openSubPage((done) => {
      showImportPage(app, (payload, dryRun) => importPeriod(s, payload, dryRun), done);
      return null;
    });
  } else if (t.hasAttribute('data-logout')) {
    clearSession();
    session = null;
    showLogin();
  }
});

// Horizontal swipe switches week on the home week view only; vertical
// scrolling is left alone. A sub-page (e.g. the manager's roster with its
// sideways-scrolling grid) must never be replaced by a week swipe.
let touchStart: { x: number; y: number } | null = null;
app.addEventListener('touchstart', (e) => {
  touchStart = importing ? null : { x: e.touches[0].clientX, y: e.touches[0].clientY };
}, { passive: true });
app.addEventListener('touchend', (e) => {
  if (!touchStart || isWide() || importing) return;
  const dx = e.changedTouches[0].clientX - touchStart.x;
  const dy = e.changedTouches[0].clientY - touchStart.y;
  touchStart = null;
  if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) step(dx < 0 ? 7 : -7);
});

wideQuery.addEventListener('change', () => {
  if (session && !importing) void loadView();
});

document.addEventListener('keydown', (e) => {
  if (isWide() || importing) return;
  if (e.key === 'ArrowLeft') step(-7);
  if (e.key === 'ArrowRight') step(7);
});

installPullToRefresh(async () => {
  if (!session) return;
  if (subPageRefresh) return subPageRefresh();
  if (!importing) return loadView();
});

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  void navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`);
}

void boot();
