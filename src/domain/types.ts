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
  /**
   * Staff tab 「參與排班」 = 否 (a test or office account): can sign in and use leave / form pages,
   * but is never on the roster, headcounts, statistics or daily leave caps. Unset = rostered.
   */
  rostered?: boolean;
}

/** Whether the person takes part in the roster (everyone does unless the Staff tab says 否). */
export const isRostered = (s: Pick<Staff, 'rostered'>): boolean => s.rostered !== false;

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
/**
 * One person-week whose regular days differ from the week's target, with the reason the last 自動排班 gave
 * (RosterNotes tab; owner 2026-12-21). `weekStart` = the Monday.
 */
export interface RosterWeekNote {
  periodId: string;
  staffId: string;
  weekStart: IsoDate;
  days: number;
  target: number;
  reason: string;
}

/**
 * A copy of one period's draft (its roster rows of rostered staff + RosterNotes) taken right BEFORE a change
 * (自動排班 / 重新自動排班 / 手動調整 / 儲存拖曳 / 補排年假), so 「退回上一個版本」 can put it back (RosterSnapshots tab;
 * owner 2026-12-21). `at` = ISO 8601 with milliseconds; it also identifies the snapshot within the period.
 */
export interface RosterSnapshot {
  periodId: string;
  at: string;
  /** What was about to happen: 自動排班 / 重新自動排班 / 手動調整 / 儲存拖曳. */
  action: string;
  /** Email of who did it. */
  actor: string;
  roster: RosterEntry[];
  notes: RosterWeekNote[];
  /** Only before a 補排年假: what it wrote besides the roster. */
  fill?: AnnualFillRecord;
}

/**
 * Something the 店長 / the 主管 did that one person must hear about (PersonalNotices tab). `from` / `to` are the words
 * shown (休假 or 班別; '' = nothing that day). The reason of a form is not copied here: it stays on the form (`formId`).
 */
export interface PersonalNotice {
  /** ISO 8601 with milliseconds. */
  at: string;
  staffId: string;
  /** leave: 代登記 / 代取消 / 改假別; leaveRejected: 退回休假; shift: published roster; form…: 請假單; attendance…: 出勤異常申請. */
  kind: 'leave' | 'leaveRejected' | 'shift' | 'formFiled' | 'formRejected' | 'formCancelled' | 'attendanceRejected' | 'attendanceVoided';
  /** The day concerned (a form: its first day). */
  date: IsoDate;
  from: string;
  to: string;
  by: 'manager' | 'owner';
  formId: string;
}

/** The 年假 one 補排年假 registered and the 休早班 / 休晚班 marks they replaced, so 退回 undoes exactly these. */
export interface AnnualFillRecord {
  leaves: { id: string; staffId: string; date: IsoDate }[];
  marks: { staffId: string; date: IsoDate; shift: ShiftCode }[];
}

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
  /** True = placed by the auto-scheduler from the person's 年假配額 (Sheet column 來源 = 自動分配年假); a re-run replaces these only. */
  auto?: boolean;
}

/** LeaveRequests 來源 cell of an auto-assigned 年假; blank = entered by a person. */
export const AUTO_ANNUAL_SOURCE = '自動分配年假';

/**
 * One person's 年假 settings for one 年假季 (AnnualQuota tab, 期別 column = the season key, see
 * `annualSeasonKey`). `days` = the 主管's override of 剩餘年假天數, stored as a signed ADJUSTMENT to the
 * automatic value (剩餘 = max(0, 2 − 年假 days the system holds outside the shown period + days)), so the override
 * keeps its meaning when 年假 days are added later or another period of the season is shown. `reserve` = 本季保留
 * (no 補排 this season).
 */
export interface AnnualQuota {
  season: string;
  staffId: string;
  days: number;
  reserve: boolean;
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

/** A SpecialDays row of type 計薪假日: a 國定假日 for pay (payroll-calculator), an ordinary day for scheduling. */
export interface PaidHoliday {
  date: IsoDate;
  note: string;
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
  /** 證明文件: at least one proof photo was attached (stays true after the photos expire). */
  hasProof: boolean;
  /** The 店長 ticked 已看過證明 when approving. */
  proofSeen?: boolean;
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

// ---- 主管不在 (owner away, V9) ----

/**
 * A time the 主管 is out of the pharmacy. No approval, no stats, no payroll.
 * Read cross-sheet by other apps: see docs/owner-away.md.
 */
export interface OwnerAway {
  id: string;
  date: IsoDate;
  /** "HH:MM" Taipei time; both null = the whole day. */
  from: string | null;
  to: string | null;
  note: string;
  /** ISO 8601 with seconds: when it was last added or changed. */
  updatedAt: string;
}

// ---- 請假單 (leave application, V3) ----

/**
 * 公差 / 公假 / 事假 / 病假 / 喪假 / 婚假 / 產假 / 補休 / 特休 / 其他（含曠職）, plus
 * the statutory 家庭照顧假 / 生理假 / 公傷病假 / 產檢假 / 陪產檢及陪產假 / 安胎休養 (#62).
 */
export type LeaveKind =
  | 'business'
  | 'official'
  | 'personal'
  | 'sick'
  | 'bereavement'
  | 'marriage'
  | 'maternity'
  | 'compTime'
  | 'special'
  | 'familyCare'
  | 'menstrual'
  | 'occupational'
  | 'prenatal'
  | 'paternity'
  | 'pregnancyRest'
  | 'other';

/**
 * Kinds that by law never cost the attendance bonus (勞工請假規則第 9 條, 性別平等工作法
 * 第 21 條): the 主管 cannot set 全勤 to 扣 on them, whatever the Rules default says.
 */
export const NO_DEDUCT_KINDS: ReadonlySet<LeaveKind> = new Set<LeaveKind>([
  'marriage',
  'bereavement',
  'occupational',
  'official',
  'business',
  'special',
  'compTime',
  'familyCare',
  'menstrual',
  'maternity',
  'prenatal',
  'paternity',
  'pregnancyRest',
]);

/** One day of a 請假單: the person's published shifts that day and who stands in. */
export interface LeaveFormDay {
  date: IsoDate;
  shifts: ShiftCode[];
  /** 職務代理人 (Staff id); null = none, the slot becomes a gap. Whole shifts only. */
  substitute: string | null;
}

/** A roster slot the 店長's approval changed, kept so 取消請假 can put it back. */
export interface RosterChange {
  date: IsoDate;
  shift: ShiftCode;
  /** Who took the applicant's place; null = removed (gap). */
  substitute: string | null;
  /** The applicant's slot as it was before the change. */
  entry: RosterEntry;
  /** When the change was made (ISO 8601 with seconds). */
  at: string;
}

/**
 * 請假單: absence applied for after the roster is published, or of a type
 * 休假登記 does not offer. Whole shifts on one or more days, or (any type
 * but 特休) whole hours within one day's shift. Two levels: 店長 then 主管;
 * the 店長's approval changes the published roster (whole shifts only).
 */
export interface LeaveForm {
  id: string;
  staffId: string;
  kind: LeaveKind;
  /** First day (the form is listed under it). */
  date: IsoDate;
  days: LeaveFormDay[];
  /** Partial hours on the single day ("HH:MM"); null for whole shifts. */
  from: string | null;
  to: string | null;
  /** Partial hours (0 for whole shifts). */
  hours: number;
  /** Whole shifts: 1 per day; partial: hours ÷ Rules 請假一天（小時）. */
  dayCount: number;
  reason: string;
  /** At least one proof photo was attached (stays true after the photos expire). */
  hasProof: boolean;
  /** The 店長 ticked 已看過證明 when approving (the 店長's level). */
  proofSeen?: boolean;
  status: FormStatus;
  returnedBy: Reviewer | null;
  overdue: boolean;
  /** 由店長代填 (counts as approved by the 店長). */
  proxy: boolean;
  submittedAt: string;
  updatedAt: string;
  decidedBy: string | null;
  decidedAt: string | null;
  note: string;
  /** The 店長's (first-level) approval; null until then. The roster changes at this moment. */
  managerApprovedBy: string | null;
  managerApprovedAt: string | null;
  /** Roster slots changed by that approval. */
  rosterChanges: RosterChange[];
  /** 拆單: the form this one was split off from (days taken off by 取消請假). */
  splitFrom?: string | null;
  /** 工資給付, set by the 主管's approval (default per type in Rules); null before. */
  pay: LeavePay | null;
  /** 扣全勤 (prorated by days in payroll-calculator), set by the 主管's approval; null before. */
  deductAttendance: boolean | null;
  ownerApprovedBy: string | null;
  /** 主管最後核准時間: the 主管's latest approval or change of an approved form. */
  ownerApprovedAt: string | null;
}

/** 工資給付 of a 請假單: 發給 / 折半 / 不給. */
export type LeavePay = 'full' | 'half' | 'none';

/**
 * One row of the tab payroll-calculator reads: a 主管-approved 請假單, cut
 * by calendar month (a form spanning two months gives two rows).
 */
export interface LeavePayrollRow {
  formId: string;
  staffId: string;
  /** YYYY-MM. */
  month: string;
  kind: LeaveKind;
  /** First and last day of the form within the month. */
  firstDate: IsoDate;
  lastDate: IsoDate;
  /** Partial hours ("HH:MM"); null for whole shifts. */
  from: string | null;
  to: string | null;
  /** Whole-shift days in the month. */
  wholeDays: number;
  /** Partial hours (0 for whole shifts). */
  hours: number;
  /** wholeDays + hours ÷ Rules 請假一天（小時）. */
  days: number;
  pay: LeavePay;
  deductAttendance: boolean;
  ownerApprovedAt: string;
}

// ---- 證明照片 (proof photos, V5) ----

export type ProofFormType = 'attendance' | 'leave';

/**
 * A proof photo attached to a 出勤異常申請 or 請假單. The file sits in the
 * owner's private Drive folder; this row is kept after the file is deleted
 * (retention or removed by the applicant).
 */
export interface ProofPhoto {
  id: string;
  /** issue = a photo of a 問題回報 (issues.ts), not a proof of a form. */
  formType: ProofFormType | 'issue';
  formId: string;
  /** The applicant. */
  staffId: string;
  /** Storage id (Drive file id). */
  fileId: string;
  /** ISO 8601 with seconds. */
  uploadedAt: string;
  /** Email of whoever uploaded it. */
  uploadedBy: string;
  deletedAt: string | null;
  /** removed (by the applicant before approval) | expired (retention). */
  deletedReason: 'removed' | 'expired' | null;
}

// ---- 問題回報 (docs/issue-reports.md) ----

export type IssueCategory = 'roster' | 'punch' | 'leave' | 'login' | 'other';
export type IssueStatus = 'open' | 'doing' | 'done';

/** One row of the IssueReports tab. */
export interface IssueReport {
  id: string;
  /** Staff id of the reporter; 'manager' / 'owner' for an account without a Staff row. */
  reporter: string;
  /** Their name when they sent it. */
  name: string;
  category: IssueCategory;
  text: string;
  /** Page and phone / browser as the app told them (for finding the cause; not verified). */
  page: string;
  device: string;
  status: IssueStatus;
  reply: string;
  /** Email of whoever handled it last. */
  handledBy: string | null;
  /** ISO 8601 with milliseconds, like the two below. */
  submittedAt: string;
  /** Last status change or answer. */
  updatedAt: string | null;
  /** The updatedAt the reporter has seen. */
  seenAt: string | null;
  /** Made by the page, one per report: the same one twice is one report. */
  requestId: string;
}

// ---- 手機核准 (punch-clock approval sync, docs/binding-approval.md) ----

export type BindingRequestKind = 'first' | 'change';
export type BindingRequestStatus = 'pending' | 'approved' | 'rejected' | 'replaced';

/** One row of the host-written BindingRequests tab. There is no photo and no PIN in it. */
export interface BindingRequest {
  /** The host's request id (text of a number). */
  id: string;
  staffId: string;
  staffName: string;
  /** ISO 8601 UTC exactly as the host wrote it (a decision must copy it back unchanged). */
  requestedAt: string;
  kind: BindingRequestKind;
  /** Short label such as "iPhone · Safari". */
  device: string;
  /** 4 digits the approver asks the person to read out. */
  checkCode: string;
  status: BindingRequestStatus;
  decidedBy: string | null;
  decidedAt: string | null;
}

/** One row of the BindingDecisions tab: written by this app only, append only. */
export interface BindingDecision {
  id: string;
  requestedAt: string;
  decision: 'approved' | 'rejected';
  /** Staff id of the signed-in approver (never typed by the user). */
  decidedBy: string;
  decidedAt: string;
}

/** One row of the host-written BoundDevices tab: an approved, non-retired phone. */
export interface BoundDevice {
  deviceId: string;
  staffId: string;
  staffName: string;
  /** ISO 8601 UTC as the host wrote it. */
  boundAt: string;
  /** Approver id (Staff id or Rules 主管打卡 id). */
  approvedBy: string;
  /** Short label such as "iPhone iOS 18". */
  deviceSummary: string;
  unlimited: boolean;
  /** Kept as the host's column H; never shown or sent to the browser. */
  checkCode: string;
}

/** One row of the DeviceRevocations tab: written by this app only, append only. */
export interface DeviceRevocation {
  id: string;
  deviceId: string;
  staffId: string;
  /** Approver id of the signed-in person (never typed). */
  requestedBy: string;
  requestedAt: string;
  reason: string;
  /** "" when written here; the host does not write back. */
  status: string;
}

/**
 * 協調需求 (LeaveCoordination tab): a colleague asks for a day whose leave places are all taken.
 * asking = colleagues may still answer; escalated = nobody gave their day, the 店長 / 主管 decide;
 * the rest are final: agreed (a colleague gave the day), approved / declined (店長 / 主管), withdrawn, ended.
 */
export type CoordinationStatus = 'asking' | 'escalated' | 'agreed' | 'approved' | 'declined' | 'withdrawn' | 'ended';
/** Why it was escalated (nobody … gone) or ended (registered, published, past). */
export type CoordinationReason = 'nobody' | 'refused' | 'expired' | 'gone' | 'registered' | 'published' | 'past';
/** gone = no longer on leave that day; expired = never answered in time; closed = not needed any more. */
export type CoordinationAnswer = 'waiting' | 'agreed' | 'refused' | 'gone' | 'expired' | 'closed';

/** One colleague asked to give up their leave of the day. */
export interface CoordinationAsk {
  staffId: string;
  /** Their LeaveRequest holding the place when they were asked. */
  leaveId: string;
  answer: CoordinationAnswer;
  /** When they answered, ISO 8601. */
  at: string | null;
}

export interface Coordination {
  id: string;
  periodId: string;
  /** The applicant. */
  staffId: string;
  date: IsoDate;
  type: LeaveType;
  message: string;
  status: CoordinationStatus;
  reason: CoordinationReason | null;
  submittedAt: string;
  /** The last moment to answer, ISO 8601. */
  expiresAt: string;
  asks: CoordinationAsk[];
  /** Email of whoever agreed / decided / withdrew. */
  decidedBy: string | null;
  /** When it reached a final status, ISO 8601. */
  decidedAt: string | null;
}
