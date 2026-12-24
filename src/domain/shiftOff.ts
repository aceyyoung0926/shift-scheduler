import type { IsoDate, ShiftCode, SpecialDayKind } from './types';

// 單班休: a colleague asks not to be put on ONE shift of a day. 休早班 = 不排早班 (may still work the
// late shift) and 休晚班 = 不排晚班. It is stored as a "not this shift" row (Unavailable tab) whose 班別
// is the shift NOT worked, the same row the 預排休 page writes: 休早班 = `lateOnly`, 休晚班 = `earlyOnly`.
// Not leave: it uses neither the 指定休假 allowance nor the daily whole-day leave places.

export const OFF_NAME: Record<ShiftCode, string> = { early: '休早班', late: '休晚班' };
const SHIFT_NAME: Record<ShiftCode, string> = { early: '早班', late: '晚班' };
const md = (date: IsoDate) => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;

/** 休早班 / 休晚班, or 早晚班都不排 when both rows exist (an import; not something a colleague can choose). */
export const offLabel = (off: readonly ShiftCode[]): string => (off.length === 1 ? OFF_NAME[off[0]] : '早晚班都不排');

/**
 * The single-shift choices of a person: both for someone who works both shifts, none for someone who
 * works only one (one choice would leave no shift at all, the other would change nothing).
 */
export const shiftOffOptions = (allowedShifts: readonly ShiftCode[]): ShiftCode[] =>
  allowedShifts.includes('early') && allowedShifts.includes('late') ? ['early', 'late'] : [];

/** One sentence for a person without single-shift choices ('' = they have them). */
export function noShiftOffNote(allowedShifts: readonly ShiftCode[]): string {
  if (shiftOffOptions(allowedShifts).length) return '';
  const only = allowedShifts[0];
  return only ? `你只上${SHIFT_NAME[only]}，沒有休早班、休晚班可選；要休請選全天休。` : '';
}

export interface ShiftOffCase {
  date: IsoDate;
  /** The shift not to be worked. */
  off: ShiftCode;
  allowedShifts: readonly ShiftCode[];
  special: { kind: SpecialDayKind; note: string } | null;
  /** Whole-day leave in effect that day (待核准 included). */
  onLeave: boolean;
  /** Shifts already marked 不排 for the person that day. */
  marked: readonly ShiftCode[];
  /** Signed up for overtime that day. */
  overtime: boolean;
  /** Single-shift days the person has in the period, and the cap. */
  used: number;
  cap: number;
  /** People of the same role already off this shift that day, and the cap. */
  taken: number;
  dayCap: number;
}

export type ShiftOffRefusal = { code: 'FORBIDDEN' | 'INVALID_DATE' | 'ALREADY' | 'INVALID_INPUT' | 'FULL'; message: string };

/** Why a colleague cannot choose this, or null. The server decides with it; the page uses it to say so beforehand. */
export function refuseShiftOff(c: ShiftOffCase): ShiftOffRefusal | null {
  const day = md(c.date);
  const name = OFF_NAME[c.off];
  const no = (code: ShiftOffRefusal['code'], message: string): ShiftOffRefusal => ({ code, message });
  if (!shiftOffOptions(c.allowedShifts).includes(c.off)) return no('FORBIDDEN', noShiftOffNote(c.allowedShifts) || '沒有可上的班別');
  if (c.special?.kind === 'overtime') return no('INVALID_DATE', `${day} 是加班日，沒報名就不會排班，不用選${name}`);
  if (c.special?.kind === 'earlyOnly') {
    return no('INVALID_DATE', c.off === 'early' ? `${day} 只開早班，休早班等於整天休，請選全天休` : `${day} 只開早班，本來就沒有晚班，不用選休晚班`);
  }
  if (c.onLeave) return no('ALREADY', `${day} 已登記全天休；要改成${name}，請先取消全天休`);
  if (c.marked.includes(c.off)) return no('ALREADY', `${day} 已經是${offLabel(c.marked)}了`);
  if (c.marked.length) return no('ALREADY', `${day} 已選${offLabel(c.marked)}，兩班都休等於整天休；請先取消，再選${name}或全天休`);
  if (c.overtime) return no('INVALID_INPUT', `${day} 已報名加班；要選${name}請先取消加班`);
  if (c.used >= c.cap) return no('FULL', `${day} 沒辦法選${name}：休早班、休晚班合計每期最多 ${c.cap} 次，你已用 ${c.used} 次`);
  if (c.taken >= c.dayCap) return no('FULL', `${day} ${name}已額滿（同職務最多 ${c.dayCap} 位）`);
  return null;
}
