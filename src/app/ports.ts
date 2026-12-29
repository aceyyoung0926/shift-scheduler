import type {
  AnnualQuota,
  RosterWeekNote,
  AttendanceForm,
  Coordination,
  IsoDate,
  LeaveForm,
  LeavePayrollRow,
  OwnerAway,
  BindingRequest,
  BindingDecision,
  BoundDevice,
  DeviceRevocation,
  IssueReport,
  LeaveRequest,
  OvertimeSignup,
  Period,
  Punch,
  ProofPhoto,
  Role,
  RosterEntry,
  PersonalNotice,
  RosterSnapshot,
  ShiftCode,
  ShiftUnavailability,
  PaidHoliday,
  SpecialDay,
  Staff,
  TimeBankAdjustment,
} from '../domain/types';
import type { RequirementDay } from '../scheduler/types';

/** The only way the application touches stored data. */
export interface Repository {
  listStaff(): Staff[];
  listPeriods(): Period[];
  /** Roster entries with from <= date <= to (inclusive). */
  listRoster(from: IsoDate, to: IsoDate): RosterEntry[];
  /** Leave requests (any status) with from <= date <= to (inclusive). */
  listLeaves(from: IsoDate, to: IsoDate): LeaveRequest[];
  /** RosterNotes rows of one period: why a person-week is off its target, as the last 自動排班 explained it. */
  listRosterNotes(periodId: string): RosterWeekNote[];
  /** PersonalNotices of one person, oldest first ([] while the tab does not exist). */
  listPersonalNotices(staffId: string): PersonalNotice[];
  /** Appends to PersonalNotices; the tab is created on the first write. */
  addPersonalNotices(items: PersonalNotice[]): void;
  /** RosterSnapshots of one period, oldest first. */
  listRosterSnapshots(periodId: string): RosterSnapshot[];
  /** 年假 settings rows of one 年假季 (AnnualQuota tab). */
  listAnnualQuota(season: string): AnnualQuota[];
  /** The 期別 text of every AnnualQuota row, one per row (blank rows skipped), to spot rows no season reads. */
  listAnnualQuotaKeys(): string[];
  /** "Not this shift" constraints with from <= date <= to (inclusive). */
  listUnavailability(from: IsoDate, to: IsoDate): ShiftUnavailability[];
  /** Rules tab as name -> value (raw text). */
  getRules(): Record<string, string>;
  /** Writes one Rules row (changes its 數值, or appends the row with `note` when it is missing). */
  setRule(name: string, value: string, note?: string): void;
  /** Requirements tab rows (headcount per day type × shift × role). */
  listRequirements(): RequirementRow[];
  /** SpecialDays tab rows that change scheduling, with from <= date <= to (inclusive). Never a 計薪假日. */
  listSpecialDays(from: IsoDate, to: IsoDate): SpecialDay[];
  /** SpecialDays tab rows of type 計薪假日 (pay only, no effect on scheduling), from <= date <= to (inclusive). */
  listPaidHolidays(from: IsoDate, to: IsoDate): PaidHoliday[];
  /** Overtime sign-ups (any status) with from <= date <= to (inclusive). */
  listOvertime(from: IsoDate, to: IsoDate): OvertimeSignup[];
  /** Shifts tab: start / end time of each shift (missing shifts use the defaults). */
  listShiftTimes(): ShiftTime[];
  /** 出勤異常申請 (any status) whose date is within from..to (inclusive). */
  listAttendance(from: IsoDate, to: IsoDate): AttendanceForm[];
  /** 請假單 (any status) with at least one day within from..to (inclusive). */
  listLeaveForms(from: IsoDate, to: IsoDate): LeaveForm[];
  /** Punches tab rows with from <= date <= to (inclusive). */
  listPunches(from: IsoDate, to: IsoDate): Punch[];
  /** Every 預存時數 adjustment by the 店長. */
  listTimeBankAdjustments(): TimeBankAdjustment[];
  /** Every 協調需求 (LeaveCoordination tab; none when the tab does not exist yet). */
  listCoordinations(): Coordination[];
  /** Every proof photo row (ProofPhotos tab), deleted ones included. */
  listProofs(): ProofPhoto[];
  /** Every 主管不在 row (OwnerAway tab). */
  listOwnerAway(): OwnerAway[];
  /** The punch-clock host's BindingRequests tab (read only here; an IMPORTRANGE, never cached). */
  listBindingRequests(): BindingRequest[];
  /** Every row of the BindingDecisions tab (this app's own, append only). */
  listBindingDecisions(): BindingDecision[];
  /** The host's BoundDevices tab (read only here; an IMPORTRANGE, never cached). */
  listBoundDevices(): BoundDevice[];
  /** Every row of the DeviceRevocations tab (this app's own, append only). */
  listDeviceRevocations(): DeviceRevocation[];
  /** Every 問題回報 (IssueReports tab; none when the tab does not exist yet). */
  listIssues(): IssueReport[];

  /** Inserts or replaces the period with the same id. */
  savePeriod(period: Period): void;
  /** Replaces every roster entry of the period with `entries`. */
  replacePeriodRoster(periodId: string, entries: RosterEntry[]): void;
  /** Replaces every leave request of the period with `leaves`. */
  replacePeriodLeaves(periodId: string, leaves: LeaveRequest[]): void;
  /** Replaces every RosterNotes row of the period with `notes`. */
  replaceRosterNotes(periodId: string, notes: RosterWeekNote[]): void;
  /** Appends a snapshot, then drops the oldest ones of the same period so that at most `keep` remain. */
  addRosterSnapshot(snapshot: RosterSnapshot, keep: number): void;
  /** Removes the period's snapshot taken at `at`, or every snapshot of the period when `at` is omitted. */
  removeRosterSnapshots(periodId: string, at?: string): void;
  /** Replaces every 年假 settings row of the season with `items`. */
  replaceSeasonAnnualQuota(season: string, items: AnnualQuota[]): void;
  /** Replaces every "not this shift" constraint of the period. */
  replacePeriodUnavailability(periodId: string, items: ShiftUnavailability[]): void;
  /** Appends "not this shift" rows; every other row stays untouched. */
  addUnavailability(items: ShiftUnavailability[]): void;
  /** Removes exactly these "not this shift" rows; every other row stays untouched. */
  removeUnavailability(items: ShiftUnavailability[]): void;
  addLeaves(leaves: LeaveRequest[]): void;
  /** Overwrites the leave requests with the same ids. */
  updateLeaves(leaves: LeaveRequest[]): void;
  addCoordination(item: Coordination): void;
  /** Overwrites the 協調需求 with the same ids. */
  updateCoordinations(items: Coordination[]): void;
  addOvertime(signups: OvertimeSignup[]): void;
  /** Overwrites the sign-ups with the same ids. */
  updateOvertime(signups: OvertimeSignup[]): void;
  addAttendance(forms: AttendanceForm[]): void;
  /** Overwrites the forms with the same ids. */
  updateAttendance(forms: AttendanceForm[]): void;
  addLeaveForms(forms: LeaveForm[]): void;
  /** Overwrites the forms with the same ids. */
  updateLeaveForms(forms: LeaveForm[]): void;
  /** Rewrites the LeavePayroll tab (read by payroll-calculator) with `rows`. */
  replaceLeavePayroll(rows: LeavePayrollRow[]): void;
  addTimeBankAdjustments(items: TimeBankAdjustment[]): void;
  addProofs(items: ProofPhoto[]): void;
  /** Overwrites the rows with the same ids. */
  updateProofs(items: ProofPhoto[]): void;
  /** Rewrites the OwnerAway tab with `items` (sorted by date and time). */
  replaceOwnerAway(items: OwnerAway[]): void;
  /** Appends decisions to the BindingDecisions tab; nothing is ever changed or removed. */
  appendBindingDecisions(items: BindingDecision[]): void;
  /** Appends revocations to the DeviceRevocations tab; nothing is ever changed or removed. */
  appendDeviceRevocations(items: DeviceRevocation[]): void;
  addIssue(item: IssueReport): void;
  /** Overwrites the 問題回報 with the same ids. */
  updateIssues(items: IssueReport[]): void;
  appendAudits(entries: AuditEntry[]): void;
  /** AuditLog rows about any of `targets` (exact 對象 text), oldest first. */
  listAuditsOf(targets: string[]): AuditEntry[];
  /** Keys of every notification already sent (Notifications tab). */
  listNoticeKeys(): string[];
  appendNotices(entries: NoticeRecord[]): void;
  /** Runs `fn` while holding the store-wide write lock. */
  runExclusive<T>(fn: () => T): T;
}

/** One row of the Shifts tab: "HH:MM" Taipei time. */
export interface ShiftTime {
  /** 時段組; blank (or missing) = the default group. */
  group?: string;
  shift: ShiftCode;
  start: string;
  end: string;
}

/** One row of the Requirements tab. */
export interface RequirementRow {
  /** 平日 / 週六 / 週日, or 週一…週五 (wins over 平日 for that day). */
  dayType: RequirementDay;
  shift: ShiftCode;
  role: Role;
  min: number;
  ideal: number;
}

/** One row of the audit trail: who did what, when. */
export interface AuditEntry {
  /** ISO 8601 time. */
  at: string;
  /** Email of the person who acted. */
  actor: string;
  action: string;
  target: string;
  detail: string;
}

/** One sent email, recorded so a re-run never sends it again. */
export interface NoticeRecord {
  /** e.g. "open:2027-01-11:s03"; unique per notice and recipient. */
  key: string;
  /** ISO 8601 time. */
  at: string;
  subject: string;
}

export interface Mail {
  to: string;
  subject: string;
  body: string;
}

/** Sends email. Only the Apps Script adapter touches MailApp. */
export interface Mailer {
  send(mail: Mail): void;
  /** Emails that may still be sent today (Apps Script daily quota). */
  remainingQuota(): number;
}

/** One form notice waiting to be sent (see formNotices.ts flushOutbox). */
export interface QueuedMail {
  /** Notifications keys: a mail whose keys are all there was sent already. */
  keys: string[];
  mail: Mail;
  /** The AuditLog line written instead of sending when 寄送 Email 通知 ≠ 是. */
  audit: AuditEntry;
}

/**
 * Form notices waiting to be sent, so a request answers without waiting for
 * MailApp. Durable (survives the request); each push is atomic on its own.
 */
export interface MailOutbox {
  push(items: QueuedMail[]): void;
  list(): { id: string; item: QueuedMail }[];
  remove(ids: string[]): void;
}

/** A stored photo: MIME type and base64 bytes. */
export interface StoredPhoto {
  mimeType: string;
  base64: string;
}

/** Keeps proof photos. Only the Apps Script adapter touches Google Drive. */
export interface PhotoStore {
  /** Stores the photo and returns its storage id. */
  save(name: string, photo: StoredPhoto): string;
  /** Throws when the file is gone. */
  read(fileId: string): StoredPhoto;
  /** Deletes the file for good; a file already gone is fine. */
  remove(fileId: string): void;
}

export interface Clock {
  /** Today's date in the pharmacy's timezone (Asia/Taipei). */
  today(): IsoDate;
  /** Current instant, epoch milliseconds. */
  now(): number;
}

/** Verifies a Google ID token and returns who it belongs to. Throws if invalid. */
export interface IdentityVerifier {
  verify(idToken: string): { email: string; emailVerified: boolean };
}

export interface SessionClaims {
  /** Lower-cased Google email. */
  sub: string;
  /** Expiry, epoch milliseconds. */
  exp: number;
}

/** Issues and reads tamper-proof session tokens. read() returns null if forged or malformed. */
export interface TokenService {
  issue(claims: SessionClaims): string;
  read(token: string): SessionClaims | null;
}

export interface Deps {
  repo: Repository;
  clock: Clock;
  identity: IdentityVerifier;
  tokens: TokenService;
  /** Needed only by actions that send email (publishing a roster). */
  mailer?: Mailer;
  /** The PWA's address, linked from emails. */
  appUrl?: string;
  /** Needed only by the proof-photo actions. */
  photos?: PhotoStore;
  /** Form notices are queued here and sent later; none = sent within the request. */
  outbox?: MailOutbox;
}
