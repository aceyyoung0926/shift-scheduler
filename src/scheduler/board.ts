import type { IsoDate, Role, ShiftCode } from '../domain/types';
import type { RosterState } from './state';
import type { Assignment } from './types';

export const SHIFTS: readonly ShiftCode[] = ['early', 'late'];
export const ROLES: readonly Role[] = ['pharmacist', 'assistant'];

export interface Slot {
  date: IsoDate;
  shift: ShiftCode;
  role: Role;
  min: number;
}

/**
 * Working roster: who is on each (date, shift), kept in step with the
 * hard-rule state.
 */
export class Board {
  private readonly bySlot = new Map<string, string[]>();
  readonly totals = new Map<string, number>();

  constructor(readonly state: RosterState) {}

  private key(date: IsoDate, shift: ShiftCode) {
    return `${date}/${shift}`;
  }

  on(date: IsoDate, shift: ShiftCode): string[] {
    return this.bySlot.get(this.key(date, shift)) ?? [];
  }

  count(date: IsoDate, shift: ShiftCode, role: Role): number {
    return this.on(date, shift).filter((id) => this.state.staffById.get(id)!.role === role).length;
  }

  /** Everyone on the shift, any role. */
  total(date: IsoDate, shift: ShiftCode): number {
    return this.on(date, shift).length;
  }

  /**
   * Is there still room under the 晚班人數上限 / 週末早／晚班人數上限 for one more person on this shift? In a one-role
   * run (藥師排班 / 助理排班) the role not planned keeps room for its minimum: 助理排班 on an empty roster never takes
   * the place the later 藥師排班 needs for the shift's pharmacist.
   */
  hasRoom(date: IsoDate, shift: ShiftCode): boolean {
    return this.total(date, shift) + this.reserved(date, shift) < this.state.totalCap(date, shift);
  }

  /** Places kept free for the minimum of the role this run does not plan (0 without a scope). */
  private reserved(date: IsoDate, shift: ShiftCode): number {
    const scope = this.state.input.scope;
    if (!scope) return 0;
    return ROLES.filter((r) => r !== scope).reduce((n, r) => n + Math.max(0, this.state.need(date, shift, r).min - this.count(date, shift, r)), 0);
  }

  add(a: Assignment): void {
    const k = this.key(a.date, a.shift);
    this.bySlot.set(k, [...this.on(a.date, a.shift), a.staffId]);
    this.totals.set(a.staffId, (this.totals.get(a.staffId) ?? 0) + 1);
    this.state.assign(a);
  }

  remove(a: Assignment): void {
    const k = this.key(a.date, a.shift);
    this.bySlot.set(k, this.on(a.date, a.shift).filter((id) => id !== a.staffId));
    this.totals.set(a.staffId, (this.totals.get(a.staffId) ?? 1) - 1);
    this.state.unassign(a);
  }

  assignments(): Assignment[] {
    const out: Assignment[] = [];
    for (const date of this.state.dates) {
      for (const shift of SHIFTS) for (const staffId of this.on(date, shift)) out.push({ date, shift, staffId });
    }
    return out;
  }
}

