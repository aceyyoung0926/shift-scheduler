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
    // 藥師排班 (main action) and 助理排班 (its pair): in the bar, not in the menu
    expect(items(out)).toEqual(['預排休', '補排年假', '移除手排', '發佈', '列印 A4', '列印 A3', '下載圖片']);
    for (const a of ['data-open-pre-leave', 'data-auto', 'data-fill-annual', 'data-publish', 'data-print="A4"', 'data-print="A3"', 'data-png']) expect(out).toContain(a);
    expect(out).not.toContain('roster-tools');
    const bar = out.replace(/<div class="tools-menu[\s\S]*?<\/div><\/div>/, '');
    // 退回上一個版本 stays beside it (disabled: nothing to go back to)
    expect(bar.match(/tool-act/g)).toHaveLength(3);
    expect(bar).toMatch(
      /class="head-primary tool tool-act" data-auto="pharmacist" data-primary [^>]*>藥師<span class="pri-suffix">排班<\/span><\/button><button type="button" class="head-primary tool tool-act" data-auto="assistant" data-primary-pair [^>]*>助理<span class="pri-suffix">排班<\/span><\/button><button type="button" class="head-side tool tool-act" data-restore data-primary-side[^>]*disabled>/,
    );
    expect(bar).toContain('data-back'); // navigation stays
  });

  it('separates 預排休 / 排班操作 / 列印 with simple separators', () => {
    const out = collapseHeaderTools(header(rosterToolsHtml(true, preLeaveToolHtml(true) + scheduleActionsHtml(sched))));
    expect(out.match(/class="menu-sep"/g)).toHaveLength(2);
  });

  it('keeps disabled state, danger and live labels inside the menu', () => {
    const tools = adminLeaveTools({ readOnly: false, hasPreLeave: true, pending: 5, picked: 3, cancelPicked: 0, proxyDays: 0, busy: false });
    const out = collapseHeaderTools(header(pageToolsHtml('休假管理', tools)));
    // 核准 3 is the main action (bar); the rest stay in the menu
    expect(items(out)).toEqual(tools.filter((t) => !t.primary).map((t) => t.label));
    expect(out).toMatch(/class="head-primary tool tool-act" data-approve data-primary>核准 3</);
    const busy = collapseHeaderTools(header(scheduleActionsHtml({ ...sched, busy: true, confirming: 'autoPharmacist' }).replace(/^/, '<div class="roster-tools" role="group" aria-label="x">') + '</div>'));
    // the second tap keeps its red confirm label and the busy lock outside the menu too
    expect(busy).toMatch(/class="head-primary tool tool-act danger" data-auto="pharmacist" data-primary [^>]*disabled>確定<span class="pri-suffix">重排<\/span>？/);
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

  describe('main action next to the name', () => {
    const nav = '<div class="menu-group menu-nav"><button data-nav="pre-leave">預排休</button></div>';

    it('sits immediately left of the name badge, outside the menu, exactly once', () => {
      setUserName('秉中');
      const out = collapseHeaderTools(header(pageToolsHtml('休假登記', [{ attr: 'data-clear', label: '清除' }, { attr: 'data-submit', label: '登記', primary: true }]) + userBadge()), false, nav);
      expect(out.match(/data-submit/g)).toHaveLength(1);
      expect(out).toMatch(/<button type="button" class="head-primary tool tool-act" data-submit data-primary>登記<\/button><span class="who">秉中<\/span>/);
      expect(items(out)).toEqual(['清除']);
      setUserName('');
    });

    it('stays left of the name when 變身 moves into the menu (主管), and right of the title', () => {
      setUserName('秉中');
      setMorphProvider(() => morphLabel(true, false));
      const out = collapseHeaderTools(header(rosterToolsHtml(true, scheduleActionsHtml({ ...sched, hasRoster: false })) + userBadge()), false, nav);
      expect(items(out)).toEqual(['補排年假', '發佈', '列印 A4', '列印 A3', '下載圖片', '變身']);
      const bar = out.replace(/<div class="tools-menu[\s\S]*?<\/div><\/div>/, '');
      expect(bar.indexOf('data-auto')).toBeGreaterThan(bar.indexOf('class="title"'));
      expect(bar).toMatch(/>助理<span class="pri-suffix">排班<\/span><\/button><span class="who">秉中/);
      setMorphProvider(() => null);
      setUserName('');
    });

    it('only the first marked button moves; a later one stays in the menu', () => {
      const out = collapseHeaderTools(header(pageToolsHtml('x', [{ attr: 'data-a', label: 'A', primary: true }, { attr: 'data-b', label: 'B', primary: true }]) + '<span class="who">x</span>'), false, nav);
      expect(items(out)).toEqual(['B']);
      expect(out.match(/head-primary/g)).toHaveLength(1);
    });

    it('works without a name badge or menu (signed out): goes to the end of the bar', () => {
      const out = collapseHeaderTools(header(pageToolsHtml('匯入', [{ attr: 'data-confirm', label: '確認匯入', primary: true }])));
      expect(out).not.toContain('tools-menu');
      expect(out).toMatch(/data-confirm data-primary>確認匯入<\/button><\/header>$/);
      expect(collapseHeaderTools(out)).toBe(out);
    });

    it('no primary button for non-主管 on the 排班 page (店長 / 同事 get no 自動排班)', () => {
      const out = collapseHeaderTools(header(rosterToolsHtml(true, scheduleActionsHtml({ ...sched, canSchedule: false })) + '<span class="who">x</span>'), false, nav);
      expect(out).not.toContain('head-primary');
      expect(out).not.toContain('data-auto');
      const published = collapseHeaderTools(header(rosterToolsHtml(true, scheduleActionsHtml({ ...sched, published: true })) + '<span class="who">x</span>'), false, nav);
      expect(published).not.toContain('head-primary');
    });
  });
});
