import { weekdayIndex } from '../domain/dates';
import type { IsoDate, Role, ShiftCode, SpecialDay } from '../domain/types';
import type { DayType, Headcount, Requirements } from './types';

export function dayTypeOf(date: IsoDate): DayType {
  const wd = weekdayIndex(date);
  return wd === 5 ? 'saturday' : wd === 6 ? 'sunday' : 'weekday';
}

export interface SlotNeed extends Headcount {
  /** Most people of the role the scheduler may put on the shift. */
  cap: number;
}

/**
 * Headcount for one shift and role on a date, special days applied (plan §3.4):
 * - holiday: the minimum of its weekday/weekend type, and no more;
 * - early only: the early shift at its minimum, no late shift;
 * - overtime: the sign-up quota (anyone short of it is a gap).
 */
export function needOn(
  requirements: Requirements,
  special: SpecialDay | undefined,
  date: IsoDate,
  shift: ShiftCode,
  role: Role,
): SlotNeed {
  const base = requirements[dayTypeOf(date)][shift][role];
  switch (special?.kind) {
    case 'holiday':
      return { min: base.min, ideal: base.min, cap: base.min };
    case 'earlyOnly':
      return shift === 'early' ? { min: base.min, ideal: base.min, cap: base.min } : { min: 0, ideal: 0, cap: 0 };
    case 'overtime': {
      const quota = special.overtimeQuota[role];
      return { min: quota, ideal: quota, cap: quota };
    }
    default:
      return { ...base, cap: Infinity };
  }
}

/** Weekend days that count for weekend fairness: holidays and overtime days do not (plan §3.6). */
export function countsAsWeekend(special: SpecialDay | undefined, date: IsoDate): boolean {
  return weekdayIndex(date) >= 5 && special?.kind !== 'holiday' && special?.kind !== 'overtime';
}
