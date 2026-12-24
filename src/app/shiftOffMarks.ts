import { OFF_NAME } from '../domain/shiftOff';
import { isRostered, type IsoDate, type LeaveRequest, type Role, type ShiftCode, type ShiftUnavailability, type Staff } from '../domain/types';
import type { Deps } from './ports';

/** AuditLog actions of the colleague's own single-shift choices. */
export const SHIFT_OFF_ADDED = '登記單班休';
export const SHIFT_OFF_REMOVED = '取消單班休';
/** AuditLog actions of the 預排休 page on the same rows (店長／主管). */
export const ONLY_SHIFT_SET = '預排休：只上單一班';
export const ONLY_SHIFT_CLEARED = '預排休：取消只上單一班';
const MARK_ACTIONS: readonly string[] = [SHIFT_OFF_ADDED, SHIFT_OFF_REMOVED, ONLY_SHIFT_SET, ONLY_SHIFT_CLEARED];

export const markTarget = (staffId: string, date: IsoDate) => `${staffId} ${date}`;

/** "Not this shift" rows of one period, read together with its whole-day leave (which outranks them). */
export class ShiftOffMarks {
  private readonly byDay = new Map<string, Set<ShiftCode>>();
  private readonly roleOf: Map<string, Role>;

  constructor(rows: ShiftUnavailability[], leaves: Pick<LeaveRequest, 'staffId' | 'date'>[], staff: Staff[]) {
    // A day that also holds whole-day leave is a leave day: it must not use up a single-shift place as well.
    const onLeave = new Set(leaves.map((l) => markTarget(l.staffId, l.date)));
    for (const u of rows) {
      const key = markTarget(u.staffId, u.date);
      if (onLeave.has(key)) continue;
      this.byDay.set(key, (this.byDay.get(key) ?? new Set()).add(u.shift));
    }
    this.roleOf = new Map(staff.filter(isRostered).map((s) => [s.id, s.role]));
  }

  /** The shifts the person is not put on that day. */
  of(staffId: string, date: IsoDate): ShiftCode[] {
    const s = this.byDay.get(markTarget(staffId, date));
    return (['early', 'late'] as const).filter((x) => s?.has(x));
  }

  /** The person's single-shift days in the period, whoever set them. */
  used(staffId: string): number {
    let n = 0;
    for (const [key, s] of this.byDay) if (key.startsWith(`${staffId} `) && s.size === 1) n++;
    return n;
  }

  /** People of the role who are not put on that shift that day. */
  taken(role: Role, date: IsoDate, shift: ShiftCode): number {
    let n = 0;
    for (const [id, r] of this.roleOf) if (r === role && this.byDay.get(markTarget(id, date))?.has(shift)) n++;
    return n;
  }

  add(staffId: string, date: IsoDate, shift: ShiftCode): void {
    const key = markTarget(staffId, date);
    this.byDay.set(key, (this.byDay.get(key) ?? new Set()).add(shift));
  }

  remove(staffId: string, date: IsoDate): void {
    this.byDay.delete(markTarget(staffId, date));
  }
}

/**
 * The days (of `dates`) whose mark the person chose themself. The Unavailable tab does not say who set a
 * row, so the AuditLog decides: the last entry about that day's mark. No entry (an import, a hand edit in
 * the Sheet) = not their own. A colleague may take back only their own, like approved leave (店長代登記).
 */
export function selfChosenDays(deps: Deps, staffId: string, dates: IsoDate[], marks: ShiftOffMarks): Set<IsoDate> {
  if (!dates.length) return new Set();
  const last = new Map<string, { action: string; detail: string }>();
  const targets = new Map(dates.map((d) => [markTarget(staffId, d), d]));
  for (const a of deps.repo.listAuditsOf([...targets.keys()])) if (MARK_ACTIONS.includes(a.action)) last.set(a.target, a);
  return new Set(
    [...targets].flatMap(([target, date]) => {
      const a = last.get(target);
      const off = marks.of(staffId, date);
      return a?.action === SHIFT_OFF_ADDED && off.length === 1 && a.detail === OFF_NAME[off[0]] ? [date] : [];
    }),
  );
}
