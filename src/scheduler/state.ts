import { addDays, datesFrom, mondayOf } from '../domain/dates';
import type { IsoDate, LeaveStatus, LeaveType, Role, ShiftCode, SpecialDay, Staff } from '../domain/types';
import { needOn, totalCapOn, type SlotNeed } from './days';
import type { Assignment, HardRule, SchedulerInput } from './types';

export { dayTypeOf } from './days';

/** Leave that keeps someone off the roster for the whole day. */
const EFFECTIVE_LEAVE: readonly LeaveStatus[] = ['active', 'approved'];

/**
 * The holiday days inside the period that come off every person's 每期上班天數: the SpecialDays of kind 加班日
 * (`overtime`; 初一 / 初二 in practice, so 2 normally). Owner decision 2026-12-21: these are the 國定假日 of the
 * rule; 除夕 (只開早班) and kind 國定假日 (`holiday`, 只排最少人數) are ordinary regular days here. Deducted once,
 * whatever else the person has on those days (nobody gets another leave type on an overtime day).
 */
export function chuyiHolidayDays(specials: readonly SpecialDay[], dates: ReadonlySet<IsoDate>): number {
  return new Set(specials.filter((d) => dates.has(d.date) && d.kind === 'overtime').map((d) => d.date)).size;
}

/** Overtime days (加班日) in the Monday–Sunday week containing `date`: each one lowers that week's regular days by one. */
export function holidaysInWeek(specials: ReadonlyMap<IsoDate, SpecialDay>, date: IsoDate): number {
  const monday = mondayOf(date);
  let n = 0;
  for (let i = 0; i < 7; i++) if (specials.get(addDays(monday, i))?.kind === 'overtime') n++;
  return n;
}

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
  private readonly dateSet: Set<IsoDate>;
  /** staffId -> regular (non-overtime-day) days worked in the period. */
  private readonly regular = new Map<string, number>();
  private readonly targets = new Map<string, number | null>();
  private readonly fixedSet = new Set<string>(); // date/staffId/shift

  constructor(readonly input: SchedulerInput) {
    this.dates = datesFrom(input.startDate, input.days);
    this.dateSet = new Set(this.dates);
    this.staffById = new Map(input.staff.map((s) => [s.id, s]));
    for (const l of input.leaves) {
      if (EFFECTIVE_LEAVE.includes(l.status)) this.leave.set(`${l.date}/${l.staffId}`, l.type);
    }
    for (const u of input.unavailability) this.unavailable.add(`${u.date}/${u.staffId}/${u.shift}`);
    this.specialByDate = new Map((input.specialDays ?? []).map((d) => [d.date, d]));
    for (const o of input.overtime ?? []) this.signedUp.add(`${o.date}/${o.staffId}/${o.shift}`);
    for (const f of input.fixed ?? []) this.fixedSet.add(`${f.date}/${f.staffId}/${f.shift}`);
    for (const h of input.history) {
      if (h.date < input.startDate) this.mark(h.staffId, h.date, h.shift);
    }
  }

  private mark(staffId: string, date: IsoDate, shift: ShiftCode): void {
    if (!this.worked.has(staffId)) this.worked.set(staffId, new Map());
    const days = this.worked.get(staffId)!;
    if (this.input.rules.periodDays !== undefined && !days.has(date) && this.countsTowardPeriod(date)) this.regular.set(staffId, (this.regular.get(staffId) ?? 0) + 1);
    days.set(date, shift);
  }

  /** A day of this period that is not an overtime day: the days 每期上班天數 counts. */
  private countsTowardPeriod(date: IsoDate): boolean {
    return this.dateSet.has(date) && !this.isOvertimeDay(date);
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

  /** Most people on one shift of one day: the weekend caps on Saturday / Sunday, the 晚班人數上限 on a weekday late shift (Infinity = none). */
  totalCap(date: IsoDate, shift: ShiftCode): number {
    const r = this.input.rules;
    return totalCapOn({ late: r.lateShiftCap, weekendEarly: r.weekendEarlyCap, weekendLate: r.weekendLateCap }, date, shift) ?? Infinity;
  }

  /** Did the person sign up for either shift of this overtime day? */
  signedUpOn(staffId: string, date: IsoDate): boolean {
    return this.signedUp.has(`${date}/${staffId}/early`) || this.signedUp.has(`${date}/${staffId}/late`);
  }

  /** Is this person planned by this run? Everyone without a `scope`; else only that role (藥師排班 / 助理排班). */
  inScope(staffId: string): boolean {
    const scope = this.input.scope;
    return !scope || this.staffById.get(staffId)?.role === scope;
  }

  /** The people this run plans (`inScope`). */
  get scopedStaff(): Staff[] {
    return this.input.staff.filter((s) => this.inScope(s.id));
  }

  /** A hand-set cell kept from the previous draft, or any cell of the role this run does not plan: never moved or removed. */
  isFixed(a: Assignment): boolean {
    return !this.inScope(a.staffId) || this.fixedSet.has(`${a.date}/${a.staffId}/${a.shift}`);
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
    if (this.worked.get(a.staffId)?.delete(a.date) && this.input.rules.periodDays !== undefined && this.countsTowardPeriod(a.date)) {
      this.regular.set(a.staffId, (this.regular.get(a.staffId) ?? 1) - 1);
    }
  }

  /** Regular (non-overtime) days the person works in this period so far. */
  regularDays(staffId: string): number {
    return this.regular.get(staffId) ?? 0;
  }

  /**
   * The person's 每期上班天數 target: the rule less ALL their leave days of the period (指定休假, 特休, 年假 on
   * regular days) less one per overtime day (加班日: 初一 / 初二) in the period, never more than the
   * regular days they could work at all. 加班 (also on 初一 / 初二) never changes it. Null when the input sets
   * no per-period rule. Example: 特休 2 + 年假 1 in a period with 初一 / 初二 → 30 − 2 − 1 − 2 = 25.
   */
  periodTarget(staffId: string): number | null {
    const base = this.input.rules.periodDays;
    if (base === undefined) return null;
    let t = this.targets.get(staffId);
    if (t === undefined) {
      const days = this.dates.filter((d) => !this.isOvertimeDay(d));
      const deduct = this.input.rules.periodDeductDesignated !== false;
      const off = days.filter((d) => {
        const kind = this.leaveOn(staffId, d);
        return kind !== undefined && (deduct || kind !== 'designated');
      }).length;
      const available = days.filter((d) => this.isAvailableDay(staffId, d)).length;
      t = Math.max(0, Math.min(base - off - chuyiHolidayDays(this.input.specialDays ?? [], this.dateSet), available));
      this.targets.set(staffId, t);
    }
    return t;
  }

  /** Is the person still short of their target (room for one more regular day)? */
  belowPeriodTarget(staffId: string): boolean {
    const t = this.periodTarget(staffId);
    return t !== null && this.regularDays(staffId) < t;
  }

  /**
   * Most regular days in the week of `date` when that week holds overtime days (國定假日 per the owner,
   * 2026-12-21): 每週上班目標 less one per overtime day, e.g. 5 − 2 = 3 in the week of 初一 / 初二. Infinity in an
   * ordinary week (only the week limit applies). Overtime sign-ups are on top and never count.
   */
  holidayWeekCap(date: IsoDate): number {
    const n = holidaysInWeek(this.specialByDate, date);
    return n ? Math.max(0, this.input.rules.targetDaysPerWeek - n) : Infinity;
  }

  /** Regular (non-overtime) days worked in the Monday–Sunday week containing `date`. */
  regularDaysInWeek(staffId: string, date: IsoDate): number {
    const days = this.worked.get(staffId);
    if (!days) return 0;
    const monday = mondayOf(date);
    let n = 0;
    for (let i = 0; i < 7; i++) {
      const d = addDays(monday, i);
      if (days.has(d) && !this.isOvertimeDay(d)) n++;
    }
    return n;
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
    if (!already && special !== 'overtime' && this.regularDaysInWeek(staffId, date) + 1 > this.holidayWeekCap(date)) {
      out.push('holidayWeekOver');
    }
    const target = this.periodTarget(staffId);
    if (target !== null && !already && this.countsTowardPeriod(date) && this.regularDays(staffId) + 1 > target) {
      out.push('periodDaysOver');
    }
    if (this.streakThrough(staffId, date) > this.input.rules.maxConsecutiveDays) {
      out.push('tooManyConsecutiveDays');
    }
    return out;
  }

  canAssign(staffId: string, date: IsoDate, shift: ShiftCode): boolean {
    return this.blockers(staffId, date, shift).length === 0;
  }
}
