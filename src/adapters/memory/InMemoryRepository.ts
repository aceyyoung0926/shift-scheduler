import type {
  AuditEntry,
  Clock,
  IdentityVerifier,
  Mail,
  Mailer,
  MailOutbox,
  NoticeRecord,
  PhotoStore,
  QueuedMail,
  Repository,
  RequirementRow,
  SessionClaims,
  ShiftTime,
  StoredPhoto,
  TokenService,
} from '../../app/ports';
import type {
  AttendanceForm,
  Coordination,
  IsoDate,
  LeaveForm,
  LeavePayrollRow,
  OwnerAway,
  AnnualQuota,
  RosterWeekNote,
  PersonalNotice,
  RosterSnapshot,
  BindingRequest,
  BindingDecision,
  BoundDevice,
  DeviceRevocation,
  LeaveRequest,
  OvertimeSignup,
  Period,
  ProofPhoto,
  IssueReport,
  Punch,
  RosterEntry,
  ShiftUnavailability,
  PaidHoliday,
  SpecialDay,
  Staff,
  TimeBankAdjustment,
} from '../../domain/types';

export interface MemoryData {
  staff: Staff[];
  periods: Period[];
  roster: RosterEntry[];
  leaves?: LeaveRequest[];
  coordinations?: Coordination[];
  unavailability?: ShiftUnavailability[];
  rules?: Record<string, string>;
  requirements?: RequirementRow[];
  specialDays?: SpecialDay[];
  /** SpecialDays rows of type 計薪假日. */
  paidHolidays?: PaidHoliday[];
  overtime?: OvertimeSignup[];
  shiftTimes?: ShiftTime[];
  attendance?: AttendanceForm[];
  leaveForms?: LeaveForm[];
  leavePayroll?: LeavePayrollRow[];
  ownerAway?: OwnerAway[];
  annualQuota?: AnnualQuota[];
  rosterNotes?: RosterWeekNote[];
  rosterSnapshots?: RosterSnapshot[];
  personalNotices?: PersonalNotice[];
  bindingRequests?: BindingRequest[];
  bindingDecisions?: BindingDecision[];
  boundDevices?: BoundDevice[];
  deviceRevocations?: DeviceRevocation[];
  punches?: Punch[];
  timeBank?: TimeBankAdjustment[];
  proofs?: ProofPhoto[];
  issues?: IssueReport[];
  audit?: AuditEntry[];
  notices?: NoticeRecord[];
}

const cloneLeaveForm = (f: LeaveForm): LeaveForm => ({
  ...f,
  days: f.days.map((d) => ({ ...d, shifts: [...d.shifts] })),
  rosterChanges: f.rosterChanges.map((c) => ({ ...c, entry: { ...c.entry } })),
});

const cloneSnapshot = (x: RosterSnapshot): RosterSnapshot => ({
  ...x,
  roster: x.roster.map((e) => ({ ...e })),
  notes: x.notes.map((n) => ({ ...n })),
  ...(x.fill ? { fill: { leaves: x.fill.leaves.map((l) => ({ ...l })), marks: x.fill.marks.map((m) => ({ ...m })) } } : {}),
});

/** Repository backed by plain arrays: used by tests and the offline demo. */
export class InMemoryRepository implements Repository {
  constructor(private readonly data: MemoryData) {}

  listStaff(): Staff[] {
    return [...this.data.staff];
  }

  listPeriods(): Period[] {
    return [...this.data.periods];
  }

  listRoster(from: IsoDate, to: IsoDate): RosterEntry[] {
    return this.data.roster.filter((e) => e.date >= from && e.date <= to);
  }

  listLeaves(from: IsoDate, to: IsoDate): LeaveRequest[] {
    return (this.data.leaves ?? []).filter((l) => l.date >= from && l.date <= to);
  }

  listRosterNotes(periodId: string): RosterWeekNote[] {
    return (this.data.rosterNotes ?? []).filter((n) => n.periodId === periodId).map((n) => ({ ...n }));
  }

  replaceRosterNotes(periodId: string, notes: RosterWeekNote[]): void {
    this.data.rosterNotes = [...(this.data.rosterNotes ?? []).filter((n) => n.periodId !== periodId), ...notes.map((n) => ({ ...n }))];
  }

  listPersonalNotices(staffId: string): PersonalNotice[] {
    return (this.data.personalNotices ?? []).filter((n) => n.staffId === staffId).map((n) => ({ ...n }));
  }

  addPersonalNotices(items: PersonalNotice[]): void {
    this.data.personalNotices = [...(this.data.personalNotices ?? []), ...items.map((n) => ({ ...n }))];
  }

  listRosterSnapshots(periodId: string): RosterSnapshot[] {
    return (this.data.rosterSnapshots ?? []).filter((x) => x.periodId === periodId).map(cloneSnapshot);
  }

  addRosterSnapshot(snapshot: RosterSnapshot, keep: number): void {
    const all = [...(this.data.rosterSnapshots ?? []), cloneSnapshot(snapshot)];
    const mine = all.filter((x) => x.periodId === snapshot.periodId);
    const drop = new Set(mine.slice(0, Math.max(0, mine.length - keep)));
    this.data.rosterSnapshots = all.filter((x) => !drop.has(x));
  }

  removeRosterSnapshots(periodId: string, at?: string): void {
    this.data.rosterSnapshots = (this.data.rosterSnapshots ?? []).filter((x) => !(x.periodId === periodId && (at === undefined || x.at === at)));
  }

  listAnnualQuota(season: string): AnnualQuota[] {
    return (this.data.annualQuota ?? []).filter((q) => q.season === season).map((q) => ({ ...q }));
  }

  listAnnualQuotaKeys(): string[] {
    return (this.data.annualQuota ?? []).map((q) => q.season);
  }

  replaceSeasonAnnualQuota(season: string, items: AnnualQuota[]): void {
    this.data.annualQuota = [...(this.data.annualQuota ?? []).filter((q) => q.season !== season), ...items.map((q) => ({ ...q }))];
  }

  listUnavailability(from: IsoDate, to: IsoDate): ShiftUnavailability[] {
    return (this.data.unavailability ?? []).filter((u) => u.date >= from && u.date <= to);
  }

  getRules(): Record<string, string> {
    // Tests that do not care start with no staff visibility cutoff; the real default (2027-01-11) is tested on its own.
    return { '員工可見班表起日': '2000-01-01', '員工可見請假起日': '2000-01-01', ...(this.data.rules ?? {}) };
  }

  setRule(name: string, value: string): void {
    this.data.rules = { ...(this.data.rules ?? {}), [name]: value };
  }

  listRequirements(): RequirementRow[] {
    return [...(this.data.requirements ?? [])];
  }

  listSpecialDays(from: IsoDate, to: IsoDate): SpecialDay[] {
    return (this.data.specialDays ?? []).filter((d) => d.date >= from && d.date <= to);
  }

  listPaidHolidays(from: IsoDate, to: IsoDate): PaidHoliday[] {
    return (this.data.paidHolidays ?? []).filter((d) => d.date >= from && d.date <= to);
  }

  listOvertime(from: IsoDate, to: IsoDate): OvertimeSignup[] {
    return (this.data.overtime ?? []).filter((o) => o.date >= from && o.date <= to).map((o) => ({ ...o }));
  }

  listShiftTimes(): ShiftTime[] {
    return [...(this.data.shiftTimes ?? [])];
  }

  listAttendance(from: IsoDate, to: IsoDate): AttendanceForm[] {
    return (this.data.attendance ?? []).filter((f) => f.date >= from && f.date <= to).map((f) => ({ ...f, shifts: [...f.shifts] }));
  }

  listPunches(from: IsoDate, to: IsoDate): Punch[] {
    return (this.data.punches ?? []).filter((p) => p.date >= from && p.date <= to).map((p) => ({ ...p }));
  }

  listProofs(): ProofPhoto[] {
    return (this.data.proofs ?? []).map((p) => ({ ...p }));
  }

  addProofs(items: ProofPhoto[]): void {
    this.data.proofs = [...(this.data.proofs ?? []), ...items.map((p) => ({ ...p }))];
  }

  updateProofs(items: ProofPhoto[]): void {
    const byId = new Map(items.map((p) => [p.id, p]));
    this.data.proofs = (this.data.proofs ?? []).map((p) => ({ ...(byId.get(p.id) ?? p) }));
  }

  listIssues(): IssueReport[] {
    return (this.data.issues ?? []).map((r) => ({ ...r }));
  }

  addIssue(item: IssueReport): void {
    this.data.issues = [...(this.data.issues ?? []), { ...item }];
  }

  updateIssues(items: IssueReport[]): void {
    const byId = new Map(items.map((r) => [r.id, r]));
    this.data.issues = (this.data.issues ?? []).map((r) => ({ ...(byId.get(r.id) ?? r) }));
  }

  listOwnerAway(): OwnerAway[] {
    return (this.data.ownerAway ?? []).map((a) => ({ ...a }));
  }

  replaceOwnerAway(items: OwnerAway[]): void {
    this.data.ownerAway = items.map((a) => ({ ...a }));
  }

  listBindingRequests(): BindingRequest[] {
    return (this.data.bindingRequests ?? []).map((r) => ({ ...r }));
  }

  listBindingDecisions(): BindingDecision[] {
    return (this.data.bindingDecisions ?? []).map((d) => ({ ...d }));
  }

  appendBindingDecisions(items: BindingDecision[]): void {
    this.data.bindingDecisions = [...(this.data.bindingDecisions ?? []), ...items.map((d) => ({ ...d }))];
  }

  listBoundDevices(): BoundDevice[] {
    return (this.data.boundDevices ?? []).map((d) => ({ ...d }));
  }

  listDeviceRevocations(): DeviceRevocation[] {
    return (this.data.deviceRevocations ?? []).map((d) => ({ ...d }));
  }

  appendDeviceRevocations(items: DeviceRevocation[]): void {
    this.data.deviceRevocations = [...(this.data.deviceRevocations ?? []), ...items.map((d) => ({ ...d }))];
  }

  listTimeBankAdjustments(): TimeBankAdjustment[] {
    return (this.data.timeBank ?? []).map((a) => ({ ...a }));
  }

  addTimeBankAdjustments(items: TimeBankAdjustment[]): void {
    this.data.timeBank = [...(this.data.timeBank ?? []), ...items.map((a) => ({ ...a }))];
  }

  listLeaveForms(from: IsoDate, to: IsoDate): LeaveForm[] {
    return (this.data.leaveForms ?? []).filter((f) => f.days.some((d) => d.date >= from && d.date <= to)).map(cloneLeaveForm);
  }

  addLeaveForms(forms: LeaveForm[]): void {
    this.data.leaveForms = [...(this.data.leaveForms ?? []), ...forms.map(cloneLeaveForm)];
  }

  updateLeaveForms(forms: LeaveForm[]): void {
    const byId = new Map(forms.map((f) => [f.id, f]));
    this.data.leaveForms = (this.data.leaveForms ?? []).map((f) => (byId.has(f.id) ? cloneLeaveForm(byId.get(f.id)!) : f));
  }

  replaceLeavePayroll(rows: LeavePayrollRow[]): void {
    this.data.leavePayroll = rows.map((r) => ({ ...r }));
  }

  /** The LeavePayroll tab as last written. */
  listLeavePayroll(): LeavePayrollRow[] {
    return (this.data.leavePayroll ?? []).map((r) => ({ ...r }));
  }

  addAttendance(forms: AttendanceForm[]): void {
    this.data.attendance = [...(this.data.attendance ?? []), ...forms.map((f) => ({ ...f }))];
  }

  updateAttendance(forms: AttendanceForm[]): void {
    const byId = new Map(forms.map((f) => [f.id, f]));
    this.data.attendance = (this.data.attendance ?? []).map((f) => (byId.has(f.id) ? { ...byId.get(f.id)! } : f));
  }

  listCoordinations(): Coordination[] {
    return (this.data.coordinations ?? []).map((c) => structuredClone(c));
  }

  addCoordination(item: Coordination): void {
    this.data.coordinations = [...(this.data.coordinations ?? []), structuredClone(item)];
  }

  updateCoordinations(items: Coordination[]): void {
    const byId = new Map(items.map((c) => [c.id, c]));
    this.data.coordinations = (this.data.coordinations ?? []).map((c) => structuredClone(byId.get(c.id) ?? c));
  }

  addOvertime(signups: OvertimeSignup[]): void {
    this.data.overtime = [...(this.data.overtime ?? []), ...signups.map((o) => ({ ...o }))];
  }

  updateOvertime(signups: OvertimeSignup[]): void {
    const byId = new Map(signups.map((o) => [o.id, o]));
    this.data.overtime = (this.data.overtime ?? []).map((o) => (byId.has(o.id) ? { ...byId.get(o.id)! } : o));
  }

  savePeriod(period: Period): void {
    this.data.periods = [...this.data.periods.filter((p) => p.id !== period.id), { ...period }];
  }

  replacePeriodRoster(periodId: string, entries: RosterEntry[]): void {
    this.data.roster = [...this.data.roster.filter((e) => e.periodId !== periodId), ...entries];
  }

  replacePeriodLeaves(periodId: string, leaves: LeaveRequest[]): void {
    this.data.leaves = [...(this.data.leaves ?? []).filter((l) => l.periodId !== periodId), ...leaves];
  }

  replacePeriodUnavailability(periodId: string, items: ShiftUnavailability[]): void {
    this.data.unavailability = [
      ...(this.data.unavailability ?? []).filter((u) => u.periodId !== periodId),
      ...items,
    ];
  }

  addUnavailability(items: ShiftUnavailability[]): void {
    this.data.unavailability = [...(this.data.unavailability ?? []), ...items.map((u) => ({ ...u }))];
  }

  removeUnavailability(items: ShiftUnavailability[]): void {
    const key = (u: ShiftUnavailability) => [u.periodId, u.staffId, u.date, u.shift].join('|');
    const gone = new Set(items.map(key));
    this.data.unavailability = (this.data.unavailability ?? []).filter((u) => !gone.has(key(u)));
  }

  addLeaves(leaves: LeaveRequest[]): void {
    this.data.leaves = [...(this.data.leaves ?? []), ...leaves.map((l) => ({ ...l }))];
  }

  updateLeaves(leaves: LeaveRequest[]): void {
    const byId = new Map(leaves.map((l) => [l.id, l]));
    this.data.leaves = (this.data.leaves ?? []).map((l) => (byId.has(l.id) ? { ...byId.get(l.id)! } : l));
  }

  appendAudits(entries: AuditEntry[]): void {
    this.data.audit = [...(this.data.audit ?? []), ...entries];
  }

  listNoticeKeys(): string[] {
    return (this.data.notices ?? []).map((n) => n.key);
  }

  appendNotices(entries: NoticeRecord[]): void {
    this.data.notices = [...(this.data.notices ?? []), ...entries];
  }

  listAuditsOf(targets: string[]): AuditEntry[] {
    return this.listAudit().filter((a) => targets.includes(a.target));
  }

  listAudit(): AuditEntry[] {
    return [...(this.data.audit ?? [])];
  }

  runExclusive<T>(fn: () => T): T {
    return fn();
  }
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Controllable clock. `now` starts at noon Taipei time on `today`. */
export class FixedClock implements Clock {
  private ms: number;

  constructor(today: IsoDate) {
    this.ms = Date.parse(`${today}T04:00:00Z`);
  }

  today(): IsoDate {
    // Taipei is UTC+8 with no DST.
    return new Date(this.ms + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
  }

  now(): number {
    return this.ms;
  }

  advanceDays(days: number): void {
    this.ms += days * DAY_MS;
  }

  /** Sets the instant, e.g. "2026-12-07T12:00:00+08:00". */
  at(iso: string): void {
    this.ms = Date.parse(iso);
  }
}

/**
 * Test double for Google: an "ID token" is the email itself, optionally
 * prefixed with "unverified:". The token "bad" fails verification.
 */
export class FakeIdentityVerifier implements IdentityVerifier {
  verify(idToken: string): { email: string; emailVerified: boolean } {
    if (idToken === 'bad') throw new Error('invalid token');
    const unverified = idToken.startsWith('unverified:');
    return { email: unverified ? idToken.slice('unverified:'.length) : idToken, emailVerified: !unverified };
  }
}

/** Test double for signed sessions: only tokens it issued can be read back. */
export class MemoryTokenService implements TokenService {
  private readonly issued = new Map<string, SessionClaims>();
  private seq = 0;

  issue(claims: SessionClaims): string {
    const token = `session-${++this.seq}`;
    this.issued.set(token, { ...claims });
    return token;
  }

  read(token: string): SessionClaims | null {
    return this.issued.get(token) ?? null;
  }
}

/** Test double for email: keeps every message; `quota` limits how many more may be sent. */
export class RecordingMailer implements Mailer {
  readonly sent: Mail[] = [];

  constructor(public quota = 100) {}

  send(mail: Mail): void {
    if (this.quota <= 0) throw new Error('quota exhausted');
    this.quota--;
    this.sent.push({ ...mail });
  }

  remainingQuota(): number {
    return this.quota;
  }
}

/** Outbox in memory: tests. */
export class MemoryOutbox implements MailOutbox {
  private readonly items = new Map<string, QueuedMail>();
  private next = 0;

  push(items: QueuedMail[]): void {
    for (const item of items) this.items.set(`m${++this.next}`, structuredClone(item));
  }

  list(): { id: string; item: QueuedMail }[] {
    return [...this.items].map(([id, item]) => ({ id, item: structuredClone(item) }));
  }

  remove(ids: string[]): void {
    for (const id of ids) this.items.delete(id);
  }
}

/** Photos kept in memory: tests and the offline demo. */
export class MemoryPhotoStore implements PhotoStore {
  readonly files = new Map<string, StoredPhoto & { name: string }>();
  private next = 1;

  save(name: string, photo: StoredPhoto): string {
    const id = `file-${this.next++}`;
    this.files.set(id, { ...photo, name });
    return id;
  }

  read(fileId: string): StoredPhoto {
    const f = this.files.get(fileId);
    if (!f) throw new Error(`no file ${fileId}`);
    return { mimeType: f.mimeType, base64: f.base64 };
  }

  remove(fileId: string): void {
    this.files.delete(fileId);
  }
}
