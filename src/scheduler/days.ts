import { weekdayIndex } from '../domain/dates';
import type { IsoDate, Role, ShiftCode, SpecialDay } from '../domain/types';
import type { DayType, Headcount, Requirements, WeekdayName } from './types';

export function dayTypeOf(date: IsoDate): DayType {
  const wd = weekdayIndex(date);
  return wd === 5 ? 'saturday' : wd === 6 ? 'sunday' : 'weekday';
}

/** Monday … Friday in weekdayIndex order (0 = Monday). */
export const WEEKDAY_NAMES: readonly WeekdayName[] = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'];

/**
 * The plain (no special day) headcount of one shift and role on a date: a Monday–Friday's own row when
 * the Requirements tab has one (週一…週五), else its day type (平日 / 週六 / 週日).
 */
export function baseNeedOn(requirements: Requirements, date: IsoDate, shift: ShiftCode, role: Role): Headcount {
  const name = WEEKDAY_NAMES[weekdayIndex(date)];
  const own = name ? requirements.days?.[name]?.[shift]?.[role] : undefined;
  return own ?? requirements[dayTypeOf(date)][shift][role];
}

export interface SlotNeed extends Headcount {
  /** Most people of the role the scheduler may put on the shift. */
  cap: number;
}

/**
 * Headcount for one shift and role on a date, special days applied (plan §3.4):
 * - holiday: the minimum of its weekday/weekend type, and no more;
 * - early only: the early shift at its minimum, no late shift;
 * - overtime: no requirement at all (only sign-ups work it, never a gap).
 */
export function needOn(
  requirements: Requirements,
  special: SpecialDay | undefined,
  date: IsoDate,
  shift: ShiftCode,
  role: Role,
): SlotNeed {
  const base = baseNeedOn(requirements, date, shift, role);
  switch (special?.kind) {
    case 'holiday':
      return { min: base.min, ideal: base.min, cap: base.min };
    case 'earlyOnly':
      return shift === 'early' ? { min: base.min, ideal: base.min, cap: base.min } : { min: 0, ideal: 0, cap: 0 };
    case 'overtime':
      return { min: 0, ideal: 0, cap: 0 };
    default:
      return { ...base, cap: Infinity };
  }
}

/** Weekend days that count for weekend fairness: holidays and overtime days do not (plan §3.6). */
export function countsAsWeekend(special: SpecialDay | undefined, date: IsoDate): boolean {
  return weekdayIndex(date) >= 5 && special?.kind !== 'holiday' && special?.kind !== 'overtime';
}

/** Per-role headcount of one shift on one day. */
export interface RoleCounts {
  pharmacist: number;
  assistant: number;
}

/** Per-role ceiling; null = no ceiling (an overtime day is worked by sign-ups only, so it is never "over"). */
export interface RoleCaps {
  pharmacist: number | null;
  assistant: number | null;
  /** 晚班人數上限 / 週末早／晚班人數上限: most people of both roles together on this shift (absent / null = none). */
  total?: number | null;
}

/** The total-people ceilings (Rules), as plain numbers. Weekend ones apply on calendar Saturday / Sunday only. */
export interface TotalCaps {
  late?: number | null;
  weekendEarly?: number | null;
  weekendLate?: number | null;
}

/**
 * Most people (both roles, sign-ups included) on one shift of one day, or null for none. Calendar Saturday / Sunday
 * use the weekend caps (the weekend late cap replaces the 晚班人數上限); every other day, special or not, only the
 * late cap applies to the late shift.
 */
export function totalCapOn(caps: TotalCaps, date: IsoDate, shift: ShiftCode): number | null {
  if (weekdayIndex(date) >= 5) {
    const weekend = (shift === 'early' ? caps.weekendEarly : caps.weekendLate ?? caps.late) ?? null;
    return weekend || null;
  }
  return (shift === 'late' ? caps.late : null) || null;
}

/** The ceiling of `needOn` as data that survives JSON: Infinity and the sign-up-only overtime day become null. */
export function capsOn(
  requirements: Requirements,
  special: SpecialDay | undefined,
  date: IsoDate,
  shift: ShiftCode,
  totalCaps?: number | TotalCaps | null,
): RoleCaps {
  const cap = (role: Role) => {
    const c = needOn(requirements, special, date, shift, role).cap;
    return special?.kind === 'overtime' || !Number.isFinite(c) ? null : c;
  };
  const roles = { pharmacist: cap('pharmacist'), assistant: cap('assistant') };
  const caps: TotalCaps = typeof totalCaps === 'number' ? { late: totalCaps } : totalCaps ?? {};
  const total = totalCapOn(caps, date, shift);
  return total ? { ...roles, total } : roles;
}

/**
 * Whether a day's headcount is abnormal, by the same rules that make the red 缺口 (`gapsOf`) and the
 * special-day limits (`needOn`): 'short' = a role is below its minimum (with `min` unknown: a shift
 * that has people but no pharmacist); 'over' = a role is above its ceiling (a holiday takes no more
 * than its minimum, an early-only day has no late shift) or a late shift has more people in total than
 * the 晚班人數上限. Null = normal, show the total only.
 */
export function countFlag(count: RoleCounts, min: RoleCounts | null | undefined, max: RoleCaps | null | undefined): 'short' | 'over' | null {
  const short = min ? count.pharmacist < min.pharmacist || count.assistant < min.assistant : count.pharmacist === 0 && count.assistant > 0;
  if (short) return 'short';
  if (!max) return null;
  if (max.pharmacist !== null && count.pharmacist > max.pharmacist) return 'over';
  if (max.assistant !== null && count.assistant > max.assistant) return 'over';
  if (max.total != null && count.pharmacist + count.assistant > max.total) return 'over';
  return null;
}
