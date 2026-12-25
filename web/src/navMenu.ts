// The 「前往」 section of the title-bar ☰ menu: every page entry that used to sit in the footer row at the bottom of the
// home page (休假登記 … 年度統計, 匯入班表, 登出), plus 首頁. Pure functions (unit tested under Node); main.ts decides
// what a click does.

import { KEEP_TITLES } from './titleNames';

export type NavKey =
  | 'home' | 'leave' | 'leave-forms' | 'attendance' | 'time-bank' | 'admin-roster' | 'admin-leave' | 'pre-leave'
  | 'admin-leave-forms' | 'admin-attendance' | 'binding-approval' | 'owner-away' | 'appearance'
  | 'stats' | 'year-stats' | 'import' | 'issues' | 'admin-issues' | 'faq' | 'faq-manager' | 'logout';

export interface NavViewer {
  staffId?: string | null;
  timeBank?: boolean;
  isAdmin: boolean;
  isOwner: boolean;
  approverId?: string | null;
}

export interface NavItem {
  key: NavKey;
  label: string;
  /** Sub-heading inside the section (only when both 我的申請 and 管理功能 exist). */
  group: string;
}

/**
 * Same entries, labels, order and role gating as the old footer row:
 * 我的申請 (colleagues, and the 店長 as a Staff row) → 管理功能 (店長 / 主管) → 統計 (narrow screens) / 年度統計
 * → 匯入班表 (店長 / 主管) → 問題回報, 常見問題 (everyone) → 店長、主管說明 (店長 / 主管) → 登出. 首頁 comes first.
 */
export function navItems(v: NavViewer, wide: boolean): NavItem[] {
  const own: [NavKey, string][] = v.staffId
    ? [['leave', '休假登記'], ['leave-forms', '請假單'], ['attendance', '出勤異常申請']]
    : [];
  if (v.staffId && v.timeBank && !v.isAdmin) own.push(['time-bank', '預存時數']);
  const manage: [NavKey, string][] = v.isAdmin
    ? [
        ['admin-roster', '排班'],
        ['admin-leave', '休假管理'],
        ['pre-leave', '預排休'],
        ['admin-leave-forms', '請假單審核'],
        ['admin-attendance', '出勤異常審核'],
        ['admin-issues', '問題回報處理'],
        ['time-bank', '預存時數'],
        ...(v.approverId ? ([['binding-approval', '手機核准']] as [NavKey, string][]) : []),
        ...(v.isOwner ? ([['owner-away', '主管不在'], ['appearance', '顏色與格線設定']] as [NavKey, string][]) : []),
      ]
    : [];
  const stats: [NavKey, string][] = [...(wide ? [] : ([['stats', '統計']] as [NavKey, string][])), ['year-stats', '年度統計']];
  (manage.length ? manage : own).push(...stats);
  const both = own.length > 0 && manage.length > 0;
  const mk = (list: [NavKey, string][], group: string): NavItem[] => list.map(([key, label]) => ({ key, label, group }));
  return [
    { key: 'home', label: '首頁', group: '' },
    ...mk(own, both ? '我的申請' : ''),
    ...mk(manage, both ? '管理功能' : ''),
    ...(v.isAdmin ? [{ key: 'import' as NavKey, label: '匯入班表', group: '' }] : []),
    { key: 'issues', label: '問題回報', group: '' },
    { key: 'faq', label: '常見問題', group: '' },
    ...(v.isAdmin ? [{ key: 'faq-manager' as NavKey, label: '店長、主管說明', group: '' }] : []),
    { key: 'logout', label: '登出', group: '' },
  ];
}

/** The 「前往」 section: a heading and one menuitem per entry; the page you are on carries aria-current="page". */
export function navSectionHtml(items: NavItem[], current: NavKey | null): string {
  if (!items.length) return '';
  let lastGroup = '';
  const parts = items.map((it) => {
    const head = it.group && it.group !== lastGroup ? `<p class="menu-subhead" role="presentation">${it.group}</p>` : '';
    lastGroup = it.group;
    const here = it.key === current ? ' aria-current="page"' : '';
    const keep = it.key === 'faq-manager' ? ` ${KEEP_TITLES}` : '';
    return `${head}<button type="button" role="menuitem" class="menu-item nav-item${it.key === 'logout' ? ' nav-logout' : ''}" data-nav="${it.key}"${here}${keep}>${it.label}</button>`;
  });
  return `<div class="menu-group menu-nav" role="group" aria-label="前往"><p class="menu-head" role="presentation">前往</p>${parts.join('')}</div>`;
}
