import { addDays, datesFrom, mondayOf, weekdayIndex } from '../domain/dates';
import type { IsoDate, LeaveStatus, LeaveType, ShiftCode, Staff } from '../domain/types';
import type { Assignment, DayType, HardRule, SchedulerInput } from './types';

export function dayTypeOf(date: IsoDate): DayType {
  const wd = weekdayIndex(date);
  return wd === 5 ? 'saturday' : wd === 6 ? 'sunday' : 'weekday';
}

/** Leave that keeps someone off the roster for the whole day. */
const EFFECTIVE_LEAVE: readonly LeaveStatus[] = ['active', 'approved'];

/**
 * Mutable working roster plus the hard-rule checks. Used by both the scheduler
 * (to decide) and the checker (to validate any roster, e.g. a manual edit).
 */
export class RosterState {
  readonly dates: IsoDate[];
  readonly staffById: Map<string, Staff>;
  private readonly leave = new Map<string, LeaveType>(); // date/staffId -> kind
  private readonly unavailable = new Set<string>(); // date/staffId/shift
  /** staffId -> date -> shift, including history days. */
  private readonly worked = new Map<string, Map<IsoDate, ShiftCode>>();

  constructor(readonly input: SchedulerInput) {
    this.dates = datesFrom(input.startDate, input.days);
    this.staffById = new Map(input.staff.map((s) => [s.id, s]));
    for (const l of input.leaves) {
      if (EFFECTIVE_LEAVE.includes(l.status)) this.leave.set(`${l.date}/${l.staffId}`, l.type);
    }
    for (const u of input.unavailability) this.unavailable.add(`${u.date}/${u.staffId}/${u.shift}`);
    for (const h of input.history) {
      if (h.date < input.startDate) this.mark(h.staffId, h.date, h.shift);
    }
  }

  private mark(staffId: string, date: IsoDate, shift: ShiftCode): void {
    if (!this.worked.has(staffId)) this.worked.set(staffId, new Map());
    this.worked.get(staffId)!.set(date, shift);
  }

  leaveOn(staffId: string, date: IsoDate): LeaveType | undefined {
    return this.leave.get(`${date}/${staffId}`);
  }

  isEmployed(staffId: string, date: IsoDate): boolean {
    const s = this.staffById.get(staffId);
    return !!s && (!s.startDate || date >= s.startDate) && (!s.endDate || date <= s.endDate);
  }

  /** Could this person work at all on `date` (ignoring week and streak limits)? */
  isAvailableDay(staffId: string, date: IsoDate): boolean {
    const s = this.staffById.get(staffId);
    if (!s || !this.isEmployed(staffId, date) || this.leave.has(`${date}/${staffId}`)) return false;
    return s.allowedShifts.some((sh) => !this.unavailable.has(`${date}/${staffId}/${sh}`));
  }

  shiftOn(staffId: string, date: IsoDate): ShiftCode | undefined {
    return this.worked.get(staffId)?.get(date);
  }

  assign(a: Assignment): void {
    this.mark(a.staffId, a.date, a.shift);
  }

  unassign(a: Assignment): void {
    this.worked.get(a.staffId)?.delete(a.date);
  }

  /** Days worked in the Monday–Sunday week containing `date`. */
  daysInWeek(staffId: string, date: IsoDate): number {
    const days = this.worked.get(staffId);
    if (!days) return 0;
    const monday = mondayOf(date);
    let n = 0;
    for (let i = 0; i < 7; i++) if (days.has(addDays(monday, i))) n++;
    return n;
  }

  /** Length of the working streak that would include `date` if they worked it. */
  streakThrough(staffId: string, date: IsoDate): number {
    const days = this.worked.get(staffId);
    if (!days) return 1;
    let n = 1;
    for (let d = addDays(date, -1); days.has(d); d = addDays(d, -1)) n++;
    for (let d = addDays(date, 1); days.has(d); d = addDays(d, 1)) n++;
    return n;
  }

  /** Days in a row worked right before `date`. */
  streakBefore(staffId: string, date: IsoDate): number {
    const days = this.worked.get(staffId);
    let n = 0;
    for (let d = addDays(date, -1); days?.has(d); d = addDays(d, -1)) n++;
    return n;
  }

  /** Hard rules that would block giving `staffId` this shift on `date`. */
  blockers(staffId: string, date: IsoDate, shift: ShiftCode): HardRule[] {
    const s = this.staffById.get(staffId);
    if (!s) return ['unknownStaff'];
    const out: HardRule[] = [];
    if (!this.isEmployed(staffId, date)) out.push('notEmployed');
    if (!s.allowedShifts.includes(shift)) out.push('shiftNotAllowed');
    if (this.leave.has(`${date}/${staffId}`)) out.push('onLeave');
    if (this.unavailable.has(`${date}/${staffId}/${shift}`)) out.push('shiftUnavailable');
    const already = this.shiftOn(staffId, date);
    if (already) out.push('twoShiftsInADay');
    const weekAfter = this.daysInWeek(staffId, date) + (already ? 0 : 1);
    if (weekAfter > this.input.rules.maxDaysPerWeek) out.push('tooManyDaysInWeek');
    if (this.streakThrough(staffId, date) > this.input.rules.maxConsecutiveDays) {
      out.push('tooManyConsecutiveDays');
    }
    return out;
  }

  canAssign(staffId: string, date: IsoDate, shift: ShiftCode): boolean {
    return this.blockers(staffId, date, shift).length === 0;
  }
}
