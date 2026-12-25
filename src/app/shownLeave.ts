import type { IsoDate, LeaveForm, LeaveKind, LeaveType, ShiftCode } from '../domain/types';
import type { Deps } from './ports';

// Which kind of leave a colleague may read about somebody else (owner 2026-12-25: every kind, those of 請假單 too).
// Only the NAME of the kind. Reason, note, proof, pay, hours, and whether a form is waiting, returned or rejected
// never pass through here.

/** A kind as shown on rosters: 休假登記 (LeaveType) or 請假單 (LeaveKind). */
export type ShownLeave = LeaveType | LeaveKind;

/**
 * THE place to change the rule: a kind listed here reaches colleagues as 「休」 without its name (the person
 * themself, the 店長 and the 主管 still read it). Empty = everybody sees every kind.
 */
export const HIDDEN_FROM_COLLEAGUES: ReadonlySet<ShownLeave> = new Set<ShownLeave>();

/** The kind to send, null = 「休」 only. `mayKnow`: the viewer's own leave, or the viewer is the 店長 / 主管. */
export const shownKind = <K extends ShownLeave>(kind: K, mayKnow: boolean, hidden: ReadonlySet<ShownLeave> = HIDDEN_FROM_COLLEAGUES): K | null =>
  mayKnow || !hidden.has(kind) ? kind : null;

/**
 * The roster already reflects the form (店長已核准, or 主管已核准 for the 店長本人's
 * own), and it is not cancelled: 取消請假 applies. A form the 主管 returned
 * after the 店長 approved it counts too: the roster stays changed meanwhile.
 */
export const rosterApplied = (f: LeaveForm): boolean =>
  f.status === 'approved' || (!!f.managerApprovedAt && (f.status === 'ownerPending' || f.status === 'returned'));

/** Whole shifts somebody is off by 請假單, as far as a roster shows it. */
export interface FormLeave {
  staffId: string;
  date: IsoDate;
  shifts: ShiftCode[];
  kind: LeaveKind;
}

/**
 * 請假單 in effect on the PUBLISHED roster between two dates. Forms by the hour are left out: the person still works
 * the shift and keeps the cell. Never call this for days whose roster is not published.
 */
export function formLeaveBetween(deps: Deps, from: IsoDate, to: IsoDate): FormLeave[] {
  return deps.repo
    .listLeaveForms(from, to)
    .filter((f) => rosterApplied(f) && !f.from)
    .flatMap((f) => f.days.filter((d) => d.date >= from && d.date <= to).map((d) => ({ staffId: f.staffId, date: d.date, shifts: d.shifts, kind: f.kind })));
}
