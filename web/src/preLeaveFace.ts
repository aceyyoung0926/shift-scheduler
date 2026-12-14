import type { PreLeaveCell, PreLeaveMark } from '../../src/app/preLeave';
import type { LeaveType, ShiftCode } from '../../src/domain/types';

// Pure helpers of the 預排休 page (no DOM), so Vitest can check them.
// The page draws two grids over the same cells: 早班 on top, 晚班 below.
//  - 休 / 特休 / 年假 are whole-day leave: the same cell shows in both grids.
//  - "only early" (stored as 不排 late) is 早 in the early grid and × (不排) in the late grid;
//    "only late" is the mirror image.
//  - 加班 belongs to one shift: it shows only in that shift's grid.

export const SHIFT_NAME: Record<ShiftCode, string> = { early: '早班', late: '晚班' };
const LEAVE_LABEL: Record<LeaveType, string> = { designated: '休', special: '特', annual: '年' };
const LEAVE_NAME: Record<LeaveType, string> = { designated: '休假', special: '特休', annual: '年假' };
const other = (s: ShiftCode): ShiftCode => (s === 'early' ? 'late' : 'early');

/** Text, class and tooltip of a cell as seen in the grid of `grid`. */
export function cellFace(c: PreLeaveCell | null, grid: ShiftCode): { text: string; cls: string; title: string } {
  if (!c) return { text: '', cls: '', title: '' };
  if (c.kind === 'leave') {
    const pending = c.status === 'pending';
    return {
      text: LEAVE_LABEL[c.type],
      cls: `pl-${c.type}${pending ? ' pl-pending' : ''}`,
      title: `${LEAVE_NAME[c.type]}（整天）${pending ? '（待核准）' : ''}`,
    };
  }
  if (c.kind === 'only') {
    if (c.shift === grid) {
      return { text: c.shift === 'early' ? '早' : '晚', cls: `pl-only pl-${c.shift}`, title: `這天只上${SHIFT_NAME[c.shift]}` };
    }
    return { text: '×', cls: 'pl-blocked', title: `不排${SHIFT_NAME[grid]}（這天只上${SHIFT_NAME[c.shift]}）` };
  }
  if (c.kind === 'overtime') {
    if (c.shift !== grid) return { text: '', cls: '', title: '' };
    return { text: '加', cls: 'pl-overtime', title: `加班（${SHIFT_NAME[c.shift]}）` };
  }
  return { text: '×', cls: 'pl-blocked', title: '早晚班都不排' };
}

/** The mark that goes with a filled cell (to tell whether a menu item is the current one). */
export function markOf(c: PreLeaveCell | null): PreLeaveMark | '' {
  if (!c) return '';
  if (c.kind === 'leave') return c.type;
  if (c.kind === 'only') return c.shift === 'early' ? 'earlyOnly' : 'lateOnly';
  if (c.kind === 'overtime') return c.shift === 'early' ? 'overtimeEarly' : 'overtimeLate';
  return '';
}

/** The cell a mark will show, before the server answers. */
export function optimistic(mark: PreLeaveMark | ''): PreLeaveCell | null {
  if (!mark) return null;
  if (mark === 'designated' || mark === 'special' || mark === 'annual') return { kind: 'leave', id: '', type: mark, status: 'approved' };
  if (mark === 'earlyOnly') return { kind: 'only', shift: 'early' };
  if (mark === 'lateOnly') return { kind: 'only', shift: 'late' };
  return { kind: 'overtime', id: '', shift: mark === 'overtimeEarly' ? 'early' : 'late' };
}

/** The 加班 mark of a grid's shift. */
export const overtimeMark = (grid: ShiftCode): PreLeaveMark => (grid === 'early' ? 'overtimeEarly' : 'overtimeLate');

/** Why 加班 cannot be chosen in this grid for this person and day ('' = it can). */
export function overtimeRefusal(
  person: { name: string; allowedShifts: ShiftCode[] },
  day: { special: { kind: string; note?: string } | null },
  grid: ShiftCode,
): string {
  const closed = closedReason(day, grid);
  if (closed) return closed;
  if (day.special?.kind !== 'overtime') return '這天不是加班日，不能報名加班';
  if (!person.allowedShifts.includes(grid)) return `${person.name} 不能上${SHIFT_NAME[grid]}`;
  return '';
}

/** Why a mark cannot be set ('' = fine); judged on the page without asking the server. */
export function markRefusal(
  person: { name: string; allowedShifts: ShiftCode[] },
  day: { special: { kind: string; note?: string } | null },
  mark: PreLeaveMark | '',
): string {
  if (mark === 'lateOnly' || mark === 'overtimeLate') {
    const closed = closedReason(day, 'late');
    if (closed) return closed;
  }
  if (mark === 'earlyOnly' || mark === 'lateOnly') {
    const keep: ShiftCode = mark === 'earlyOnly' ? 'early' : 'late';
    if (!person.allowedShifts.includes(keep)) return `${person.name} 不能上${SHIFT_NAME[keep]}`;
    if (!person.allowedShifts.includes(other(keep))) return `${person.name} 本來就只上${SHIFT_NAME[keep]}，不用另外標`;
  }
  if (mark === 'overtimeEarly' || mark === 'overtimeLate') {
    return overtimeRefusal(person, day, mark === 'overtimeEarly' ? 'early' : 'late');
  }
  return '';
}

/** Which grid(s) the 預排休 page shows: both stacked, or only one filling the window. */
export type GridMode = 'all' | 'early' | 'late';

/** Reads a stored / dataset value; anything unknown means 全部. */
export const parseGridMode = (raw: string | null | undefined): GridMode => (raw === 'early' || raw === 'late' ? raw : 'all');

const SPECIAL_LABEL = { holiday: '國定假日', earlyOnly: '只開早班', overtime: '加班日' } as const;

/** Short label under a day number (除夕 / 加班日 / 國定假日); '' on a normal day. */
export function specialLabel(day: { special: { kind: keyof typeof SPECIAL_LABEL; note: string } | null }): string {
  const sp = day.special;
  if (!sp) return '';
  if (sp.kind === 'earlyOnly') return sp.note && sp.note.length <= 4 ? sp.note : SPECIAL_LABEL.earlyOnly;
  return SPECIAL_LABEL[sp.kind];
}

/** Why this grid is closed on this day ('' = open): an early-only day (除夕) has no late shift. */
export function closedReason(day: { special: { kind: string; note?: string } | null }, grid: ShiftCode): string {
  if (grid !== 'late' || day.special?.kind !== 'earlyOnly') return '';
  return `${day.special.note || '這天'}只開早班，晚班不開放`;
}

/** Active overtime sign-ups of one shift on one day (for the 1/3 display). */
export function overtimeTaken(people: { cells: (PreLeaveCell | null)[] }[], index: number, shift: ShiftCode): number {
  return people.filter((p) => p.cells[index]?.kind === 'overtime' && (p.cells[index] as { shift: ShiftCode }).shift === shift).length;
}
