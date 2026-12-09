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
  /** 時段組 (Shifts tab): only the shift start/end times differ. Blank = default group. */
  timeGroup?: string;
  /** 預存時數 enabled by the 店長: early leave is taken from the account, 補班 adds to it. */
  timeBank?: boolean;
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

/**
 * `makeup` = 補班: an extra day the 店長 adds so a 預存時數 person can bank
 * time. Shown on the roster but never counted (headcount, week days, rules).
 */
export type RosterSource = 'auto' | 'manual' | 'import' | 'makeup';

/** A regular roster slot (anything but 補班). */
export const isRegular = (e: { source: RosterSource }): boolean => e.source !== 'makeup';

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

/** 國定假日 / 只開早班 / 加班日. */
export type SpecialDayKind = 'holiday' | 'earlyOnly' | 'overtime';

/**
 * A day with its own staffing rule (SpecialDays tab, kept by the manager):
 * a holiday gets only the minimum headcount of its weekday/weekend type; an
 * early-only day (除夕) has no late shift; an overtime day (初一、初二) is not
 * scheduled automatically and is staffed only by people who signed up, with
 * no minimum headcount and no pharmacist/assistant requirement.
 */
export interface SpecialDay {
  date: IsoDate;
  kind: SpecialDayKind;
  note: string;
  /** Overtime days: places per shift, any role (no minimum, no pharmacist/assistant split). */
  overtimeQuota: number;
}

/** 有效 / 已取消. */
export type OvertimeStatus = 'active' | 'cancelled';

/** A colleague's sign-up for one shift of an overtime day. */
export interface OvertimeSignup {
  id: string;
  periodId: string;
  staffId: string;
  date: IsoDate;
  shift: ShiftCode;
  status: OvertimeStatus;
  /** Server receipt time, ISO 8601 with seconds. */
  submittedAt: string;
  cancelledAt: string | null;
}

// ---- v2 forms (出勤異常申請; 請假單 reuses the same workflow) ----

/**
 * 待店長核准 / 待主管核准 / 退回修改 / 已核准 / 已駁回 / 已撤回 / 已作廢.
 * Pending forms wait for one reviewer; approved is final until voided.
 */
export type FormStatus = 'managerPending' | 'ownerPending' | 'returned' | 'approved' | 'rejected' | 'withdrawn' | 'voided';

/** Who decides a form: the 店長 (store manager) or the 主管 (owner). */
export type Reviewer = 'manager' | 'owner';

/** Quick picks for the reason: 交通 / 家庭 / 身體不適 / 其他. */
export type AttendanceReason = 'traffic' | 'family' | 'health' | 'other';

/**
 * 出勤異常申請: late arrival, early leave and/or make-up time (any mix),
 * all in minutes. Never touches the roster or pay; counted for review only.
 * Times are "HH:MM" Taipei time.
 */
export interface AttendanceForm {
  id: string;
  staffId: string;
  /** Day of the late arrival / early leave (or of the make-up time when that is all). */
  date: IsoDate;
  /** The person's published shifts that day, when the form was filled in. */
  shifts: ShiftCode[];
  /** Scheduled start / end that day ("HH:MM"), null when not scheduled. */
  shiftStart: string | null;
  shiftEnd: string | null;
  /** 遲到: actual arrival. */
  lateArrival: string | null;
  lateMinutes: number;
  /** 早退: actual or planned departure. */
  earlyLeave: string | null;
  earlyMinutes: number;
  /** 補時數: its own date and time span (before or after a shift, or a day off). */
  makeupDate: IsoDate | null;
  makeupFrom: string | null;
  makeupTo: string | null;
  makeupMinutes: number;
  reasonKind: AttendanceReason;
  reason: string;
  /** 證明文件 有／無 (photos come with V5). */
  hasProof: boolean;
  status: FormStatus;
  /** Who returned it, so a fixed form goes back to the same reviewer. */
  returnedBy: Reviewer | null;
  /** Sent more than the Rules time limit after the exception started (marked, never refused). */
  overdue: boolean;
  /** 由店長代填: filled in by the 店長 on the colleague's behalf. */
  proxy: boolean;
  /** First submission, ISO 8601 with seconds. */
  submittedAt: string;
  /** Last change of any kind, ISO 8601 with seconds. */
  updatedAt: string;
  /** Email of whoever last approved / returned / rejected / voided it. */
  decidedBy: string | null;
  decidedAt: string | null;
  /** Reason given when returning, rejecting or voiding. */
  note: string;
}

// ---- 預存時數 (time bank) ----

/** One day of punch-clock data (Punches tab, pulled in by IMPORTRANGE). "HH:MM" Taipei time. */
export interface Punch {
  staffId: string;
  date: IsoDate;
  clockIn: string | null;
  clockOut: string | null;
}

/** 店長's manual change to a 預存時數 account (opening balance, missed punches…). */
export interface TimeBankAdjustment {
  id: string;
  staffId: string;
  date: IsoDate;
  /** Signed minutes: positive adds, negative takes away. */
  minutes: number;
  reason: string;
  /** Email of the 店長 who made it. */
  actor: string;
  /** ISO 8601 with seconds. */
  at: string;
}
