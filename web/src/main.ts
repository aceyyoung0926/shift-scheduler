import './style.css';
import './paletteBoot'; // the leave palette's CSS (web/src/leavePalette.ts)
import { addDays } from '../../src/domain/dates';
import type { Banner } from '../../src/app/banners';
import type { RosterPerson, WeekRoster } from '../../src/app/getWeekRoster';
import {
  ApiError,
  actAsApi,
  appearanceApi,
  clearSession,
  getActing,
  startActing,
  stopActing,
  demoEmail,
  fetchBanners,
  fetchPeriodGrid,
  fetchYearStats,
  fetchWeekRoster,
  importPeriod,
  leaveApi,
  adminLeaveApi,
  annualApi,
  preLeaveApi,
  adminAttendanceApi,
  adminLeaveFormApi,
  leaveFormApi,
  proofApi,
  attendanceApi,
  adminRosterApi,
  timeBankApi,
  ownerAwayApi,
  phoneBindingApi,
  bindingApprovalApi,
  isDemo,
  isOffline,
  loadSession,
  rosterCache,
  taipeiToday,
  login,
  refreshViewer,
  type Session,
} from './api';
import { consumeRedirect, startGoogleLogin } from './googleLogin';
import { gridHtml } from './grid';
import { gridSource, rosterToolClick, rosterToolsHtml, setPageCtrlPrint } from './rosterTools';
import { fitRosterGrid, onViewportChange } from './fitGrid';
import { statsTableHtml } from './stats';
import { showStatsPage, type StatsLoader } from './statsPage';
import { showYearStatsPage, type YearStatsLoader } from './yearStatsPage';
import type { YearStats } from '../../src/app/yearStats';
import { showImportPage } from './importPage';
import { showLeavePage } from './leavePage';
import { showAdminLeavePage } from './adminLeavePage';
import { showPreLeavePage } from './preLeavePage';
import { showAdminRosterPage } from './adminRosterPage';
import { showAdminAttendancePage, showAttendancePage } from './attendancePage';
import { showTimeBankPage } from './timeBankPage';
import { showOwnerAwayPage } from './ownerAwayPage';
import { showActAsPage } from './actAsPage';
import { showAppearancePage } from './appearancePage';
import { syncAppearance } from './appearanceStore';
import { showBindingApprovalPage } from './bindingApprovalPage';
import { showPhoneBindingPage } from './phoneBindingPage';
import { showAdminLeaveFormPage, showLeaveFormPage } from './leaveFormPage';
import { installPullToRefresh } from './pullRefresh';
import { setUserName, toTop, userBadge } from './ui';
import { createTapCounter, secretTapAction } from './tapCounter';
import { setTitleNames } from './titleNames';
import { freshenWeek, gridKey, gridKeysFor, lastUpdatedText, weekKey } from './offline';
import type { PeriodGrid } from '../../src/app/getPeriodGrid';

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];
const SHIFT_LABEL = { early: '早', late: '晚' } as const;

const app = document.querySelector<HTMLDivElement>('#app')!;

// A success line (form sent, approved, …) appears at the top of its page,
// while the person is usually down at the 送出 button: jump up once so it is
// seen. Only when it newly appears, so re-renders with it still shown do not.
let successShown = false;
new MutationObserver(() => {
  const now = !!app.querySelector('.panel.result > p.ok');
  if (now && !successShown) toTop();
  successShown = now;
}).observe(app, { childList: true, subtree: true });
let session: Session | null = null;
let current: WeekRoster | null = null;
let requested: string | undefined; // undefined = "this week" (server decides)
let gridPeriod: string | undefined; // undefined = current period
let importing = false; // a sub-page is open: don't re-render views under it
/** Reminder banners for the top of the home page (fetched alongside each view). */
let banners: Banner[] = [];
/** Refresh hook of the open sub-page, if it has one. */
let subPageRefresh: (() => Promise<void>) | null = null;
/** When the roster on screen came from the server (epoch ms). */
let shownSavedAt: number | null = null;
/** The last server call failed for lack of network (or the device says offline). */
let offline = false;
/** One-off line under the status, e.g. why a page cannot open offline. */
let offlineNote = '';
/** The grid on screen (wide layout), kept when another period cannot load offline. */
let shownGrid: PeriodGrid | null = null;

// Landscape phones, tablets and desktops get the six-week grid.
const wideQuery = matchMedia('(min-width: 900px), (orientation: landscape) and (min-width: 600px)');
const isWide = () => wideQuery.matches;

const mmdd = (iso: string) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

// ---- screens ----

const BANNER_OPENS = {
  leave: 'data-leave',
  adminLeave: 'data-admin-leave',
  adminRoster: 'data-admin-roster',
  attendance: 'data-attendance',
  adminAttendance: 'data-admin-attendance',
  timeBank: 'data-time-bank',
  adminTimeBank: 'data-time-bank',
  leaveForms: 'data-leave-forms',
  adminLeaveForms: 'data-admin-leave-forms',
  bindingApproval: 'data-binding-approval',
} as const;

/**
 * The reminders. 手機核准 is pinned: it sits outside the list, sticks to the top of the
 * screen while the home page scrolls, and stays until the requests are decided.
 */
function bannersHtml(): string {
  const pinned = banners
    .filter((b) => b.kind === 'approval')
    .map((b) => `<button class="banner approval pinned" ${b.opens ? BANNER_OPENS[b.opens] : ''}>${esc(b.text)} ›</button>`)
    .join('');
  const items = banners
    .filter((b) => b.kind !== 'approval')
    .map((b) =>
      b.opens
        ? `<button class="banner ${b.kind}" ${BANNER_OPENS[b.opens]}>${esc(b.text)} ›</button>`
        : `<p class="banner ${b.kind}">${esc(b.text)}</p>`,
    )
    .join('');
  return `<div class="banners-slot" data-banners>${pinned}<div class="banners">${items}</div></div>`;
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

// ---- freshness / offline status ----

function setOffline(value: boolean): void {
  offline = value;
  if (!value) offlineNote = '';
  document.body.classList.toggle('offline', value);
}

function syncHtml(): string {
  if (shownSavedAt === null) return '<div data-sync></div>';
  const text = (offline ? '離線中 · ' : '') + lastUpdatedText(shownSavedAt);
  const note = offlineNote ? `<p class="offline-note">${esc(offlineNote)}</p>` : '';
  return `<div data-sync><p class="sync${offline ? ' off' : ''}">${text}</p>${note}</div>`;
}

function patchSync(): void {
  const slot = app.querySelector('[data-sync]');
  if (slot) slot.outerHTML = syncHtml();
}

function showMessage(html: string): void {
  app.innerHTML = `<div class="center">${html}</div>`;
  // Sign-in, sign-out and error screens are short: never leave them scrolled
  // to where the roster's footer (登出) was.
  toTop();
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
    <p class="notice">${email ? `<strong>${esc(email)}</strong> ` : ''}不在同事名單上。<br>請找店長把這個 Google 帳號加進名單。</p>
    <button class="primary" data-login>換一個帳號登入</button>`);
}

function people(list: RosterPerson[]): string {
  if (!list.length) return '<span class="empty">—</span>';
  return list
    .map(
      (p) =>
        `<span class="person ${p.role}${p.isMe ? ' me' : ''}${p.makeup ? ' makeup' : ''}"${p.makeup ? ' title="補班（預存時數）"' : ''}>${esc(p.name)}${p.makeup ? '<small>補</small>' : ''}</span>`,
    )
    .join('');
}

function renderRoster(week: WeekRoster, keepScroll = false): void {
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
        ${
          d.hidden
            ? '<p class="fine">這天的班表不開放查看</p>'
            : `<div class="shift"><span class="label early">早</span><div class="names">${people(d.early)}</div></div>
        <div class="shift"><span class="label late">晚</span><div class="names">${people(d.late)}</div></div>`
        }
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
    ${syncHtml()}
    ${bannersHtml()}
    ${preLeaveShortcutHtml()}
    ${week.notice ? `<p class="week-notice">${esc(week.notice)}</p>` : ''}
    ${summary}
    <main>${days}</main>
    ${footerHtml()}`;

  if (keepScroll) {
    // Background refresh of what is already on screen: leave the scroll alone.
  } else if (isThisWeek) {
    // User (2026-12-11): arriving on this week always puts today's card in view.
    // Repeated on the next frame for the same iOS reason as toTop().
    const pin = () => app.querySelector('.day.today')?.scrollIntoView({ block: 'start' });
    pin();
    requestAnimationFrame(pin);
  } else {
    toTop();
  }
}

/** The 預排休 grid (店長 and 主管 both edit it); also reachable from the 排班 and 休假管理 pages. */
function openPreLeave(s: Session): void {
  openSubPage((done) => showPreLeavePage(app, preLeaveApi(s), done).refresh);
}

/** A clearly labelled 預排休 entry on the 店長 / 主管 home screen (the footer button stays too). */
function preLeaveShortcutHtml(): string {
  if (!session?.viewer.isAdmin) return '';
  return '<section class="panel"><button class="primary" data-pre-leave>預排休</button> <span class="fine">整期先排好大家的休假、早／晚班、加班</span></section>';
}

function footerHtml(): string {
  const v = session!.viewer;
  const admin = v.isAdmin ? ' · <button class="link" data-import>匯入班表</button>' : '';
  const btn = (attr: string, label: string) => `<button class="primary small" ${attr}>${label}</button>`;
  // Own requests (colleagues, and the 店長 as the 店長本人 Staff row).
  const own = v.staffId
    ? [btn('data-leave', '休假登記'), btn('data-leave-forms', '請假單'), btn('data-attendance', '出勤異常申請')]
    : [];
  if (v.staffId && v.timeBank && !v.isAdmin) own.push(btn('data-time-bank', '預存時數'));
  // The 店長's / 主管's management pages, kept apart in their own colour.
  const manage = v.isAdmin
    ? [
        btn('data-admin-roster', '排班'),
        btn('data-admin-leave', '休假管理'),
        btn('data-pre-leave', '預排休'),
        btn('data-admin-leave-forms', '請假單審核'),
        btn('data-admin-attendance', '出勤異常審核'),
        btn('data-time-bank', '預存時數'),
        btn('data-phone-binding', '打卡手機'),
        ...(v.approverId ? [btn('data-binding-approval', '手機核准')] : []),
        ...(v.isOwner ? [btn('data-owner-away', '主管不在'), btn('data-appearance', '顏色與格線設定')] : []),
      ]
    : [];
  // Wide screens show the stats under the grid; portrait phones open them on their own page.
  const stats = [...(isWide() ? [] : [btn('data-stats', '統計')]), btn('data-year-stats', '年度統計')];
  (manage.length ? manage : own).push(...stats);
  const group = (kind: string, title: string, buttons: string[]) =>
    buttons.length ? `<div class="btn-group ${kind}">${title ? `<p class="btn-group-title">${title}</p>` : ''}${buttons.join('')}</div>` : '';
  const both = own.length > 0 && manage.length > 0;
  return `<footer>${group('own', both ? '我的申請' : '', own)}${group('manage', both ? '管理功能' : '', manage)}<div>${esc(v.name)}${admin} · <button class="link" data-logout>登出</button></div></footer>`;
}

/**
 * Opens a full-screen sub-page (leave registration, import) at the top. The
 * roster view leaves the window scrolled down (today pinned to the top), so
 * without this the new page would open on blank space.
 */
function openSubPage(show: (done: () => void) => (() => Promise<void>) | null): void {
  importing = true;
  document.body.classList.add('subpage');
  setPageCtrlPrint(null); // the page below sets its own Ctrl+P sheet if it shows a roster
  toTop();
  subPageRefresh = show(() => {
    importing = false;
    subPageRefresh = null;
    document.body.classList.remove('subpage');
    toTop();
    void loadView();
  });
}

/** Stats page data: the period grid from the server, or this device's copy when offline. */
function statsLoader(s: Session): StatsLoader {
  return async (periodId) => {
    const cache = rosterCache(s);
    try {
      const grid = await fetchPeriodGrid(s, periodId);
      for (const k of gridKeysFor(periodId, grid)) cache.save(k, grid, Date.now());
      setOffline(false);
      return { grid, note: '' };
    } catch (err) {
      if (!isNetworkError(err)) throw err;
      setOffline(true);
      const hit = cache.load<PeriodGrid>(gridKey(periodId));
      if (!hit) throw new Error('離線中：這一期沒有存在這台裝置上，連上網路後再看。');
      return { grid: hit.data, note: `離線中 · ${lastUpdatedText(hit.savedAt)}` };
    }
  };
}

/** Year stats page data: from the server, or this device's copy when offline. */
function yearStatsLoader(s: Session): YearStatsLoader {
  return async (year, month) => {
    const cache = rosterCache(s);
    const key = (y: number | undefined) => `year:${y ?? 'current'}${month ? `-${month}` : ''}`;
    try {
      const stats = await fetchYearStats(s, year, month);
      cache.save(key(year), stats, Date.now());
      if (year === undefined) cache.save(key(stats.year), stats, Date.now());
      setOffline(false);
      return { stats, note: '' };
    } catch (err) {
      if (!isNetworkError(err)) throw err;
      setOffline(true);
      const hit = cache.load<YearStats>(key(year));
      if (!hit?.data.leave) throw new Error('離線中：這段期間的統計沒有存在這台裝置上，連上網路後再看。');
      return { stats: hit.data, note: `離線中 · ${lastUpdatedText(hit.savedAt)}` };
    }
  };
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

/** Sizes the six-week grid to the window (no scrolling at a normal desktop size). */
function fitMainGrid(): void {
  if (!isWide()) return;
  fitRosterGrid(app.querySelector<HTMLElement>('.grid-wrap.fit'), app.querySelector<HTMLElement>('header'));
}
onViewportChange(fitMainGrid, app);

function renderGrid(grid: PeriodGrid, keepScroll: boolean): void {
  const wrap0 = app.querySelector<HTMLElement>('.grid-wrap');
  const left = wrap0?.scrollLeft ?? 0;
  shownGrid = grid;
  // 店長 / 主管: 列印 and 下載圖片 sit in the title bar; Ctrl+P prints this roster.
  const tools = session?.viewer.isAdmin;
  setPageCtrlPrint(tools ? () => (shownGrid && isWide() && !importing ? gridSource(shownGrid) : null) : null);
  app.innerHTML = syncHtml() + bannersHtml() + preLeaveShortcutHtml() + gridHtml(grid, tools ? rosterToolsHtml() : '') + statsTableHtml(grid) + footerHtml();
  const wrap = app.querySelector<HTMLElement>('.grid-wrap');
  fitMainGrid();
  if (keepScroll) {
    if (wrap) wrap.scrollLeft = left;
    return;
  }
  // New screen: start at the top; only the grid itself slides sideways to today.
  toTop();
  const today = app.querySelector<HTMLElement>('.grid .today');
  if (wrap && today) wrap.scrollLeft = today.offsetLeft - wrap.clientWidth / 2;
}

/** A network failure (not an answer from the server). */
const isNetworkError = (err: unknown) => err instanceof ApiError && err.code === 'NETWORK';

async function loadGrid(periodId: string | undefined): Promise<void> {
  if (!session) return;
  setUserName(session.viewer.name);
  setTitleNames(session.viewer.titles);
  gridPeriod = periodId;
  offlineNote = '';
  const cache = rosterCache(session);
  // Show the copy on this device at once, then refresh it in the background.
  const hit = importing ? null : cache.load<PeriodGrid>(gridKey(periodId));
  if (hit) {
    shownSavedAt = hit.savedAt;
    renderGrid(hit.data, false);
  } else {
    app.classList.add('loading');
  }
  try {
    const grid = await fetchPeriodGrid(session, periodId);
    const now = Date.now();
    for (const k of gridKeysFor(periodId, grid)) cache.save(k, grid, now);
    setOffline(false);
    if (gridPeriod !== periodId || !isWide() || importing) return;
    shownSavedAt = now;
    if (hit && JSON.stringify(hit.data) === JSON.stringify(grid)) patchSync();
    else renderGrid(grid, !!hit);
  } catch (err) {
    if (handleAuthError(err)) return;
    if (isNetworkError(err) && hit) {
      setOffline(true);
      patchSync();
      return;
    }
    if (err instanceof ApiError && err.code === 'NOT_FOUND') {
      // No published period yet: keep the footer so the manager can import one.
      app.innerHTML = `${bannersHtml()}<div class="center"><p>目前還沒有公佈的班表。</p></div>${footerHtml()}`;
      return;
    }
    if (isNetworkError(err)) {
      setOffline(true);
      if (shownGrid && gridPeriod === periodId && app.querySelector('.grid')) {
        // Offline and this period was never loaded here: stay on the shown one.
        offlineNote = '離線中：這一期沒有存在這台裝置上，連上網路後再看。';
        gridPeriod = shownGrid.period.id;
        patchSync();
        return;
      }
    }
    showMessage(`<p class="error">載入失敗：${esc((err as Error).message)}</p><button class="primary" data-retry>重試</button>`);
  } finally {
    app.classList.remove('loading');
  }
}

async function loadWeek(week: string | undefined): Promise<void> {
  if (!session) return;
  setUserName(session.viewer.name);
  setTitleNames(session.viewer.titles);
  requested = week;
  offlineNote = '';
  const cache = rosterCache(session);
  const today = taipeiToday();
  // Show the copy on this device at once, then refresh it in the background.
  const hit = cache.load<WeekRoster>(weekKey(week, today));
  if (hit && !importing) {
    current = freshenWeek(hit.data, today);
    shownSavedAt = hit.savedAt;
    renderRoster(current);
  } else {
    app.classList.add('loading');
  }
  try {
    const result = await fetchWeekRoster(session, week);
    const now = Date.now();
    cache.save(weekKey(result.weekStart, today), result, now);
    setOffline(false);
    if (requested !== week || isWide() || importing) return; // superseded, wide now, or a sub-page opened
    const same = hit && JSON.stringify(current) === JSON.stringify(result);
    current = result;
    shownSavedAt = now;
    if (same) patchSync();
    else renderRoster(result, !!hit);
  } catch (err) {
    if (handleAuthError(err)) return;
    if (isNetworkError(err) && hit) {
      setOffline(true);
      if (requested === week) patchSync();
      return;
    }
    if (isNetworkError(err)) {
      setOffline(true);
      if (current && requested === week && !importing) {
        // Offline and this week was never loaded here: stay on the shown week.
        offlineNote = '離線中：這一週沒有存在這台裝置上，連上網路後再看。';
        requested = current.weekStart;
        patchSync();
        return;
      }
    }
    showMessage(`<p class="error">載入失敗：${esc((err as Error).message)}</p><button class="primary" data-retry>重試</button>`);
  } finally {
    app.classList.remove('loading');
  }
}

async function boot(): Promise<void> {
  // Coming back from Google sign-in is a fresh page load: the browser must not
  // restore the old scroll position onto the new screen.
  if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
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
    if (session) {
      // A stored session may predate a change of name or rights (e.g. 主管 → 店長).
      const before = JSON.stringify(session.viewer);
      void refreshViewer(session).then(
        (s) => {
          if (!session || s.token !== session.token) return;
          session = s;
          if (JSON.stringify(s.viewer) !== before && !importing) void loadView();
        },
        () => undefined, // offline or signed out: the stored copy stays
      );
    }
  }

  if (!session) return showLogin();
  void syncAppearance(appearanceApi(session)); // the 主管's saved colours / grid lines (cached copy already applied)
  if (getActing()) {
    // Acting survives a reload in this tab: resolve the target again (the server re-checks it).
    try {
      session = await refreshViewer(session);
    } catch {
      session = await stopActing(session);
    }
    updateActingBar();
  }
  return loadView();
}

// ---- 模擬使用者 ----

/** The fixed bar shown on every screen (sub-pages included) while the 主管 acts as someone. */
function updateActingBar(): void {
  let bar = document.querySelector<HTMLDivElement>('#acting-bar');
  const a = getActing();
  document.body.classList.toggle('acting', !!a && !!session);
  if (!a || !session) return void bar?.remove();
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'acting-bar';
    bar.setAttribute('role', 'status');
    document.body.append(bar);
    bar.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('[data-act-stop]')) void endActing();
    });
  }
  bar.innerHTML = `<span>正在以 <b>${esc(a.name)}</b> 身分操作（模擬中不會寄出通知）</span><button data-act-stop>返回我的身分</button>`;
}

/** Leaves the picker and shows the app as `target` sees it (the home screen). */
async function beginActing(s: Session, target: { id: string; name: string }): Promise<void> {
  session = await startActing(s, target);
  importing = false;
  subPageRefresh = null;
  document.body.classList.remove('subpage');
  banners = [];
  current = null;
  shownGrid = null;
  updateActingBar();
  toTop();
  await loadView();
}

async function endActing(): Promise<void> {
  if (!session) return;
  session = await stopActing(session);
  importing = false;
  subPageRefresh = null;
  document.body.classList.remove('subpage');
  banners = [];
  current = null;
  shownGrid = null;
  updateActingBar();
  toTop();
  await loadView();
}

// ---- hidden entry to 模擬使用者: 10 quick taps on the name at the top right ----

function openActAs(): void {
  const real = loadSession();
  if (!real || offline || isOffline()) return;
  openSubPage((done) => showActAsPage(app, actAsApi(real), done, (target) => beginActing(real, target)).refresh);
}

const nameTaps = createTapCounter(() => {
  // The real (stored) session decides, not the one on screen, which is the target's while acting.
  const action = secretTapAction(!!loadSession()?.viewer.isOwner, !!getActing());
  if (action === 'stop-acting') void endActing();
  else if (action === 'open-picker' && !importing) openActAs();
});

document.addEventListener('click', (e) => {
  if ((e.target as HTMLElement).closest('.who')) nameTaps.tap();
});

// ---- events ----

function step(days: number): void {
  if (current) void loadWeek(addDays(current.weekStart, days));
}

app.addEventListener('click', (e) => {
  const t = e.target as HTMLElement;
  if (importing) return; // the import page handles its own clicks
  const tool = shownGrid && session?.viewer.isAdmin ? rosterToolClick(t, gridSource(shownGrid)) : null;
  if (tool) {
    void tool;
    return;
  }
  const opensPage = ['data-leave', 'data-admin-leave', 'data-pre-leave', 'data-admin-roster', 'data-import', 'data-attendance', 'data-admin-attendance', 'data-time-bank', 'data-leave-forms', 'data-admin-leave-forms', 'data-owner-away', 'data-phone-binding', 'data-binding-approval'].some(
    (a) => t.hasAttribute(a),
  );
  if (opensPage && (offline || isOffline())) {
    setOffline(true);
    offlineNote = '離線中：休假登記、加班報名、請假單、出勤異常申請與排班都需要網路，連上後再試。';
    patchSync();
    return;
  }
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
    openSubPage((done) => showAdminLeavePage(app, adminLeaveApi(s), done, false, () => openPreLeave(s)).refresh);
  } else if (t.hasAttribute('data-pre-leave') && session) {
    openPreLeave(session);
  } else if (t.hasAttribute('data-admin-roster') && session) {
    const s = session;
    openSubPage((done) => showAdminRosterPage(app, adminRosterApi(s), done, s.viewer.isOwner, () => openPreLeave(s)).refresh);
  } else if (t.hasAttribute('data-attendance') && session) {
    const s = session;
    openSubPage((done) => showAttendancePage(app, attendanceApi(s), proofApi(s), done, s.viewer.isAdmin).refresh);
  } else if (t.hasAttribute('data-admin-attendance') && session) {
    const s = session;
    openSubPage((done) => showAdminAttendancePage(app, adminAttendanceApi(s), proofApi(s), done, s.viewer.isOwner).refresh);
  } else if (t.hasAttribute('data-leave-forms') && session) {
    const s = session;
    openSubPage((done) => showLeaveFormPage(app, leaveFormApi(s), proofApi(s), done, s.viewer.isAdmin).refresh);
  } else if (t.hasAttribute('data-admin-leave-forms') && session) {
    const s = session;
    openSubPage((done) => showAdminLeaveFormPage(app, adminLeaveFormApi(s), proofApi(s), done, s.viewer.isOwner).refresh);
  } else if (t.hasAttribute('data-time-bank') && session) {
    const s = session;
    const mode = s.viewer.isAdmin ? 'manager' : 'mine';
    openSubPage((done) => showTimeBankPage(app, timeBankApi(s), mode, done).refresh);
  } else if (t.hasAttribute('data-owner-away') && session) {
    const s = session;
    openSubPage((done) => showOwnerAwayPage(app, ownerAwayApi(s), done).refresh);
  } else if (t.hasAttribute('data-appearance') && session) {
    const s = session;
    openSubPage((done) => showAppearancePage(app, appearanceApi(s), done).refresh);
  } else if (t.hasAttribute('data-phone-binding') && session) {
    const s = session;
    openSubPage((done) => showPhoneBindingPage(app, phoneBindingApi(s), done).refresh);
  } else if (t.hasAttribute('data-binding-approval') && session) {
    const s = session;
    openSubPage((done) => showBindingApprovalPage(app, bindingApprovalApi(s), done).refresh);
  } else if (t.hasAttribute('data-stats') && session) {
    const s = session;
    openSubPage((done) => showStatsPage(app, statsLoader(s), done).refresh);
  } else if (t.hasAttribute('data-year-stats') && session) {
    const s = session;
    openSubPage((done) => showYearStatsPage(app, yearStatsLoader(s), s.viewer.isAdmin, done, s.viewer.isOwner ? annualApi(s).set : undefined).refresh);
  } else if (t.hasAttribute('data-import') && session) {
    const s = session;
    openSubPage((done) => {
      showImportPage(app, (payload, dryRun) => importPeriod(s, payload, dryRun), done);
      return null;
    });
  } else if (t.hasAttribute('data-logout')) {
    clearSession();
    session = null;
    updateActingBar();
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

// Coming back to the app (or pull-to-refresh): pick up colours / grid lines the 主管 saved meanwhile.
// Not while a sub-page is open: the 顏色與格線設定 page holds unsaved edits.
let lastAppearanceSync = Date.now();
const resyncAppearance = (force = false) => {
  if (!session || importing || (!force && Date.now() - lastAppearanceSync < 60_000)) return;
  lastAppearanceSync = Date.now();
  void syncAppearance(appearanceApi(session));
};
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') resyncAppearance();
});

// Back online: refresh what is on screen in the background.
window.addEventListener('online', () => {
  setOffline(false);
  patchSync();
  if (session && !importing) void loadView();
});
window.addEventListener('offline', () => {
  setOffline(true);
  patchSync();
});
if (isOffline()) setOffline(true);

installPullToRefresh(async () => {
  if (!session) return;
  if (subPageRefresh) return subPageRefresh();
  resyncAppearance(true);
  if (!importing) return loadView();
});

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  void navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`);
}

void boot();
