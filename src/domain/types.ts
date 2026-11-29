/** Calendar date in Asia/Taipei, formatted YYYY-MM-DD. */
export type IsoDate = string;

export type Role = 'pharmacist' | 'assistant';
export type ShiftCode = 'early' | 'late';
export const SHIFT_CODES: readonly ShiftCode[] = ['early', 'late'];

export interface Staff {
  id: string;
  name: string;
  /** One-character alias used in the 6-week grid. */
  shortName: string;
  role: Role;
  /** Shifts this person may work (hard rule). */
  allowedShifts: ShiftCode[];
  email: string;
  startDate: IsoDate | null;
  endDate: IsoDate | null;
}

export type PeriodStatus = 'notOpen' | 'registering' | 'scheduling' | 'published';

export interface Period {
  id: string;
  startDate: IsoDate;
  endDate: IsoDate;
  status: PeriodStatus;
  /** When the manager published it (ISO 8601), if ever. */
  publishedAt?: string | null;
}

export type RosterSource = 'auto' | 'manual' | 'import';

export interface RosterEntry {
  periodId: string;
  date: IsoDate;
  shift: ShiftCode;
  staffId: string;
  source: RosterSource;
  /** Set when the manager changed this slot by hand (ISO 8601). */
  modifiedAt?: string | null;
  /** Who was on this slot before the manager's first change, if someone was replaced. */
  originalStaffId?: string | null;
}

/** 指定休假 / 特休 / 年假. */
export type LeaveType = 'designated' | 'special' | 'annual';
/** 有效 / 待核准 / 已核准 / 已退回 / 已取消. */
export type LeaveStatus = 'active' | 'pending' | 'approved' | 'rejected' | 'cancelled';

export interface LeaveRequest {
  id: string;
  periodId: string;
  staffId: string;
  date: IsoDate;
  type: LeaveType;
  status: LeaveStatus;
  /** Server receipt time, ISO 8601 with seconds. */
  submittedAt: string;
  cancelledAt: string | null;
}

/**
 * "Not this shift on this day" (e.g. 不排早班): a hard constraint for one
 * shift, not leave, so it uses no leave allowance and leaves the other shift open.
 */
export interface ShiftUnavailability {
  periodId: string;
  staffId: string;
  date: IsoDate;
  shift: ShiftCode;
}

/** Statuses that keep a person off the roster (and count toward daily caps). */
export const BLOCKING_LEAVE_STATUSES: readonly LeaveStatus[] = ['active', 'pending', 'approved'];
