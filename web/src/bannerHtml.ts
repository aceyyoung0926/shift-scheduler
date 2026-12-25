// Home-page reminder banners as HTML. Pure (unit tested under Node). A banner that opens a page is a real
// <button data-nav="…"> so the same click handler as the 前往 menu opens it; the whole message is the tap target.

import type { Banner } from '../../src/app/banners';
import { announcementOf } from './announcements';
import type { NavKey } from './navMenu';

const BANNER_NAV: Record<NonNullable<Banner['opens']>, NavKey> = {
  leave: 'leave',
  adminLeave: 'admin-leave',
  adminRoster: 'admin-roster',
  attendance: 'attendance',
  adminAttendance: 'admin-attendance',
  timeBank: 'time-bank',
  adminTimeBank: 'time-bank',
  leaveForms: 'leave-forms',
  adminLeaveForms: 'admin-leave-forms',
  bindingApproval: 'binding-approval',
  issues: 'issues',
  adminIssues: 'admin-issues',
};

export function bannerNavKey(opens: Banner['opens']): NavKey | null {
  return opens ? BANNER_NAV[opens] : null;
}

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** One reminder; `here` = the page on screen (its own entry is marked and leads nowhere). */
export function bannerItemHtml(b: Banner, extra = '', here = '', attrs = ''): string {
  const key = bannerNavKey(b.opens);
  return key
    ? `<button type="button" class="banner ${b.kind}${extra}" data-nav="${key}"${key === here ? ' aria-current="page"' : ''}${attrs}>${escape(b.text)} ›</button>`
    : `<p class="banner ${b.kind}${extra}"${attrs}>${escape(b.text)}</p>`;
}

/**
 * The reminders shown in full at the top of the home page (first time only, see announcements.ts), 手機核准 first.
 * They are part of the page: nothing floats over the roster.
 */
export function bannersHtml(banners: Banner[]): string {
  const sorted = [...banners.filter((b) => b.kind === 'approval'), ...banners.filter((b) => b.kind !== 'approval')];
  const items = sorted.map((b) => bannerItemHtml(b, '', '', ` data-ann="${escape(announcementOf(b).id)}"`)).join('');
  return `<div class="banners-slot" data-banners><div class="banners">${items}</div></div>`;
}
