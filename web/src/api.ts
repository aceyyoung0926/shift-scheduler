import {
  FakeIdentityVerifier,
  FixedClock,
  InMemoryRepository,
  MemoryPhotoStore,
  MemoryTokenService,
  RecordingMailer,
} from '../../src/adapters/memory/InMemoryRepository';
import { handleRequest, type ApiRequest, type ApiResponse } from '../../src/app/api';
import type { LoginResult, Viewer } from '../../src/app/auth';
import type { ActAsTarget } from '../../src/app/impersonation';
import type { Banner } from '../../src/app/banners';
import type { ErrorCode } from '../../src/app/errors';
import type { PeriodGrid } from '../../src/app/getPeriodGrid';
import type { ImportPayload, ImportResult } from '../../src/app/importPeriod';
import type { BatchResult, DayEntry, RegistrationView } from '../../src/app/leave';
import type { CoordinationResult } from '../../src/app/coordination';
import type { LeaveOverview } from '../../src/app/leaveAdmin';
import type { PreLeaveCell, PreLeaveMark, PreLeaveOvertime, PreLeaveView } from '../../src/app/preLeave';
import type { AnnualFillPlan, AnnualFillResult, AnnualRow } from '../../src/app/annualLeave';
import type { ChangeOp, ChangesResult, DraftView, EditResult, LiteEditResult, PublishResult, RestoreResult } from '../../src/app/rosterAdmin';
import type { WeekRoster } from '../../src/app/getWeekRoster';
import type { YearStats } from '../../src/app/yearStats';
import type { AttendanceAdminView, AttendanceView, DayShift } from '../../src/app/attendance';
import type { AttendanceForm } from '../../src/domain/types';
import type { TimeBankAdminView, TimeBankView } from '../../src/app/timeBank';
import type { AppearanceView } from '../../src/app/appearance';
import type { AppearancePatch } from '../../src/domain/appearance';
import type { OwnerAwayInput, OwnerAwayView } from '../../src/app/ownerAway';
import type { BindingApprovalView, BoundDevicesView } from '../../src/app/bindingApproval';
import type { AttendanceFields } from './attendancePage';
import type { CancelResult, LeaveDay, LeaveFormAdminView, LeaveFormView } from '../../src/app/leaveForms';
import type { LeaveForm } from '../../src/domain/types';
import type { LeaveFormFields, OwnerChoice } from './leaveFormPage';
import type { Deps, StoredPhoto } from '../../src/app/ports';
import type { ProofInfo } from '../../src/app/proofs';
import type { ProofApi } from './proofPhotos';
import type { AdminIssuesView, MyIssuesView } from '../../src/app/issues';
import type { IssueApi } from './issuePage';
import { addDays } from '../../src/domain/dates';
import type { LeaveType, OvertimeSignup, ShiftCode } from '../../src/domain/types';
import type { OvertimeEntry } from '../../src/app/overtime';
import { buildDemoData } from '../../src/demo/seed';
import { OFFLINE_WRITE_MESSAGE, RosterCache, clearRosterCache, isWriteAction } from './offline';

const GAS_URL: string = import.meta.env.VITE_GAS_URL ?? '';

/** True when no Apps Script URL was configured at build time. */
export const isDemo = !GAS_URL;

export class ApiError extends Error {
  constructor(
    readonly code: ErrorCode | 'NETWORK' | 'OFFLINE',
    message: string,
  ) {
    super(message);
  }
}

export function taipeiToday(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' }).format(new Date());
}

// ---- session (kept on this device for 30 days) ----

const SESSION_KEY = 'session';

export interface Session {
  token: string;
  expiresAt: number;
  viewer: Viewer;
}

export function loadSession(): Session | null {
  try {
    const s = JSON.parse(localStorage.getItem(SESSION_KEY) ?? 'null') as Session | null;
    return s && s.expiresAt > Date.now() ? s : null;
  } catch {
    return null;
  }
}

export function clearSession(): void {
  setActing(null);
  localStorage.removeItem(SESSION_KEY);
  clearRosterCache(localStorage);
}

/** True while the device reports no network. */
export const isOffline = (): boolean => !isDemo && !navigator.onLine;

/** Rosters last loaded by this person, for showing at once and offline. */
export function rosterCache(session: Session): RosterCache {
  return new RosterCache(localStorage, session.viewer.email);
}

// ---- 模擬使用者 (the 主管 acting as someone) ----
// Kept per tab (sessionStorage): closing the tab or signing out ends it. It is only
// a request parameter; the server re-checks that the real session is the 主管 every time.

const ACTING_KEY = 'actingAs';

export interface Acting {
  /** Staff id, or 'manager'. */
  id: string;
  name: string;
}

let acting: Acting | null = loadActing();

function loadActing(): Acting | null {
  try {
    const a = JSON.parse(sessionStorage.getItem(ACTING_KEY) ?? 'null') as Acting | null;
    return a && typeof a.id === 'string' && a.id ? a : null;
  } catch {
    return null;
  }
}

export const getActing = (): Acting | null => acting;

function setActing(next: Acting | null): void {
  acting = next;
  try {
    if (next) sessionStorage.setItem(ACTING_KEY, JSON.stringify(next));
    else sessionStorage.removeItem(ACTING_KEY);
  } catch {
    // storage blocked: acting then lasts until reload only
  }
}

/** Actions that must go out as the real person (the server refuses them with actAs). */
const REAL_ONLY = new Set(['login', 'actAsTargets', 'startActingAs', 'endActingAs']);

export const actAsApi = (session: Session) => ({
  targets: () => call<ActAsTarget[]>({ action: 'actAsTargets', token: session.token }),
});

/** Starts acting as `target`; returns the session as that person sees it (not stored). */
export async function startActing(session: Session, target: Pick<ActAsTarget, 'id' | 'name'>): Promise<Session> {
  const viewer = await call<Viewer>({ action: 'startActingAs', token: session.token, target: target.id });
  clearRosterCache(localStorage);
  setActing({ id: target.id, name: target.name });
  return { ...session, viewer };
}

/** Ends acting; returns the real session. */
export async function stopActing(session: Session): Promise<Session> {
  const a = acting;
  if (a) {
    try {
      await call<null>({ action: 'endActingAs', token: session.token, target: a.id });
    } catch {
      // the end note is best effort; leaving must always work
    }
  }
  setActing(null);
  clearRosterCache(localStorage);
  return loadSession() ?? session;
}

// ---- transport ----

let demoDeps: Deps | undefined;

async function call<T>(req: ApiRequest): Promise<T> {
  if (acting && req.token && !REAL_ONLY.has(req.action ?? '')) req = { ...req, actAs: acting.id };
  let res: ApiResponse;
  if (isDemo) {
    // Offline demo: the same application service runs in the browser.
    const today = taipeiToday();
    demoDeps ??= {
      // Demo period started 10 days ago, so next period's registration is open.
      repo: new InMemoryRepository({
        ...buildDemoData(addDays(today, -10)),
        rules: { ...buildDemoData(addDays(today, -10)).rules, '店長 email': 'manager@example.com', '主管 email': 'owner@example.com', '店長本人（Staff id）': 'p1', '主管姓名': '示範主管', '手機核准人（Staff id，逗號分隔）': 'p1,T01', '主管打卡 id': 'T01' },
      }),
      clock: new FixedClock(today),
      identity: new FakeIdentityVerifier(),
      tokens: new MemoryTokenService(),
      mailer: new RecordingMailer(),
      appUrl: location.href,
      photos: new MemoryPhotoStore(),
    };
    res = handleRequest(demoDeps, req);
  } else {
    // Never queue a change while offline: say so and let the person retry.
    if (isOffline() && isWriteAction(req.action ?? '')) throw new ApiError('OFFLINE', OFFLINE_WRITE_MESSAGE);
    let r: Response;
    try {
      // text/plain keeps this a "simple" request: no CORS preflight, which
      // Apps Script cannot answer.
      r = await fetch(GAS_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(req),
        redirect: 'follow',
      });
    } catch {
      throw new ApiError('NETWORK', '連不上伺服器，請檢查網路');
    }
    if (!r.ok) throw new ApiError('NETWORK', `伺服器錯誤（HTTP ${r.status}）`);
    res = await r.json();
  }
  if (!res.ok) {
    if (res.error.code === 'UNAUTHENTICATED' || res.error.code === 'NOT_ON_LIST') clearSession();
    throw new ApiError(res.error.code, res.error.message);
  }
  return res.data as T;
}

export async function login(idToken: string): Promise<Session> {
  const result = await call<LoginResult>({ action: 'login', idToken });
  const session: Session = { token: result.token, expiresAt: result.expiresAt, viewer: result.viewer };
  localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  return session;
}

/**
 * Re-reads who this session belongs to (name, 店長 / 主管 rights), which may
 * have changed since sign-in, and keeps the stored copy in step.
 */
export async function refreshViewer(session: Session): Promise<Session> {
  const viewer = await call<Viewer>({ action: 'me', token: session.token });
  const next: Session = { ...session, viewer };
  // While acting, `viewer` is the target's: never store it as this device's sign-in.
  if (!acting) localStorage.setItem(SESSION_KEY, JSON.stringify(next));
  return next;
}

/** `upcoming`: this version shows unpublished periods as a calendar; `forms`: and 請假單 leave (an older server ignores both). */
export function fetchWeekRoster(session: Session, week: string | undefined): Promise<WeekRoster> {
  return call<WeekRoster>({ action: 'weekRoster', token: session.token, week, upcoming: '1' });
}

export function fetchBanners(session: Session): Promise<Banner[]> {
  return call<Banner[]>({ action: 'banners', token: session.token });
}

export function fetchPeriodGrid(session: Session, periodId: string | undefined): Promise<PeriodGrid> {
  return call<PeriodGrid>({ action: 'periodGrid', token: session.token, periodId, upcoming: '1', forms: '1' });
}

export function fetchYearStats(session: Session, year: number | undefined, month: number | null): Promise<YearStats> {
  return call<YearStats>({
    action: 'yearStats',
    token: session.token,
    year: year ? String(year) : undefined,
    month: month ? String(month) : undefined,
  });
}

export function importPeriod(session: Session, payload: ImportPayload, dryRun: boolean): Promise<ImportResult> {
  return call<ImportResult>({
    action: 'adminImportPeriod',
    token: session.token,
    payload: JSON.stringify(payload),
    dryRun: String(dryRun),
  });
}

export const leaveApi = (session: Session) => ({
  registration: () => call<RegistrationView>({ action: 'registration', token: session.token }),
  dayList: (date: string) => call<DayEntry[]>({ action: 'dayRegistrations', token: session.token, date }),
  registerMany: (dates: string[], type: LeaveType) =>
    call<BatchResult[]>({ action: 'registerLeaves', token: session.token, dates: dates.join(','), type }),
  cancelMany: (leaveIds: string[]) =>
    call<BatchResult[]>({ action: 'cancelLeaves', token: session.token, leaveIds: leaveIds.join(',') }),
  // off = the shift NOT worked: early = 休早班, late = 休晚班.
  registerShiftOffs: (dates: string[], off: ShiftCode) =>
    call<BatchResult[]>({ action: 'registerShiftOffs', token: session.token, dates: dates.join(','), off }),
  cancelShiftOffs: (marks: { date: string; off: ShiftCode }[]) =>
    call<BatchResult[]>({ action: 'cancelShiftOffs', token: session.token, marks: marks.map((m) => `${m.date}:${m.off}`).join(',') }),
  overtimeList: (date: string) => call<OvertimeEntry[]>({ action: 'dayOvertime', token: session.token, date }),
  signupOvertime: (date: string, shift: ShiftCode) =>
    call<OvertimeSignup>({ action: 'signupOvertime', token: session.token, date, shift }),
  cancelOvertime: (signupId: string) => call<OvertimeSignup>({ action: 'cancelOvertime', token: session.token, signupId }),
  requestCoordination: (date: string, type: LeaveType, message: string) =>
    call<CoordinationResult>({ action: 'requestCoordination', token: session.token, date, type, message }),
  answerCoordination: (coordinationId: string, answer: 'agree' | 'refuse') =>
    call<CoordinationResult>({ action: 'answerCoordination', token: session.token, coordinationId, answer }),
  withdrawCoordination: (coordinationId: string) =>
    call<CoordinationResult>({ action: 'withdrawCoordination', token: session.token, coordinationId }),
});

export const adminLeaveApi = (session: Session) => ({
  overview: () => call<LeaveOverview>({ action: 'adminLeaveOverview', token: session.token }),
  approve: (ids: string[]) => call<BatchResult[]>({ action: 'adminApproveLeaves', token: session.token, leaveIds: ids.join(',') }),
  reject: (ids: string[]) => call<BatchResult[]>({ action: 'adminRejectLeaves', token: session.token, leaveIds: ids.join(',') }),
  registerFor: (staffId: string, dates: string[], type: LeaveType) =>
    call<BatchResult[]>({ action: 'adminRegisterLeaves', token: session.token, staffId, dates: dates.join(','), type }),
  cancelFor: (ids: string[]) => call<BatchResult[]>({ action: 'adminCancelLeaves', token: session.token, leaveIds: ids.join(',') }),
  decideCoordination: (coordinationId: string, decision: 'approve' | 'decline') =>
    call<CoordinationResult>({ action: 'adminDecideCoordination', token: session.token, coordinationId, decision }),
});

export const preLeaveApi = (session: Session) => ({
  view: (periodId?: string) => call<PreLeaveView>({ action: 'adminPreLeave', token: session.token, periodId }),
  set: (p: { periodId: string; staffId: string; date: string; mark: PreLeaveMark | '' }) =>
    call<{ cell: PreLeaveCell | null; overtime: PreLeaveOvertime | null }>({ action: 'adminSetPreLeave', token: session.token, ...p }),
});

export const adminRosterApi = (session: Session) => ({
  draft: (periodId?: string) => call<DraftView>({ action: 'adminDraft', token: session.token, periodId }),
  // role = 藥師排班 / 助理排班 (only that role is planned again).
  autoSchedule: (periodId: string, role: 'pharmacist' | 'assistant') => call<DraftView>({ action: 'adminAutoSchedule', token: session.token, periodId, role }),
  // lite: only the touched cells come back (an older server ignores it and sends the whole draft).
  edit: (p: { periodId: string; date: string; shift: ShiftCode; from?: string; to?: string; makeup?: 'yes' }) =>
    call<EditResult | LiteEditResult>({ action: 'adminEditRoster', token: session.token, lite: 'yes', ...p }),
  // The staged drag-and-drop moves in one request (all or nothing).
  applyChanges: (periodId: string, ops: ChangeOp[]) =>
    call<ChangesResult>({ action: 'adminApplyRosterChanges', token: session.token, periodId, ops: JSON.stringify(ops) }),
  publish: (periodId: string) => call<PublishResult>({ action: 'adminPublishRoster', token: session.token, periodId }),
  restore: (periodId: string, at: string) => call<RestoreResult>({ action: 'adminRestoreRoster', token: session.token, periodId, at }),
  // 移除手排 (cell omitted: every hand-set cell) / 取消手排 of one cell: the mark only, shift and person stay.
  clearManual: (periodId: string, cell?: { date: string; shift: ShiftCode; staffId: string }) =>
    call<DraftView>({ action: 'adminClearManual', token: session.token, periodId, ...(cell ?? {}) }),
  annualPreview: (periodId: string) => call<AnnualFillPlan>({ action: 'adminAnnualFillPreview', token: session.token, periodId }),
  fillAnnual: (periodId: string, fill: Record<string, number>) =>
    call<AnnualFillResult>({ action: 'adminFillAnnual', token: session.token, periodId, fill: JSON.stringify(fill) }),
});

export const annualApi = (session: Session) => ({
  set: (p: { periodId: string; staffId: string; adjust?: string; reserve?: 'yes' | 'no' }) =>
    call<AnnualRow>({ action: 'adminSetAnnual', token: session.token, ...p }),
});

export const attendanceApi = (session: Session) => ({
  day: (date: string) => call<DayShift>({ action: 'attendanceDay', token: session.token, date }),
  mine: () => call<AttendanceView[]>({ action: 'myAttendance', token: session.token }),
  submit: (f: AttendanceFields) => call<AttendanceForm>({ action: 'submitAttendance', token: session.token, ...f }),
  resubmit: (formId: string, f: AttendanceFields) =>
    call<AttendanceForm>({ action: 'resubmitAttendance', token: session.token, formId, ...f }),
  withdraw: (formId: string) => call<AttendanceForm>({ action: 'withdrawAttendance', token: session.token, formId }),
});

export const timeBankApi = (session: Session) => ({
  mine: () => call<TimeBankView>({ action: 'myTimeBank', token: session.token }),
  all: () => call<TimeBankAdminView>({ action: 'adminTimeBank', token: session.token }),
  adjust: (p: { staffId: string; minutes: string; reason: string; date: string }) =>
    call<TimeBankAdminView>({ action: 'adminAdjustTimeBank', token: session.token, ...p }),
});

export const appearanceApi = (session: Session) => ({
  get: () => call<AppearanceView>({ action: 'appearance', token: session.token }),
  /** `settings` = only what differs from the defaults; null = restore the defaults. */
  save: (settings: AppearancePatch | null) =>
    call<AppearanceView>({ action: 'saveAppearance', token: session.token, settings: settings ? JSON.stringify(settings) : '' }),
});

export const ownerAwayApi = (session: Session) => ({
  list: () => call<OwnerAwayView>({ action: 'ownerAway', token: session.token }),
  save: (p: OwnerAwayInput) => call<OwnerAwayView>({ action: 'saveOwnerAway', token: session.token, ...p }),
  remove: (id: string) => call<OwnerAwayView>({ action: 'deleteOwnerAway', token: session.token, id }),
});

export const bindingApprovalApi = (session: Session) => ({
  list: () => call<BindingApprovalView>({ action: 'bindingApprovals', token: session.token }),
  decide: (id: string, requestedAt: string, decision: 'approve' | 'reject') =>
    call<BindingApprovalView>({ action: 'decideBindingApproval', token: session.token, id, requestedAt, decision }),
  devices: () => call<BoundDevicesView>({ action: 'boundDevices', token: session.token }),
  revoke: (deviceId: string, staffId: string, reason: string) =>
    call<BoundDevicesView>({ action: 'revokeBoundDevice', token: session.token, deviceId, staffId, reason }),
});

export const adminAttendanceApi = (session: Session) => ({
  day: (date: string, staffId: string) => call<DayShift>({ action: 'adminAttendanceDay', token: session.token, date, staffId }),
  list: (month?: string) => call<AttendanceAdminView>({ action: 'adminAttendance', token: session.token, month }),
  review: (formId: string, decision: 'approve' | 'return' | 'reject', note: string, proofSeen: boolean, seenUpdate: string) =>
    call<AttendanceForm>({ action: 'reviewAttendance', token: session.token, formId, decision, note, proofSeen: proofSeen ? 'yes' : '', seenUpdate }),
  fileFor: (staffId: string, f: AttendanceFields) =>
    call<AttendanceForm>({ action: 'adminFileAttendance', token: session.token, staffId, ...f }),
  edit: (formId: string, f: AttendanceFields, seenUpdate: string) =>
    call<AttendanceForm>({ action: 'editAttendance', token: session.token, formId, ...f, seenUpdate }),
  void: (formId: string, note: string, seenUpdate: string) =>
    call<AttendanceForm>({ action: 'voidAttendance', token: session.token, formId, note, seenUpdate }),
});

export const leaveFormApi = (session: Session) => ({
  day: (date: string, formId?: string) => call<LeaveDay>({ action: 'leaveFormDay', token: session.token, date, formId }),
  mine: () => call<LeaveFormView[]>({ action: 'myLeaveForms', token: session.token }),
  submit: (f: LeaveFormFields) => call<LeaveForm>({ action: 'submitLeaveForm', token: session.token, ...f }),
  resubmit: (formId: string, f: LeaveFormFields) => call<LeaveForm>({ action: 'resubmitLeaveForm', token: session.token, formId, ...f }),
  withdraw: (formId: string) => call<LeaveForm>({ action: 'withdrawLeaveForm', token: session.token, formId }),
});

export const adminLeaveFormApi = (session: Session) => ({
  day: (date: string, staffId: string) => call<LeaveDay>({ action: 'adminLeaveFormDay', token: session.token, date, staffId }),
  list: (month?: string) => call<LeaveFormAdminView>({ action: 'adminLeaveForms', token: session.token, month }),
  review: (formId: string, decision: 'approve' | 'return' | 'reject', note: string, proofSeen = false) =>
    call<LeaveForm>({ action: 'reviewLeaveForm', token: session.token, formId, decision, note, proofSeen: proofSeen ? 'yes' : '' }),
  fileFor: (staffId: string, f: LeaveFormFields) => call<LeaveForm>({ action: 'adminFileLeaveForm', token: session.token, staffId, ...f }),
  cancel: (formId: string, note: string, dates: string[]) =>
    call<CancelResult>({ action: 'adminCancelLeaveForm', token: session.token, formId, note, dates: dates.join(',') }),
  ownerApprove: (formId: string, c: OwnerChoice, note: string) =>
    call<LeaveForm>({ action: 'reviewLeaveForm', token: session.token, formId, decision: 'approve', note, ...c }),
  change: (formId: string, c: OwnerChoice, note: string) => call<LeaveForm>({ action: 'changeLeaveForm', token: session.token, formId, note, ...c }),
});

export const proofApi = (session: Session): ProofApi => ({
  add: (formType, formId, photo) =>
    call<ProofInfo>({ action: 'addProof', token: session.token, formType, formId, mimeType: photo.mimeType, data: photo.data }),
  remove: (proofId) => call<unknown>({ action: 'removeProof', token: session.token, proofId }),
  photo: (proofId) => call<StoredPhoto>({ action: 'proofPhoto', token: session.token, proofId }),
});

export const issueApi = (session: Session): IssueApi => ({
  mine: () => call<MyIssuesView>({ action: 'myIssues', token: session.token }),
  submit: (p) => call<{ id: string }>({ action: 'submitIssue', token: session.token, ...p }),
  seen: (upTo) => call<unknown>({ action: 'markIssuesSeen', token: session.token, upTo }),
  all: () => call<AdminIssuesView>({ action: 'adminIssues', token: session.token }),
  handle: (p) => call<AdminIssuesView>({ action: 'adminHandleIssue', token: session.token, ...p }),
  addPhoto: (issueId, photo) =>
    call<ProofInfo>({ action: 'addIssuePhoto', token: session.token, issueId, mimeType: photo.mimeType, data: photo.data }),
  photo: (photoId) => call<StoredPhoto>({ action: 'issuePhoto', token: session.token, photoId }),
  removePhoto: (photoId) => call<unknown>({ action: 'removeIssuePhoto', token: session.token, photoId }),
});

/** Demo only: which fictional colleague to "sign in" as (?me=a2, default a1). */
export function demoEmail(): string {
  const me = new URLSearchParams(location.search).get('me') ?? 'a1';
  if (me === 'owner') return 'owner@example.com';
  const staff = buildDemoData(taipeiToday()).staff.find((s) => s.id === me);
  return staff?.email ?? 'manager@example.com';
}
