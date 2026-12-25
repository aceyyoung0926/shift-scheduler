import { describe, expect, it } from 'vitest';
import type { Banner } from '../src/app/banners';
import { bannerNavKey, bannersHtml } from '../web/src/bannerHtml';
import { navItems } from '../web/src/navMenu';

const approval: Banner = { kind: 'approval', text: '有 2 筆打卡手機待核准', opens: 'bindingApproval' };

describe('home banners', () => {
  it('the 手機核准 banner is one real button that opens the 手機核准 page', () => {
    const html = bannersHtml([approval]);
    expect(html).toMatch(/<button type="button" class="banner approval" data-nav="binding-approval" data-ann="[^"]+">有 2 筆打卡手機待核准 ›<\/button>/);
  });

  it('手機核准 comes first; nothing is pinned over the page any more', () => {
    const html = bannersHtml([{ kind: 'pending', text: 'x', opens: 'adminLeave' }, approval]);
    expect(html.indexOf('approval')).toBeLessThan(html.indexOf('admin-leave'));
    expect(html).not.toContain('pinned');
    expect(html).toContain('data-nav="admin-leave"');
  });

  it('a banner without a target stays plain text', () => {
    expect(bannersHtml([{ kind: 'upcoming', text: 'hi', opens: null }])).toMatch(/<p class="banner upcoming" data-ann="[^"]+">hi<\/p>/);
  });

  it('escapes the message', () => {
    expect(bannersHtml([{ ...approval, text: '<b>"' }])).toContain('&lt;b&gt;&quot;');
  });

  it('every banner target is a page the 前往 menu knows', () => {
    const owner = { staffId: 's1', isAdmin: true, isOwner: true, approverId: 'a', timeBank: true };
    const keys = new Set(navItems(owner, true).map((i) => i.key));
    const opens: NonNullable<Banner['opens']>[] = ['leave', 'adminLeave', 'adminRoster', 'attendance', 'adminAttendance', 'timeBank', 'adminTimeBank', 'leaveForms', 'adminLeaveForms', 'bindingApproval', 'issues', 'adminIssues'];
    for (const o of opens) expect(keys.has(bannerNavKey(o)!)).toBe(true);
  });
});
