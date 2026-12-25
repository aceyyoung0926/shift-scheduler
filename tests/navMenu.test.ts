import { describe, expect, it } from 'vitest';
import { navItems, navSectionHtml, type NavViewer } from '../web/src/navMenu';
import { MIN_BAR_HTML, collapseHeaderTools } from '../web/src/toolsMenu';
import { pageToolsHtml, preLeaveToolHtml, rosterToolsHtml } from '../web/src/rosterTools';

const staff: NavViewer = { staffId: 's1', timeBank: false, isAdmin: false, isOwner: false };
const manager: NavViewer = { staffId: 's2', isAdmin: true, isOwner: false, approverId: null };
const owner: NavViewer = { staffId: null, isAdmin: true, isOwner: true, approverId: 'a1' };

const labels = (v: NavViewer, wide = true) => navItems(v, wide).map((i) => i.label);
const header = (inner = '') => `<header><button class="nav" data-back>✕</button><div class="title"><h1>T</h1></div>${inner}</header>`;
const navOf = (v: NavViewer, current: Parameters<typeof navSectionHtml>[1] = 'home', wide = true) => navSectionHtml(navItems(v, wide), current);
const menuItems = (html: string) => [...html.matchAll(/<button [^>]*role="menuitem"[^>]*>([^<]*)<\/button>/g)].map((m) => m[1]);

describe('前往 entries per role (same labels, order and gating as the old bottom row)', () => {
  it('員工: own requests, 年度統計, 登出; no management pages, no 匯入班表', () => {
    expect(labels(staff)).toEqual(['首頁', '休假登記', '請假單', '出勤異常申請', '年度統計', '問題回報', '常見問題', '登出']);
  });

  it('員工 with 預存時數 gets that entry after 出勤異常申請', () => {
    expect(labels({ ...staff, timeBank: true })).toEqual(['首頁', '休假登記', '請假單', '出勤異常申請', '預存時數', '年度統計', '問題回報', '常見問題', '登出']);
  });

  it('portrait phones add 統計 before 年度統計 (wide screens show it under the grid)', () => {
    expect(labels(staff, false)).toEqual(['首頁', '休假登記', '請假單', '出勤異常申請', '統計', '年度統計', '問題回報', '常見問題', '登出']);
  });

  it('店長 (also a Staff row): both groups with headings, 匯入班表 and 登出 at the end', () => {
    expect(labels(manager)).toEqual([
      '首頁', '休假登記', '請假單', '出勤異常申請',
      '排班', '休假管理', '預排休', '請假單審核', '出勤異常審核', '問題回報處理', '預存時數', '年度統計',
      '匯入班表', '問題回報', '常見問題', '店長、主管說明', '登出',
    ]);
    const groups = navItems(manager, true).map((i) => i.group);
    expect(groups).toContain('我的申請');
    expect(groups).toContain('管理功能');
  });

  it('主管 (no Staff row): management pages only, plus 主管不在 / 顏色與格線設定 / 手機核准', () => {
    expect(labels(owner)).toEqual([
      '首頁', '排班', '休假管理', '預排休', '請假單審核', '出勤異常審核', '問題回報處理', '預存時數', '手機核准', '主管不在', '顏色與格線設定', '年度統計',
      '匯入班表', '問題回報', '常見問題', '店長、主管說明', '登出',
    ]);
    expect(navItems(owner, true).every((i) => i.group === '')).toBe(true); // one group: no sub-headings
  });

  it('every role can reach 首頁 and 登出, and no entry is listed twice', () => {
    for (const v of [staff, manager, owner]) for (const wide of [true, false]) {
      const keys = navItems(v, wide).map((i) => i.key);
      expect(keys[0]).toBe('home');
      expect(keys.at(-1)).toBe('logout');
      expect(new Set(keys).size).toBe(keys.length);
    }
  });
});

describe('前往 section markup', () => {
  it('marks the current page with aria-current and nothing else', () => {
    const html = navOf(manager, 'admin-roster');
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
    expect(html).toMatch(/data-nav="admin-roster" aria-current="page">排班</);
  });

  it('home is current on the roster view; no entry is current on pages outside the list', () => {
    expect(navOf(staff, 'home')).toMatch(/data-nav="home" aria-current="page">首頁</);
    expect(navOf(staff, null)).not.toContain('aria-current');
  });

  it('entries are menuitems carrying only data-nav (no page-specific attribute a sub-page could mistake for its own)', () => {
    const html = navOf(manager);
    expect(html).not.toMatch(/data-(leave|import|logout|pre-leave|admin-roster)\b/);
    expect(menuItems(html)).toEqual(labels(manager).filter(Boolean));
  });
});

describe('☰ = 前往 section only; page actions stay in the bar', () => {
  const actions = rosterToolsHtml(true, preLeaveToolHtml(true));

  it('lists the pages top-left and none of the page actions', () => {
    const out = collapseHeaderTools(header(actions), false, navOf(manager));
    expect(out.startsWith('<header><div class="tools-menu">')).toBe(true); // top-left
    expect(menuItems(out)).toEqual(labels(manager));
    expect(out).not.toContain('class="menu-sep"');
    expect(out.indexOf('data-print="A4"')).toBeGreaterThan(out.indexOf('class="title"'));
  });

  it('is present on a page with no actions at all, with no separator', () => {
    const out = collapseHeaderTools(header(), false, navOf(staff));
    expect(out).toContain('data-menu-toggle');
    expect(out).toContain('data-nav="logout"');
    expect(out).not.toContain('class="menu-sep"');
  });

  it('is closed by default and stays idempotent', () => {
    const out = collapseHeaderTools(header(), false, navOf(staff));
    expect(out).toMatch(/aria-expanded="false"/);
    expect(out).toMatch(/class="menu-panel"[^>]*\shidden>/);
    expect(collapseHeaderTools(out, false, navOf(staff))).toBe(out);
  });

  it('does not list 預排休 twice (the 前往 entry replaces the page action of the same name)', () => {
    const out = collapseHeaderTools(header(actions), false, navOf(manager));
    expect(menuItems(out).filter((l) => l === '預排休')).toHaveLength(1);
    expect(out).not.toContain('data-open-pre-leave');
    // other actions are untouched
    expect(out).toContain('data-print="A4"');
  });

  it('keeps the page action 預排休 when the viewer has no 預排休 entry', () => {
    const out = collapseHeaderTools(header(actions), false, navOf(staff));
    expect(out).toContain('data-open-pre-leave');
  });

  it('no label appears twice anywhere in the menu, for any role', () => {
    for (const v of [staff, manager, owner]) {
      const out = collapseHeaderTools(header(actions + pageToolsHtml('x', [{ attr: 'data-x', label: '動作' }])), false, navOf(v));
      const l = menuItems(out);
      expect(new Set(l).size).toBe(l.length);
    }
  });

  it('the fallback title bar for pages without one carries a menu once collapsed', () => {
    const out = collapseHeaderTools(MIN_BAR_HTML, false, navOf(staff));
    expect(out).toContain('data-menu-toggle');
    expect(out).toContain('藥局排班');
    expect(menuItems(out)).toContain('登出');
    expect(menuItems(out)).toContain('首頁');
  });
});
