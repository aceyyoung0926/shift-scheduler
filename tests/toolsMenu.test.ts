import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { adminLeaveTools } from '../web/src/adminLeavePage';
import { pageToolsHtml, preLeaveToolHtml, rosterToolsHtml, scheduleActionsHtml } from '../web/src/rosterTools';
import { MIN_BAR_HTML, collapseHeaderTools } from '../web/src/toolsMenu';
import { morphLabel, setMorphProvider, setUserName, userBadge } from '../web/src/ui';

const header = (inner: string) => `<header><button class="nav" data-back>✕</button><div class="title"><h1>T</h1></div>${inner}</header>`;
const NAV = '<div class="menu-group menu-nav"><button type="button" role="menuitem" class="menu-item" data-nav="home">首頁</button></div>';
/** What ☰ holds. */
const items = (html: string) => [...html.matchAll(/<button [^>]*role="menuitem"[^>]*>([^<]*)<\/button>/g)].map((m) => m[1]);
/** The page's own actions, in the order they stand in the title bar. */
const tools = (html: string) => {
  const at = html.indexOf('<div class="head-tools"');
  if (at < 0) return [];
  return [...html.slice(at, html.indexOf('</div>', at)).matchAll(/<button\b[^>]*>([\s\S]*?)<\/button>/g)].map((m) => m[1].replace(/<[^>]*>/g, ''));
};
const sched = { canSchedule: true, published: false, hasRoster: true, busy: false, confirming: null, gaps: 0, violations: 0 } as const;

describe('collapseHeaderTools', () => {
  it('☰ is closed by default: hidden panel, aria-expanded=false, one menu button, top-left', () => {
    const out = collapseHeaderTools(header(rosterToolsHtml(true)), false, NAV);
    expect(out).toMatch(/aria-expanded="false"/);
    expect(out).toMatch(/class="menu-panel"[^>]*\shidden>/);
    expect(out.match(/data-menu-toggle/g)).toHaveLength(1);
    expect(out.startsWith('<header><div class="tools-menu">')).toBe(true);
  });

  it('opens when asked to', () => {
    const out = collapseHeaderTools(header(rosterToolsHtml(true)), true, NAV);
    expect(out).toMatch(/aria-expanded="true"/);
    expect(out).not.toMatch(/class="menu-panel"[^>]*\shidden>/);
  });

  it('keeps every action of the page in the bar, none in ☰; the main ones last, next to the name', () => {
    const out = collapseHeaderTools(header(rosterToolsHtml(true, preLeaveToolHtml(true) + scheduleActionsHtml(sched)) + '<span class="who">x</span>'), false, NAV);
    expect(items(out)).toEqual(['首頁']);
    expect(tools(out)).toEqual(['預排休', '補排年假', '移除手排', '發佈', '列印 A4', '列印 A3', '下載圖片', '藥師排班', '助理排班', expect.stringContaining('退回')]);
    for (const a of ['data-fill-annual', 'data-clear-manual', 'data-publish', 'data-print="A4"', 'data-print="A3"', 'data-png', 'data-restore', 'data-auto="pharmacist" data-primary']) expect(out.split(a)).toHaveLength(2);
    expect(out).not.toContain('roster-tools');
    expect(out).toContain('data-back'); // navigation stays
  });

  it('drops 預排休 from the bar only when ☰ has it: that one changes the page', () => {
    const h = header(rosterToolsHtml(true, preLeaveToolHtml(true)));
    expect(tools(collapseHeaderTools(h, false, NAV + '<button data-nav="pre-leave">預排休</button>'))).toEqual(['列印 A4', '列印 A3', '下載圖片']);
    expect(tools(collapseHeaderTools(h, false, NAV))[0]).toBe('預排休');
  });

  it('keeps disabled state, danger and live labels', () => {
    const list = adminLeaveTools({ readOnly: false, hasPreLeave: true, pending: 5, picked: 3, cancelPicked: 0, proxyDays: 0, busy: false });
    const out = collapseHeaderTools(header(pageToolsHtml('休假管理', list)), false, NAV);
    expect(tools(out).sort()).toEqual(list.map((t) => t.label).sort());
    expect(out).toMatch(/class="head-primary tool tool-act" data-approve data-primary>核准 3</);
    const busy = collapseHeaderTools(header('<div class="roster-tools" role="group" aria-label="x">' + scheduleActionsHtml({ ...sched, busy: true, confirming: 'autoPharmacist' }) + '</div>'));
    expect(busy).toMatch(/class="head-primary tool tool-act danger" data-auto="pharmacist" data-primary [^>]*disabled>確定重排？/);
    expect(busy).toMatch(/data-publish[^>]*disabled/);
  });

  it('signed out and without actions the bar stays as it is', () => {
    const plain = header('<span class="who">小明</span>');
    expect(collapseHeaderTools(plain)).toBe(plain);
    const empty = header(pageToolsHtml('x', [null, false]));
    expect(collapseHeaderTools(empty)).toBe(empty);
  });

  it('is idempotent, with and without a menu', () => {
    for (const nav of ['', NAV]) {
      const once = collapseHeaderTools(header(rosterToolsHtml(true)), false, nav);
      expect(collapseHeaderTools(once, false, nav)).toBe(once);
    }
  });

  it('every page gets exactly one 重新整理, right of the name and outside ☰', () => {
    for (const inner of ['', '<span class="who">小明</span>', rosterToolsHtml(true) + '<span class="who">小明</span>']) {
      const out = collapseHeaderTools(header(inner), false, NAV);
      expect(out.match(/data-refresh/g)).toHaveLength(1);
      if (inner) expect(out).toMatch(/<span class="who">小明<\/span><button type="button" class="refresh-btn"/);
      expect(items(out)).toEqual(['首頁']);
    }
    expect(collapseHeaderTools(MIN_BAR_HTML, false, NAV)).toContain('data-refresh'); // error / loading screens too
    expect(collapseHeaderTools(header('<span class="who">小明</span>'))).not.toContain('data-refresh'); // signed out
  });

  it('puts 變身 / 還原 in ☰ (主管 only), label follows the acting state', () => {
    setUserName('王主管');
    setMorphProvider(() => morphLabel(true, false));
    let out = collapseHeaderTools(header(rosterToolsHtml(true) + userBadge()), false, NAV);
    expect(items(out)).toEqual(['首頁', '變身']);
    expect(tools(out)).toEqual(['列印 A4', '列印 A3', '下載圖片']);
    expect(out).toContain('class="who"'); // the name badge stays in the bar
    setMorphProvider(() => morphLabel(true, true));
    out = collapseHeaderTools(header(rosterToolsHtml(true) + userBadge()), false, NAV);
    expect(items(out)).toEqual(['首頁', '還原']);
    expect(out).toContain('menu-item morph on');
    setMorphProvider(() => morphLabel(false, false));
    expect(items(collapseHeaderTools(header(userBadge()), false, NAV))).toEqual(['首頁']);
    setMorphProvider(() => null);
    setUserName('');
  });

  it('the main action sits immediately left of the name, exactly once', () => {
    const out = collapseHeaderTools(header(pageToolsHtml('休假登記', [{ attr: 'data-clear', label: '清除' }, { attr: 'data-submit', label: '登記', primary: true }]) + '<span class="who">x</span>'), false, NAV);
    expect(out.match(/data-submit/g)).toHaveLength(1);
    expect(tools(out)).toEqual(['清除', '登記']);
    expect(out).toMatch(/data-submit data-primary>登記<\/button><\/span><\/div><span class="who">x/);
  });

  it('a second marked button is an ordinary one', () => {
    const out = collapseHeaderTools(header(pageToolsHtml('x', [{ attr: 'data-a', label: 'A', primary: true }, { attr: 'data-b', label: 'B', primary: true }]) + '<span class="who">x</span>'), false, NAV);
    expect(tools(out)).toEqual(['B', 'A']);
    expect(out.match(/head-primary/g)).toHaveLength(1);
  });

  it('no 自動排班 in the bar for 店長 / 同事, nor once published', () => {
    for (const s of [{ ...sched, canSchedule: false }, { ...sched, published: true }]) {
      expect(collapseHeaderTools(header(rosterToolsHtml(true, scheduleActionsHtml(s))), false, NAV)).not.toContain('head-primary');
    }
  });
});

describe('title bar styles', () => {
  const css = readFileSync('web/src/style.css', 'utf8');
  it('the actions wrap (all visible at once) instead of scrolling sideways or hiding', () => {
    const rules = css.split('\n').filter((l) => /^\s*(\.head-tools|\.refresh-btn)[^{]*\{/.test(l) && !l.includes('.wide-only'));
    expect(rules.find((l) => l.startsWith('.head-tools, .head-main {'))).toContain('flex-wrap: wrap');
    for (const l of rules) expect(l).not.toMatch(/overflow|display: none|nowrap;? *flex-wrap/);
  });
  it('what sticks or floats under the bar follows its real height', () => {
    for (const sel of ['.pending-pill', '#refresh-toast']) {
      expect(css.split('\n').find((l) => l.startsWith(`${sel} {`))).toContain('top: calc(var(--head-h');
    }
    expect(css.split('\n').find((l) => l.startsWith('.ann-panel {'))).toContain('top: calc(100% + 6px)'); // hangs on the bar itself
  });
});
