import './style.css';
import './paletteBoot'; // the leave palette's CSS (web/src/leavePalette.ts)
import { addDays, mondayOf } from '../../src/domain/dates';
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
  bindingApprovalApi,
  issueApi,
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
import { holidayNoteHtml } from './holidayNote';
import { loadWeekHolidays, weekNoteDays } from './weekHolidays';
import { gridSource, preLeaveToolHtml, preLeaveToolsHtml, rosterToolClick, rosterToolsHtml, setPageCtrlPrint } from './rosterTools';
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
import { canDragRoster } from './rosterMove';
import { showAdminAttendancePage, showAttendancePage } from './attendancePage';
import { showTimeBankPage } from './timeBankPage';
import { showOwnerAwayPage } from './ownerAwayPage';
import { ownerAwayDayHtml } from './ownerAwayTag';
import { showActAsPage } from './actAsPage';
import { showAppearancePage } from './appearancePage';
import { syncAppearance } from './appearanceStore';
import { showBindingApprovalPage } from './bindingApprovalPage';
import { showAdminIssuePage, showIssuePage } from './issuePage';
import { readDevice } from './deviceSummary';
import { showAdminLeaveFormPage, showLeaveFormPage } from './leaveFormPage';
import { installPullToRefresh } from './pullRefresh';
import { askBeforeRefresh, clearRefreshUi, refreshToast, setRefreshBusy, type PageHandle } from './refreshPage';
import { dropCoLink, keepCoLink, pendingCoLink } from './mailLink';
import { NO_MEMORY, ROUTE_KEY, canOpen, isComingBack, ownerKey, parseRoute, routeToRestore, type PageKey, type PageMemory, type ViewState } from './routeMemory';
import { installToolsMenu, setNavProvider } from './toolsMenu';
import { installThemeToggle } from './theme';
import { Announcements, installAnnouncements, type PageNotes } from './announcements';
import { bannersHtml as bannersHtmlFor } from './bannerHtml';
import { navItems, navSectionHtml, type NavKey } from './navMenu';
import { actingBarHtml, morphLabel, setMorphProvider, setUserName, toTop, userBadge } from './ui';
import { setTitleNames } from './titleNames';
import { freshenWeek, gridKey, gridKeysFor, lastUpdatedText, oldUnpublishedNote, shouldRecheck, weekKey } from './offline';
import { awayHtml, unpublishedDayHtml, unpublishedTagsHtml, weekSummaryHtml } from './unpublishedView';
import type { PeriodGrid } from '../../src/app/getPeriodGrid';

/** 常見問題: a document of its own (web/public/faq/index.html), also offline (sw.js). */
const FAQ_URL = `${import.meta.env.BASE_URL}faq/index.html`;
/** 店長、主管說明: the same kind of document for the 店長 and the 主管, only in their menu. */
const MANAGER_FAQ_URL = `${import.meta.env.BASE_URL}faq/manager/index.html`;
const faqLinkHtml = `<a class="help-link" href="${FAQ_URL}">常見問題（怎麼登入、怎麼打卡）</a>`;

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];

const app = document.querySelector<HTMLDivElement>('#app')!;
installToolsMenu(app);
installThemeToggle(app); // ☀︎ / ☾ next to the name (after the menu, which rewrites title bars)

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
/** Which page the 前往 menu marks as current ('home' = the roster view). */
let pageKey: PageKey = 'home';
/** Reminder banners for the top of the home page (fetched alongside each view). */
const announcements = new Announcements(() => localStorage);
const announcementUi = installAnnouncements(app, announcements, () => pageKey);
/** The open sub-page: how to refresh it and what it has not saved (null = the home screen). */
let subPage: PageHandle | null = null;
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

const bannersHtml = (): string => bannersHtmlFor(announcements.inFull());

/** Signed out, or about to see the app as someone else. */
function dropAnnouncements(): void {
  announcements.setOwner('');
  announcementUi.refresh();
}

/** For a sub-page drawn into `el` whose own messages are announcements too, as long as it is open. */
const pageNotesFor = (el: HTMLElement): PageNotes => ({
  show: (scope, notes) => {
    if (!importing || !app.contains(el)) return []; // left meanwhile: a late answer must not bring them back
    announcements.setNotes(scope, notes);
    return announcements.notesInFull();
  },
  settle: () => announcements.settle(),
});

/** Re-fetches the banners and patches them into the current view. */
async function loadBanners(): Promise<void> {
  if (!session) return;
  const owner = routeOwner();
  announcements.setOwner(owner);
  try {
    const list = await fetchBanners(session);
    if (!session || routeOwner() !== owner) return; // 變身 / 還原 / 登出 meanwhile: these are someone else's
    announcements.setList(list);
  } catch {
    return; // a reminder is not worth an error message
  }
  announcementUi.refresh();
  const slot = app.querySelector('[data-banners]');
  if (slot) slot.outerHTML = bannersHtml();
  // They came after the week jumped to today's card: back up, unless the reader has already moved.
  if (slot && atToday && announcements.hasNews()) toTop();
  atToday = false;
}

/** The week view has just put today's card at the top by itself, and nobody has touched the page since. */
let atToday = false;
for (const type of ['pointerdown', 'touchstart', 'wheel', 'keydown']) {
  window.addEventListener(type, () => (atToday = false), { capture: true, passive: true });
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
  const why = offlineNote || (offline ? oldUnpublishedNote(shownUnpublished(), Date.now()) : '');
  const note = why ? `<p class="offline-note">${esc(why)}</p>` : '';
  return `<div data-sync><p class="sync${offline ? ' off' : ''}">${text}</p>${note}</div>`;
}

/** What the home screen on view says about an unpublished roster (undefined = published). */
const shownUnpublished = () => (isWide() ? shownGrid?.unpublished : current?.unpublished);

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
  forgetRoute(); // whoever signs in next starts at home
  current = null;
  showMessage(`
    <h1 class="brand">藥局排班</h1>
    ${notice ? `<p class="notice">${esc(notice)}</p>` : ''}
    <button class="primary" data-login>用 Google 帳號登入</button>
    ${faqLinkHtml}
    <p class="fine">只會取得你的 email，用來確認你在同事名單上。<br>
    <a href="${import.meta.env.BASE_URL}privacy.html">隱私權政策</a></p>`);
}

function showNotOnList(email: string): void {
  forgetRoute();
  current = null;
  showMessage(`
    <h1 class="brand">藥局排班</h1>
    <p class="notice">${email ? `<strong>${esc(email)}</strong> ` : ''}不在同事名單上。<br>請找店長把這個 Google 帳號加進名單。</p>
    <button class="primary" data-login>換一個帳號登入</button>
    ${faqLinkHtml}`);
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

/** Completes the 國定假日 note under the week in the background; without a connection it stays as it is. */
async function updateWeekHolidays(s: Session, week: WeekRoster, force = false): Promise<void> {
  const cache = rosterCache(s);
  const alive = () => session?.token === s.token && session.viewer.email === s.viewer.email; // not signed out, not 變身
  try {
    await loadWeekHolidays(week, cache, (id) => fetchPeriodGrid(s, id), Date.now, alive, force);
  } catch {
    return;
  }
  const slot = app.querySelector<HTMLElement>('[data-week-holidays]');
  if (slot && alive() && current === week) slot.innerHTML = holidayNoteHtml(weekNoteDays(week, cache));
}

function renderRoster(week: WeekRoster, keepScroll = false): void {
  const summary = weekSummaryHtml(week);

  const days = week.days
    .map(
      (d) => `
      <section class="day${d.isToday ? ' today' : ''}${d.weekday >= 5 ? ' weekend' : ''}" data-date="${d.date}">
        <h2>${mmdd(d.date)}（${WEEKDAYS[d.weekday]}）${d.isToday ? '<span class="badge">今天</span>' : ''}${unpublishedTagsHtml(d)}</h2>${ownerAwayDayHtml(d.ownerAway)}
        ${
          d.hidden
            ? '<p class="fine">這天的班表不開放查看</p>'
            : d.unpublished
              ? unpublishedDayHtml(d)
              : `<div class="shift"><span class="label early">早</span><div class="names">${people(d.early)}</div></div>
        <div class="shift"><span class="label late">晚</span><div class="names">${people(d.late)}</div></div>${awayHtml(d)}`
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
      ${preLeaveToolsHtml(!!session?.viewer.isAdmin)}
      ${userBadge()}
      <button class="nav" data-step="7" aria-label="下一週">▶</button>
    </header>
    ${isDemo ? '<p class="demo">示範資料（假名）</p>' : ''}
    ${syncHtml()}
    ${bannersHtml()}
    ${week.notice ? `<p class="week-notice">${esc(week.notice)}</p>` : ''}
    ${summary}
    <main>${days}</main>
    <div data-week-holidays>${session ? holidayNoteHtml(weekNoteDays(week, rosterCache(session))) : ''}</div>`;

  if (keepScroll) {
    // Background refresh of what is already on screen: leave the scroll alone.
  } else if (isThisWeek && !announcements.hasNews()) {
    // User (2026-12-11): arriving on this week always puts today's card in view.
    // (2026-12-24: except when an announcement above it has not been seen yet; that one time it starts at the top.)
    // Repeated on the next frame for the same iOS reason as toTop().
    const pin = () => app.querySelector('.day.today')?.scrollIntoView({ block: 'start' });
    pin();
    requestAnimationFrame(pin);
    atToday = true;
  } else {
    toTop();
  }
}

/** The 預排休 grid (店長 and 主管 both edit it); also reachable from the 排班 and 休假管理 pages. */
function openPreLeave(s: Session, view: ViewState = {}): void {
  openSubPage((el, done, mem) => showPreLeavePage(el, preLeaveApi(s), done, false, mem), 'pre-leave', view);
}

// ---- where this tab is (routeMemory.ts): a browser reload comes back here ----

const routeOwner = (): string => ownerKey(loadSession()?.viewer.email ?? '', getActing()?.id);

function saveRoute(page: PageKey, view: ViewState): void {
  try {
    sessionStorage.setItem(ROUTE_KEY, JSON.stringify({ owner: routeOwner(), page, view }));
  } catch {
    // storage blocked: a reload then starts at home, as before
  }
}

function forgetRoute(): void {
  try {
    sessionStorage.removeItem(ROUTE_KEY);
  } catch {
    // nothing stored then
  }
}

/** The home screen's place: the week (phones) and the period (wide), nothing for the current ones. */
function saveHomeRoute(): void {
  if (importing || !session) return;
  const week = requested && requested !== mondayOf(taipeiToday()) ? requested : undefined;
  saveRoute('home', { week, period: gridPeriod });
}

/** Back to the home screen's state (the caller draws it). */
function leaveSubPage(): void {
  importing = false;
  pageKey = 'home';
  subPage = null;
  announcements.clearNotes();
  stopRefresh();
  document.body.classList.remove('subpage');
}

/**
 * Opens a full-screen sub-page (leave registration, import) at the top. The
 * roster view leaves the window scrolled down (today pinned to the top), so
 * without this the new page would open on blank space.
 *
 * Every page draws into an element of its own: an answer that arrives after the page was left can no longer
 * draw over the page that is open by then. `view` = the period / tab to come back to after a browser reload.
 */
function openSubPage(show: (el: HTMLElement, done: () => void, mem: PageMemory) => PageHandle, key: PageKey, view: ViewState = {}): void {
  importing = true;
  pageKey = key;
  announcements.settle();
  announcements.clearNotes();
  announcementUi.close();
  stopRefresh();
  document.body.classList.add('subpage');
  setPageCtrlPrint(null); // the page below sets its own Ctrl+P sheet if it shows a roster
  const el = document.createElement('div');
  el.className = 'page';
  app.classList.remove('loading');
  app.replaceChildren(el);
  toTop();
  const isOpen = () => importing && app.contains(el);
  saveRoute(key, view);
  const mem: PageMemory = { ...NO_MEMORY, initial: view, save: (v) => isOpen() && saveRoute(key, v) };
  subPage = show(
    el,
    () => {
      leaveSubPage();
      saveHomeRoute();
      toTop();
      void loadView();
    },
    mem,
  );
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
  dropAnnouncements();
  return true;
}

/** Shows whichever view fits the screen. */
function loadView(): Promise<void> {
  document.body.classList.toggle('wide', isWide());
  const view = isWide() ? loadGrid(gridPeriod) : loadWeek(current?.weekStart ?? requested);
  return Promise.all([view, loadBanners()]).then(() => undefined);
}

/** Reads the home screen's data again: same week / period, same scroll position. Rejects when it could not. */
async function refreshHome(): Promise<void> {
  if (!session) return;
  const s = session;
  const cache = rosterCache(s);
  resyncAppearance(true);
  try {
    if (isWide()) {
      const asked = gridPeriod;
      const [grid] = await Promise.all([fetchPeriodGrid(s, asked), loadBanners()]);
      for (const k of gridKeysFor(asked, grid)) cache.save(k, grid, Date.now());
      setOffline(false);
      if (gridPeriod !== asked || !isWide() || importing) return;
      shownSavedAt = Date.now();
      renderGrid(grid, true);
    } else {
      const asked = current?.weekStart ?? requested;
      const chosen = requested;
      const [week] = await Promise.all([fetchWeekRoster(s, asked), loadBanners()]);
      cache.save(weekKey(week.weekStart, taipeiToday()), week, Date.now());
      setOffline(false);
      if (requested !== chosen || isWide() || importing) return;
      current = week;
      shownSavedAt = Date.now();
      renderRoster(week, true);
      void updateWeekHolidays(s, week, true);
    }
  } catch (err) {
    if (!importing && handleAuthError(err)) return;
    if (isNetworkError(err)) {
      setOffline(true);
      patchSync();
    }
    throw err;
  }
}

// ---- 重新整理 (title bar button, and pulling the page down) ----

/** The running refresh; another page opening, or leaving, makes its result irrelevant. */
let refreshRun: object | null = null;

function stopRefresh(): void {
  refreshRun = null;
  setRefreshBusy(false);
  clearRefreshUi();
}

/** Reads only the page on screen again and stays on it. Unsaved changes it would lose are asked about first. */
async function refreshPage(force = false): Promise<void> {
  if (!session || refreshRun) return;
  const page = subPage;
  const loses = force ? '' : page?.refreshLoses?.();
  if (loses) return askBeforeRefresh(loses, () => void refreshPage(true));
  const run = {};
  refreshRun = run;
  announcements.settle();
  if (page) void loadBanners(); // the home screen reads them itself
  const focused = document.activeElement?.hasAttribute('data-refresh');
  clearRefreshUi();
  setRefreshBusy(true);
  let text: string | null | void = null;
  let failed = '';
  try {
    text = await (page ? page.refresh() : refreshHome());
  } catch (err) {
    failed = (err as Error).message || '不明原因';
  }
  if (refreshRun !== run) return; // another page is open by now
  refreshRun = null;
  setRefreshBusy(false);
  if (focused) document.querySelector<HTMLElement>('[data-refresh]')?.focus({ preventScroll: true });
  if (!session) return; // signed out meanwhile
  if (failed) refreshToast(`重新整理失敗：${failed}（畫面還是之前的內容）`, 'error');
  else if (text !== null) refreshToast(text ?? '已更新');
}

document.addEventListener('click', (e) => {
  if ((e.target as HTMLElement).closest('[data-refresh]')) void refreshPage();
});

// F5 / closing the tab with something not sent yet: the browser asks (the 排班 page has its own check).
window.addEventListener('beforeunload', (e) => {
  if (!session || !subPage?.unsaved?.()) return;
  e.preventDefault();
  e.returnValue = '';
});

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
  app.innerHTML = syncHtml() + bannersHtml() + gridHtml(grid, tools ? rosterToolsHtml(true, preLeaveToolHtml(true)) : '', taipeiToday()) + statsTableHtml(grid);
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
  saveHomeRoute();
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
      if (periodId) return loadGrid(undefined); // that period is gone (e.g. remembered from before a reload)
      // No published period yet: the title-bar menu (no bottom row any more) still offers 匯入班表 to the 主管.
      app.innerHTML = `${bannersHtml()}<div class="center"><p>目前還沒有公佈的班表。</p></div>`;
      return;
    }
    if (isNetworkError(err)) {
      setOffline(true);
      if (shownGrid && gridPeriod === periodId && app.querySelector('.grid')) {
        // Offline and this period was never loaded here: stay on the shown one.
        offlineNote = '離線中：這一期沒有存在這台裝置上，連上網路後再看。';
        gridPeriod = shownGrid.period.id;
        saveHomeRoute();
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
  saveHomeRoute();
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
    void updateWeekHolidays(session, result);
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
        saveHomeRoute();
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
  keepCoLink();
  if (isDemo) {
    // No Google in the demo: "sign in" as the fictional colleague from ?me=.
    session = await login(demoEmail());
    return start();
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
    if (session && !getActing()) {
      // A stored session may predate a change of name or rights (e.g. 主管 → 店長).
      const before = JSON.stringify(session.viewer);
      void refreshViewer(session).then(
        (s) => {
          if (!session || s.token !== session.token) return;
          session = s;
          if (JSON.stringify(s.viewer) === before) return;
          if (!importing) void loadView();
          // The rights changed and the page that is open (e.g. restored after a reload) is no longer theirs.
          else if (!mayOpen(pageKey, s)) closeSubPage();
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
  if (pendingCoLink() && redirect.kind === 'none' && !getActing()) {
    // From a mail with an old sign-in: ask for a new one now instead of failing on 休假登記.
    showMessage('<p>讀取中…</p>');
    try {
      session = await refreshViewer(session);
    } catch (err) {
      if (handleAuthError(err)) return;
    }
  }
  return start();
}

const mayOpen = (page: PageKey, s: Session): boolean =>
  canOpen(page, s.viewer, isWide(), !!loadSession()?.viewer.isOwner && !getActing());

/** The first screen: where this tab was before a reload when that still applies, else home. */
async function start(): Promise<void> {
  if (!session) return;
  const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
  let raw: string | null = null;
  try {
    raw = sessionStorage.getItem(ROUTE_KEY);
  } catch {
    // storage blocked: home
  }
  const link = pendingCoLink();
  if (link && !mayOpen('leave', session)) dropCoLink(); // e.g. the 店長 account: nobody asks it
  const linked = link && mayOpen('leave', session) ? { page: 'leave' as const, view: { co: link } as ViewState } : null;
  const back = linked ?? routeToRestore(parseRoute(raw), {
    owner: routeOwner(),
    comingBack: isComingBack(nav?.type, (document as { wasDiscarded?: boolean }).wasDiscarded, document.referrer),
    viewer: session.viewer,
    wide: isWide(),
    canActAs: mayOpen('act-as', session),
  });
  if (!back) return loadView();
  if (back.page === 'home') {
    requested = back.view.week;
    gridPeriod = back.view.period;
    return loadView();
  }
  document.body.classList.toggle('wide', isWide());
  setUserName(session.viewer.name);
  setTitleNames(session.viewer.titles);
  if (needsNetwork(back.page) && isOffline()) {
    await loadView();
    offlineNote = OFFLINE_PAGE_NOTE;
    return patchSync();
  }
  void loadBanners();
  openPage(back.page, session, back.view);
}

// ---- 模擬使用者 ----

/** The fixed bar shown on every screen (sub-pages included) while the 主管 acts as someone. */
function updateActingBar(): void {
  let bar = document.querySelector<HTMLDivElement>('#acting-bar');
  const a = getActing();
  document.body.classList.toggle('acting', !!a && !!session);
  const height = (px: number) => document.documentElement.style.setProperty('--acting-h', `${px}px`);
  if (!a || !session) {
    height(0);
    return void bar?.remove();
  }
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'acting-bar';
    bar.setAttribute('role', 'status');
    document.body.append(bar);
    // The text wraps on a phone: follow the real height (the observer's last call, on removal, says 0).
    const el = bar;
    new ResizeObserver(() => height(el.offsetHeight)).observe(el);
  }
  bar.innerHTML = actingBarHtml(a.name);
  height(bar.offsetHeight);
}

/** Leaves the picker and shows the app as `target` sees it (the home screen). */
async function beginActing(s: Session, target: { id: string; name: string }): Promise<void> {
  session = await startActing(s, target);
  leaveSubPage();
  dropAnnouncements();
  current = null;
  requested = undefined;
  shownGrid = null;
  updateActingBar();
  toTop();
  await loadView();
}

async function endActing(): Promise<void> {
  if (!session) return;
  session = await stopActing(session);
  leaveSubPage();
  dropAnnouncements();
  current = null;
  requested = undefined;
  shownGrid = null;
  updateActingBar();
  toTop();
  await loadView();
}

// ---- 變身 / 還原 button (header, 主管 only) ----

function openActAs(): void {
  const real = loadSession();
  if (!real || offline || isOffline()) return;
  openSubPage((el, done) => showActAsPage(el, actAsApi(real), done, (target) => beginActing(real, target)), 'act-as');
}

// The real (stored) session decides, not the one on screen, which is the target's while acting.
setMorphProvider(() => morphLabel(!!loadSession()?.viewer.isOwner, !!getActing()));

document.addEventListener('click', (e) => {
  if (!(e.target as HTMLElement).closest('[data-morph]')) return;
  if (getActing()) void endActing();
  else if (!importing) openActAs();
});

// ---- events ----

// ---- 前往 menu (replaces the bottom button row) ----

const OFFLINE_PAGE_NOTE = '離線中：休假登記、加班報名、請假單、出勤異常申請、問題回報與排班都需要網路，連上後再試。';
/** Pages that need the network to open (the same set the old bottom row refused while offline). */
const ONLINE_ONLY: ReadonlySet<PageKey> = new Set<PageKey>([
  'leave', 'admin-leave', 'pre-leave', 'admin-roster', 'import', 'attendance', 'admin-attendance', 'time-bank',
  'leave-forms', 'admin-leave-forms', 'owner-away', 'binding-approval', 'issues', 'admin-issues', 'act-as',
]);
const needsNetwork = (page: PageKey): boolean => ONLINE_ONLY.has(page);

setNavProvider(() => (session ? navSectionHtml(navItems(session.viewer, isWide()), pageKey === 'act-as' ? null : importing ? pageKey : 'home') : ''));

function logout(): void {
  clearSession();
  forgetRoute();
  session = null;
  dropAnnouncements();
  updateActingBar();
  // A sub-page keeps its own listeners on #app: start clean instead of leaving them behind.
  if (importing) location.reload();
  else showLogin();
}

/** Opens the page a 前往 entry points to (the page already open is closed first); `view` = its remembered place. */
function openPage(key: PageKey, s: Session, view: ViewState = {}): void {
  switch (key) {
    case 'leave':
      return openSubPage((el, done, mem) => {
        const shown = () => {
          dropCoLink();
          mem.save({});
        };
        return showLeavePage(el, leaveApi(s), done, view.co, shown);
      }, key);
    case 'admin-leave': return openSubPage((el, done) => showAdminLeavePage(el, adminLeaveApi(s), done, false, () => openPreLeave(s)), key);
    case 'pre-leave': return openPreLeave(s, view);
    case 'admin-roster':
      return openSubPage(
        (el, done, mem) => showAdminRosterPage(el, adminRosterApi(s), done, s.viewer.isOwner, () => openPreLeave(s), canDragRoster(s.viewer), mem, pageNotesFor(el)),
        key,
        view,
      );
    case 'attendance': return openSubPage((el, done) => showAttendancePage(el, attendanceApi(s), proofApi(s), done, s.viewer.isAdmin), key);
    case 'admin-attendance':
      return openSubPage((el, done, mem) => showAdminAttendancePage(el, adminAttendanceApi(s), proofApi(s), done, s.viewer.isOwner, mem), key, view);
    case 'leave-forms': return openSubPage((el, done) => showLeaveFormPage(el, leaveFormApi(s), proofApi(s), done, s.viewer.isAdmin), key);
    case 'admin-leave-forms':
      return openSubPage((el, done, mem) => showAdminLeaveFormPage(el, adminLeaveFormApi(s), proofApi(s), done, s.viewer.isOwner, mem), key, view);
    case 'time-bank':
      return openSubPage((el, done, mem) => showTimeBankPage(el, timeBankApi(s), s.viewer.isAdmin ? 'manager' : 'mine', done, mem), key, view);
    case 'owner-away': return openSubPage((el, done) => showOwnerAwayPage(el, ownerAwayApi(s), done), key);
    case 'appearance': return openSubPage((el, done) => showAppearancePage(el, appearanceApi(s), done), key);
    case 'binding-approval': return openSubPage((el, done, mem) => showBindingApprovalPage(el, bindingApprovalApi(s), done, mem), key, view);
    case 'issues': {
      // view.from = the page they came from, part of the report (kept over a browser reload).
      const about = { from: view.from ?? '', device: readDevice() };
      return openSubPage((el, done) => showIssuePage(el, issueApi(s), done, about, () => void loadBanners()), key, view);
    }
    case 'admin-issues': return openSubPage((el, done) => showAdminIssuePage(el, issueApi(s), done, () => void loadBanners()), key);
    case 'stats': return openSubPage((el, done, mem) => showStatsPage(el, statsLoader(s), done, mem), key, view);
    case 'year-stats':
      return openSubPage(
        (el, done, mem) => showYearStatsPage(el, yearStatsLoader(s), s.viewer.isAdmin, done, s.viewer.isOwner ? annualApi(s).set : undefined, mem),
        key,
        view,
      );
    case 'import': return openSubPage((el, done) => showImportPage(el, (payload, dryRun) => importPeriod(s, payload, dryRun), done), key);
    case 'act-as': return openActAs();
    default:
  }
}

/**
 * Closes the open sub-page through its own 返回 handler (so it removes its listeners and honours any
 * unsaved-changes check). False when the page stayed open.
 */
function closeSubPage(): boolean {
  if (!importing) return true;
  const back = document.createElement('button');
  back.setAttribute('data-back', '');
  back.hidden = true;
  (app.querySelector(':scope > .page') ?? app).append(back);
  back.click();
  back.remove();
  return !importing;
}

document.addEventListener('click', (e) => {
  const item = (e.target as HTMLElement).closest<HTMLElement>('[data-nav]');
  const key = item?.dataset.nav as NavKey | undefined;
  if (!item || !key || !session) return;
  if (item.getAttribute('aria-current') === 'page') return; // already here
  if (key === 'logout') return logout();
  // Same tab, page left open: the browser's back returns to it (and asks first when something is not sent yet).
  if (key === 'faq') return location.assign(FAQ_URL);
  if (key === 'faq-manager') return location.assign(MANAGER_FAQ_URL);
  if (needsNetwork(key) && (offline || isOffline())) {
    setOffline(true);
    offlineNote = OFFLINE_PAGE_NOTE;
    if (importing) return; // the page on screen shows its own offline bar
    patchSync();
    return;
  }
  const s = session;
  const from = key === 'issues' ? navItems(s.viewer, isWide()).find((i) => i.key === (importing ? pageKey : 'home'))?.label : undefined;
  if (!closeSubPage()) return;
  if (key !== 'home') openPage(key, s, from ? { from } : {});
});

function step(days: number): void {
  announcements.settle();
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
  if (t.hasAttribute('data-open-pre-leave') && (offline || isOffline())) {
    setOffline(true);
    offlineNote = OFFLINE_PAGE_NOTE;
    patchSync();
    return;
  }
  if (t.dataset.step) step(Number(t.dataset.step));
  else if (t.hasAttribute('data-today')) {
    announcements.settle();
    void loadWeek(undefined);
  } else if (t.dataset.period) {
    announcements.settle();
    void loadGrid(t.dataset.period);
  }
  else if (t.hasAttribute('data-retry')) void (isWide() ? loadGrid(gridPeriod) : loadWeek(requested));
  else if (t.hasAttribute('data-login')) startGoogleLogin();
  else if (t.hasAttribute('data-open-pre-leave') && session) openPreLeave(session);
  else if (t.hasAttribute('data-logout')) logout();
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

// An unpublished period on screen must not outlive the publishing: look again when the app comes back to the
// front, and from the due time on while it stays open.
let recheckedAt = 0;
function recheckUnpublished(reopened: boolean): void {
  if (!session || importing || refreshRun || isOffline() || document.visibilityState !== 'visible') return;
  const now = Date.now();
  if (!shouldRecheck(shownUnpublished(), shownSavedAt ?? 0, recheckedAt, now, reopened)) return;
  recheckedAt = now;
  void refreshHome().catch(() => undefined); // the status line says so when there is no network
}
document.addEventListener('visibilitychange', () => recheckUnpublished(true));
setInterval(() => recheckUnpublished(false), 60_000);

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

// Pulling the page down does exactly what the title bar's button does.
installPullToRefresh(() => refreshPage());

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  void navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`);
}

void boot();
