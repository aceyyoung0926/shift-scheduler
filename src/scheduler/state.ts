import { addDays, datesFrom, mondayOf } from '../domain/dates';
import type { IsoDate, LeaveStatus, LeaveType, Role, ShiftCode, SpecialDay, Staff } from '../domain/types';
import { needOn, type SlotNeed } from './days';
import type { Assignment, HardRule, SchedulerInput } from './types';

export { dayTypeOf } from './days';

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
  readonly specialByDate: Map<IsoDate, SpecialDay>;
  private readonly signedUp = new Set<string>(); // date/staffId/shift
  private readonly needs = new Map<string, SlotNeed>(); // date/shift/role

  constructor(readonly input: SchedulerInput) {
    this.dates = datesFrom(input.startDate, input.days);
    this.staffById = new Map(input.staff.map((s) => [s.id, s]));
    for (const l of input.leaves) {
      if (EFFECTIVE_LEAVE.includes(l.status)) this.leave.set(`${l.date}/${l.staffId}`, l.type);
    }
    for (const u of input.unavailability) this.unavailable.add(`${u.date}/${u.staffId}/${u.shift}`);
    this.specialByDate = new Map((input.specialDays ?? []).map((d) => [d.date, d]));
    for (const o of input.overtime ?? []) this.signedUp.add(`${o.date}/${o.staffId}/${o.shift}`);
    for (const h of input.history) {
      if (h.date < input.startDate) this.mark(h.staffId, h.date, h.shift);
    }
  }

  private mark(staffId: string, date: IsoDate, shift: ShiftCode): void {
    if (!this.worked.has(staffId)) this.worked.set(staffId, new Map());
    this.worked.get(staffId)!.set(date, shift);
  }

  /** Headcount of a shift and role on a date, special days applied. */
  need(date: IsoDate, shift: ShiftCode, role: Role): SlotNeed {
    const k = `${date}/${shift}/${role}`;
    let n = this.needs.get(k);
    if (!n) {
      n = needOn(this.input.requirements, this.specialByDate.get(date), date, shift, role);
      this.needs.set(k, n);
    }
    return n;
  }

  /** 晚班人數上限 (Infinity when the input sets none). */
  get lateCap(): number {
    return this.input.rules.lateShiftCap ?? Infinity;
  }

  /** Did the person sign up for either shift of this overtime day? */
  signedUpOn(staffId: string, date: IsoDate): boolean {
    return this.signedUp.has(`${date}/${staffId}/early`) || this.signedUp.has(`${date}/${staffId}/late`);
  }

  isOvertimeDay(date: IsoDate): boolean {
    return this.specialByDate.get(date)?.kind === 'overtime';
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
    const special = this.specialByDate.get(date)?.kind;
    // An overtime sign-up is explicit: it ignores 可上班別 and 不排 marks, and may cover both shifts of the day.
    const signed = special === 'overtime' && this.signedUp.has(`${date}/${staffId}/${shift}`);
    if (!signed && !s.allowedShifts.includes(shift)) out.push('shiftNotAllowed');
    if (this.leave.has(`${date}/${staffId}`)) out.push('onLeave');
    if (!signed && this.unavailable.has(`${date}/${staffId}/${shift}`)) out.push('shiftUnavailable');
    if (special === 'earlyOnly' && shift === 'late') out.push('shiftClosed');
    if (special === 'overtime' && !signed) out.push('notSignedUp');
    const already = this.shiftOn(staffId, date);
    const otherShift: ShiftCode = shift === 'early' ? 'late' : 'early';
    const bothSignedUp = signed && already === otherShift && this.signedUp.has(`${date}/${staffId}/${otherShift}`);
    if (already && !bothSignedUp) out.push('twoShiftsInADay');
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
