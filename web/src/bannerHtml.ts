// Home-page reminder banners as HTML. Pure (unit tested under Node). A banner that opens a page is a real
// <button data-nav="…"> so the same click handler as the 前往 menu opens it; the whole message is the tap target.

import type { Banner } from '../../src/app/banners';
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
};

export function bannerNavKey(opens: Banner['opens']): NavKey | null {
  return opens ? BANNER_NAV[opens] : null;
}

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * The reminders. 手機核准 is pinned: it sits outside the list, sticks to the top of the
 * screen while the home page scrolls, and stays until the requests are decided. Tapping it opens 手機核准.
 */
export function bannersHtml(banners: Banner[]): string {
  const one = (b: Banner, extra: string): string => {
    const key = bannerNavKey(b.opens);
    return key
      ? `<button type="button" class="banner ${b.kind}${extra}" data-nav="${key}">${escape(b.text)} ›</button>`
      : `<p class="banner ${b.kind}${extra}">${escape(b.text)}</p>`;
  };
  const pinned = banners.filter((b) => b.kind === 'approval').map((b) => one(b, ' pinned')).join('');
  const items = banners.filter((b) => b.kind !== 'approval').map((b) => one(b, '')).join('');
  return `<div class="banners-slot" data-banners>${pinned}<div class="banners">${items}</div></div>`;
}
