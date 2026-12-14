import { describe, expect, it } from 'vitest';
import { adminLeaveTools } from '../web/src/adminLeavePage';
import { pageToolsHtml, preLeaveToolHtml, rosterToolsHtml, scheduleActionsHtml } from '../web/src/rosterTools';
import { collapseHeaderTools } from '../web/src/toolsMenu';
import { morphLabel, setMorphProvider, setUserName, userBadge } from '../web/src/ui';

const header = (inner: string) => `<header><button class="nav" data-back>✕</button><div class="title"><h1>T</h1></div>${inner}</header>`;
const items = (html: string) => [...html.matchAll(/<button role="menuitem"[^>]*>([^<]*)<\/button>/g)].map((m) => m[1]);
const sched = { canSchedule: true, published: false, hasRoster: true, busy: false, confirming: null, gaps: 0, violations: 0 } as const;

describe('collapseHeaderTools', () => {
  it('is closed by default: hidden panel, aria-expanded=false, one menu button', () => {
    const out = collapseHeaderTools(header(rosterToolsHtml(true)));
    expect(out).toMatch(/aria-expanded="false"/);
    expect(out).toMatch(/class="menu-panel"[^>]*\shidden>/);
    expect(out.match(/data-menu-toggle/g)).toHaveLength(1);
    expect(out).toContain('選單');
    // the menu button is the first thing in the title bar (top-left)
    expect(out.startsWith('<header><div class="tools-menu">')).toBe(true);
  });

  it('opens when asked to', () => {
    const out = collapseHeaderTools(header(rosterToolsHtml(true)), true);
    expect(out).toMatch(/aria-expanded="true"/);
    expect(out).not.toMatch(/class="menu-panel"[^>]*\shidden>/);
  });

  it('keeps every action in the same order with its attributes, and leaves no stray button in the bar', () => {
    const out = collapseHeaderTools(header(rosterToolsHtml(true, preLeaveToolHtml(true) + scheduleActionsHtml(sched))));
    expect(items(out)).toEqual(['預排休', '重新自動排班', '補排年假', '發佈', '列印 A4', '列印 A3', '下載圖片']);
    for (const a of ['data-open-pre-leave', 'data-auto', 'data-fill-annual', 'data-publish', 'data-print="A4"', 'data-print="A3"', 'data-png']) expect(out).toContain(a);
    expect(out).not.toContain('roster-tools');
    const bar = out.replace(/<div class="tools-menu[\s\S]*?<\/div><\/div>/, '');
    expect(bar).not.toContain('tool-act');
    expect(bar).toContain('data-back'); // navigation stays
  });

  it('separates 預排休 / 排班操作 / 列印 with simple separators', () => {
    const out = collapseHeaderTools(header(rosterToolsHtml(true, preLeaveToolHtml(true) + scheduleActionsHtml(sched))));
    expect(out.match(/class="menu-sep"/g)).toHaveLength(2);
  });

  it('keeps disabled state, danger and live labels inside the menu', () => {
    const tools = adminLeaveTools({ readOnly: false, hasPreLeave: true, pending: 5, picked: 3, cancelPicked: 0, proxyDays: 0, busy: false });
    const out = collapseHeaderTools(header(pageToolsHtml('休假管理', tools)));
    expect(items(out)).toEqual(tools.map((t) => t.label));
    expect(items(out).some((l) => /核准 3/.test(l))).toBe(true);
    const busy = collapseHeaderTools(header(scheduleActionsHtml({ ...sched, busy: true, confirming: 'auto' }).replace(/^/, '<div class="roster-tools" role="group" aria-label="x">') + '</div>'));
    expect(busy).toMatch(/class="menu-item tool tool-act danger" data-auto[^>]*>確定重排？/);
    expect(busy).toMatch(/data-publish[^>]*disabled/);
  });

  it('has no menu when the page has no actions', () => {
    const plain = header('<span class="who">小明</span>');
    expect(collapseHeaderTools(plain)).toBe(plain);
    const empty = header(pageToolsHtml('x', [null, false]));
    expect(collapseHeaderTools(empty)).toBe(empty);
    expect(collapseHeaderTools(empty)).not.toContain('data-menu-toggle');
  });

  it('is idempotent', () => {
    const once = collapseHeaderTools(header(rosterToolsHtml(true)));
    expect(collapseHeaderTools(once)).toBe(once);
  });

  it('puts 變身 / 還原 in the menu (主管 only), label follows the acting state', () => {
    setUserName('王主管');
    setMorphProvider(() => morphLabel(true, false));
    let out = collapseHeaderTools(header(rosterToolsHtml(true) + userBadge()));
    expect(items(out)).toEqual(['列印 A4', '列印 A3', '下載圖片', '變身']);
    expect(out).toContain('data-morph');
    expect(out).toContain('class="who"'); // the name badge stays in the bar

    setMorphProvider(() => morphLabel(true, true));
    out = collapseHeaderTools(header(rosterToolsHtml(true) + userBadge()));
    expect(items(out)).toEqual(['列印 A4', '列印 A3', '下載圖片', '還原']);
    expect(out).toContain('menu-item morph on');

    // a page with no other action still gets the menu for 變身
    setMorphProvider(() => morphLabel(true, false));
    expect(items(collapseHeaderTools(header(userBadge())))).toEqual(['變身']);

    // 店長 / 員工: no 變身, so no menu on a page without actions
    setMorphProvider(() => morphLabel(false, false));
    const plain = header(userBadge());
    expect(collapseHeaderTools(plain)).toBe(plain);
    setMorphProvider(() => null);
    setUserName('');
  });
});
