import type { PreLeaveCell, PreLeaveMark, PreLeaveOvertime } from '../../src/app/preLeave';
import type { ShiftCode } from '../../src/domain/types';
import { LEAVE_NAME, LEAVE_SHORT } from './leavePalette';

// Pure helpers of the 預排休 page (no DOM), so Vitest can check them.
// The page draws two grids over the same cells: 早班 on top, 晚班 below.
//  - 休 / 特休 / 年假 are whole-day leave: the same cell shows in both grids.
//  - "only early" (stored as 不排 late) is 早 in the early grid and × (不排) in the late grid;
//    "only late" is the mirror image.
//  - 加班 is separate from the cell: one sign-up per shift (both may exist the same day), each shown only in
//    its own grid and removed there; it ignores 可上班別 and the only-one-shift mark.

export const SHIFT_NAME: Record<ShiftCode, string> = { early: '早班', late: '晚班' };
const other = (s: ShiftCode): ShiftCode => (s === 'early' ? 'late' : 'early');

/** Text, class and tooltip of a cell as seen in the grid of `grid`. */
export function cellFace(
  c: PreLeaveCell | null,
  grid: ShiftCode,
  overtime: PreLeaveOvertime | null = null,
): { text: string; cls: string; title: string } {
  if (overtime?.[grid]) {
    const under = c && c.kind !== 'leave' ? `（另標：${cellFace(c, grid).title}）` : '';
    return { text: '加', cls: 'pl-overtime', title: `加班（${SHIFT_NAME[grid]}）${under}` };
  }
  return mainFace(c, grid);
}

function mainFace(c: PreLeaveCell | null, grid: ShiftCode): { text: string; cls: string; title: string } {
  if (!c) return { text: '', cls: '', title: '' };
  if (c.kind === 'leave') {
    const pending = c.status === 'pending';
    // 年假 placed by the auto-scheduler: same colour, a small 自 marker; choosing 年假 in the menu makes it a manual entry.
    const auto = c.auto ? '<small class="pl-automark">自</small>' : '';
    return {
      text: `${LEAVE_SHORT[c.type]}${auto}`,
      cls: `pl-${c.type}${pending ? ' pl-pending' : ''}${c.auto ? ' pl-auto' : ''}`,
      title: `${LEAVE_NAME[c.type]}（整天）${pending ? '（待核准）' : ''}${c.auto ? '（系統自動排；選單選年假可改成手動）' : ''}`,
    };
  }
  if (c.kind === 'only') {
    if (c.shift === grid) {
      return { text: c.shift === 'early' ? '早' : '晚', cls: `pl-only pl-${c.shift}`, title: `這天只上${SHIFT_NAME[c.shift]}` };
    }
    return { text: '×', cls: 'pl-blocked', title: `不排${SHIFT_NAME[grid]}（這天只上${SHIFT_NAME[c.shift]}）` };
  }
  return { text: '×', cls: 'pl-blocked', title: '早晚班都不排' };
}

/** The mark that goes with a filled cell (to tell whether a menu item is the current one). */
export function markOf(c: PreLeaveCell | null): PreLeaveMark | '' {
  if (!c) return '';
  if (c.kind === 'leave') return c.type;
  if (c.kind === 'only') return c.shift === 'early' ? 'earlyOnly' : 'lateOnly';
  return '';
}

/** The cell a mark will show, before the server answers. */
export function optimistic(mark: PreLeaveMark | ''): PreLeaveCell | null {
  if (!mark) return null;
  if (mark === 'designated' || mark === 'special' || mark === 'annual') return { kind: 'leave', id: '', type: mark, status: 'approved' };
  if (mark === 'earlyOnly') return { kind: 'only', shift: 'early' };
  if (mark === 'lateOnly') return { kind: 'only', shift: 'late' };
  return null; // 加班 marks are not cells
}

/** The 加班 mark of a grid's shift. */
export const overtimeMark = (grid: ShiftCode): PreLeaveMark => (grid === 'early' ? 'overtimeEarly' : 'overtimeLate');
/** The mark that removes the 加班 of a grid's shift. */
export const clearOvertimeMark = (grid: ShiftCode): PreLeaveMark => (grid === 'early' ? 'clearOvertimeEarly' : 'clearOvertimeLate');

/** Applies a mark to the overtime sign-ups before the server answers (null when the mark is not about overtime). */
export function optimisticOvertime(now: PreLeaveOvertime | null, mark: PreLeaveMark | ''): PreLeaveOvertime | null | undefined {
  const next = { early: now?.early ?? null, late: now?.late ?? null };
  if (mark === 'overtimeEarly') next.early = now?.early ?? 'pending';
  else if (mark === 'overtimeLate') next.late = now?.late ?? 'pending';
  else if (mark === 'clearOvertimeEarly') next.early = null;
  else if (mark === 'clearOvertimeLate') next.late = null;
  else return undefined; // not an overtime mark: unchanged
  return next.early || next.late ? next : null;
}

/**
 * Why 加班 cannot be chosen in this grid on this day ('' = it can). Only the day decides (an overtime day,
 * not an early-only day's late shift) and a whole-day leave of the person that day; the person's
 * 可上班別 and only-one-shift mark do not matter.
 */
export function overtimeRefusal(
  _person: { name: string },
  day: { special: { kind: string; note?: string } | null },
  grid: ShiftCode,
  cell: PreLeaveCell | null = null,
): string {
  const closed = closedReason(day, grid);
  if (closed) return closed;
  if (day.special?.kind !== 'overtime') return '這天不是加班日，不能報名加班';
  if (cell?.kind === 'leave') return '這天已登記休假，請假和加班同一天不能並存；要加班請先清除休假';
  return '';
}

/** Why a mark cannot be set ('' = fine); judged on the page without asking the server. */
export function markRefusal(
  person: { name: string; allowedShifts: ShiftCode[] },
  day: { special: { kind: string; note?: string } | null },
  mark: PreLeaveMark | '',
  cell: PreLeaveCell | null = null,
  overtime: PreLeaveOvertime | null = null,
): string {
  if (mark === 'lateOnly' || mark === 'overtimeLate') {
    const closed = closedReason(day, 'late');
    if (closed) return closed;
  }
  if ((mark === 'designated' || mark === 'special' || mark === 'annual') && (overtime?.early || overtime?.late)) {
    return '這天已報名加班，請假和加班同一天不能並存；要請假請先取消加班';
  }
  if (mark === 'earlyOnly' || mark === 'lateOnly') {
    const keep: ShiftCode = mark === 'earlyOnly' ? 'early' : 'late';
    if (!person.allowedShifts.includes(keep)) return `${person.name} 不能上${SHIFT_NAME[keep]}`;
    if (!person.allowedShifts.includes(other(keep))) return `${person.name} 本來就只上${SHIFT_NAME[keep]}，不用另外標`;
  }
  if (mark === 'overtimeEarly' || mark === 'overtimeLate') {
    return overtimeRefusal(person, day, mark === 'overtimeEarly' ? 'early' : 'late', cell);
  }
  return '';
}

/** Which grid(s) the 預排休 page shows: both stacked, or only one filling the window. */
export type GridMode = 'all' | 'early' | 'late';

/** Reads a stored / dataset value; anything unknown means 全部. */
export const parseGridMode = (raw: string | null | undefined): GridMode => (raw === 'early' || raw === 'late' ? raw : 'all');

const SPECIAL_LABEL = { holiday: '國定假日', earlyOnly: '只開早班', overtime: '加班日' } as const;

/** Short label under a day number (除夕 / 初一 / 加班日 / 國定假日); '' on a normal day. */
export function specialLabel(day: { special: { kind: keyof typeof SPECIAL_LABEL; note: string } | null }): string {
  const sp = day.special;
  if (!sp) return '';
  if (sp.kind === 'earlyOnly') return sp.note && sp.note.length <= 4 ? sp.note : SPECIAL_LABEL.earlyOnly;
  if (sp.kind === 'overtime') {
    // 說明 naming the day (春節初一) reads 初一; anything else stays the generic 加班日.
    const name = sp.note.trim().replace(/^春節/, '');
    if (/初[一二三四五六七八九十]$/.test(name)) return name;
  }
  return SPECIAL_LABEL[sp.kind];
}

/** Why this grid is closed on this day ('' = open): an early-only day (除夕) has no late shift. */
export function closedReason(day: { special: { kind: string; note?: string } | null }, grid: ShiftCode): string {
  if (grid !== 'late' || day.special?.kind !== 'earlyOnly') return '';
  return `${day.special.note || '這天'}只開早班，晚班不開放`;
}

/** Active overtime sign-ups of one shift on one day (for the 1/3 display). */
export function overtimeTaken(people: { overtime: (PreLeaveOvertime | null)[] }[], index: number, shift: ShiftCode): number {
  return people.filter((p) => !!p.overtime[index]?.[shift]).length;
}

/** The one highlighted line of the grids: a person's row or a date's column (both grids show it). */
export type Highlight = { kind: 'row'; staffId: string } | { kind: 'col'; date: string } | null;

/** Clicking the highlighted header again clears it; any other header replaces it. */
export function toggleHighlight(cur: Highlight, next: NonNullable<Highlight>): Highlight {
  if (cur && cur.kind === next.kind && (cur.kind === 'row' ? cur.staffId === (next as { staffId: string }).staffId : cur.date === (next as { date: string }).date)) return null;
  return next;
}

/** Is this person's row / this date's column the highlighted one? */
export const rowLit = (h: Highlight, staffId: string): boolean => h?.kind === 'row' && h.staffId === staffId;
export const colLit = (h: Highlight, date: string): boolean => h?.kind === 'col' && h.date === date;

/** Interacting with a cell keeps the highlight only when the cell lies in the highlighted row / column. */
export function highlightAfterCellUse(h: Highlight, staffId: string, date: string): Highlight {
  return rowLit(h, staffId) || colLit(h, date) ? h : null;
}

/** The 年假 line of a person's row: 剩 / 已排 / 待系統排 (the owner's wording), plus the over-use note. */
export function annualLine(a: { remaining: number; manual: number; auto: number; toPlace: number; over: boolean }): { text: string; title: string } {
  const placed = a.manual + a.auto;
  const waiting = Math.max(0, a.remaining - placed);
  return {
    text: `剩${a.remaining}・已排${placed}${waiting ? `・待排${waiting}` : ''}`,
    title: `剩餘年假 ${a.remaining} 天；這期已排 ${placed} 天（手動 ${a.manual}、系統自動 ${a.auto}）；還沒排 ${waiting} 天，自動排班會補上（只補「剩餘 − 手動」，系統排的每次重算）${a.over ? `；手動已超過剩餘 ${a.manual - a.remaining} 天` : ''}`,
  };
}

/** What the totals under the title show: sum of 剩餘 / 已排 / 待系統排 over the people on the grid. */
export function annualTotals(people: { annual: { remaining: number; manual: number; auto: number } }[]): { remaining: number; placed: number; waiting: number } {
  return people.reduce(
    (t, { annual: a }) => ({ remaining: t.remaining + a.remaining, placed: t.placed + a.manual + a.auto, waiting: t.waiting + Math.max(0, a.remaining - a.manual - a.auto) }),
    { remaining: 0, placed: 0, waiting: 0 },
  );
}
