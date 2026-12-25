// The phone week view: who is off on a day (colleagues). On days whose roster is not published that is all there is. The six-week grid of such a period is drawn by grid.ts. Pure HTML builders, so Vitest can check them.

import type { DayAway, DayRoster, PersonOff, RosterPerson, WeekRoster } from '../../src/app/getWeekRoster';
import { OFF_NAME } from '../../src/domain/shiftOff';
import type { ShiftCode } from '../../src/domain/types';
import { FULL_TAG, isFormKind, leaveName, ROLE_NAME, SPECIAL_TITLE, specialMark } from './rosterCell';

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];
const SHIFT_LABEL: Record<ShiftCode, string> = { early: '早', late: '晚' };

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** 「藥師額滿」「助理額滿」: the roles with no leave place left that day. */
function fullHtml(d: DayRoster): string {
  const full = d.unpublished?.full;
  const roles = (['pharmacist', 'assistant'] as const).filter((r) => full?.[r]);
  return roles.length ? `<div class="day-full">${roles.map((r) => `<span class="full-tag">${ROLE_NAME[r]}${FULL_TAG}</span>`).join('')}</div>` : '';
}

const chip = (p: RosterPerson, kind = ''): string => `<span class="person ${p.role}${p.isMe ? ' me' : ''}">${esc(p.name)}${kind}</span>`;

/** Name and kind of leave, the kind in its colour of the six-week grid. */
function offChip(p: PersonOff): string {
  if (!p.leaveType) return chip(p);
  const cls = isFormKind(p.leaveType) ? 'form' : p.leaveType;
  return chip(p, `<small class="kind lv-${cls}">${esc(leaveName(p.leaveType))}${p.shift ? `（${SHIFT_LABEL[p.shift]}班）` : ''}</small>`);
}

const shiftOffHtml = (away: DayAway): string =>
  (['early', 'late'] as const)
    .filter((s) => away.shiftOff[s].length)
    .map((s) => `<div class="shift"><span class="label rest half">${OFF_NAME[s]}</span><div class="names">${away.shiftOff[s].map((p) => chip(p)).join('')}</div></div>`)
    .join('');

const restHtml = (names: string): string => `<div class="shift"><span class="label rest">休</span><div class="names">${names}</div></div>`;

/** Under the shifts of a published day: who is off ('' = nobody, or an older server). */
export function awayHtml(d: DayRoster): string {
  if (!d.away) return '';
  return `${d.away.leave.length ? restHtml(d.away.leave.map(offChip).join('')) : ''}${shiftOffHtml(d.away)}`;
}

/** Tags after the date of an unpublished day: the special day, and that its roster is not out. */
export function unpublishedTagsHtml(d: DayRoster): string {
  const u = d.unpublished;
  if (!u) return '';
  const sp = u.special;
  const special = sp ? `<span class="tag-sp sp-${sp.kind}">${esc(sp.note.trim() || SPECIAL_TITLE[sp.kind] || specialMark(sp))}</span>` : '';
  return `${special}<span class="tag-tbd">尚未公佈</span>`;
}

/** The body of an unpublished day's card. */
export function unpublishedDayHtml(d: DayRoster): string {
  const u = d.unpublished!;
  return `${fullHtml(d)}${restHtml(u.leave.map(offChip).join('') || '<span class="empty">目前沒有人預排休</span>')}${shiftOffHtml(u)}`;
}

/** 「你本週：…」: the shifts of the published days, and the viewer's own registered leave on the others. */
export function weekSummaryHtml(week: WeekRoster): string {
  if (!week.me) return '';
  const lines: string[] = [];
  if (week.days.some((d) => !d.unpublished)) {
    lines.push(`你本週：${week.me.shifts.map((s) => WEEKDAYS[s.weekday] + SHIFT_LABEL[s.shift]).join(' ') || '沒有排班'}（${week.me.days} 天）`);
  }
  if (week.days.some((d) => d.unpublished)) {
    const mine = week.days.flatMap((d) => {
      const u = d.unpublished;
      const own = u?.leave.find((p) => p.isMe);
      const kinds = own ? [own.leaveType ? leaveName(own.leaveType) : '休'] : (['early', 'late'] as const).filter((s) => u?.shiftOff[s].some((p) => p.isMe)).map((s) => OFF_NAME[s]);
      return kinds.length ? [`${WEEKDAYS[d.weekday]} ${kinds.join('、')}`] : [];
    });
    lines.push(`你本週的預排休：${mine.join('；') || '沒有'}`);
  }
  return `<p class="summary">${lines.join('<br>')}</p>`;
}
