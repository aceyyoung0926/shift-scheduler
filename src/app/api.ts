import { cutoffsFor } from './visibility';
import { authenticate, login, requireAdmin, requireManager, requireOwner, requireScheduler, type Viewer } from './auth';
import { getBanners } from './banners';
import { AppError, type ErrorCode } from './errors';
import type { Role } from '../domain/types';
import { getPeriodGrid } from './getPeriodGrid';
import { getWeekRoster } from './getWeekRoster';
import { importPeriod, type ImportPayload } from './importPeriod';
import {
  cancelLeave,
  cancelLeaves,
  getDayRegistrations,
  getRegistration,
  parseLeaveType,
  registerLeave,
  registerLeaves,
} from './leave';
import { answerCoordination, decideCoordination, getCoordinations, getEscalated, requestCoordination, withdrawCoordination } from './coordination';
import { getPreLeave, setPreLeave } from './preLeave';
import { cancelShiftOffs, registerShiftOffs } from './shiftOff';
import { cancelOvertime, getDayOvertime, signupOvertime } from './overtime';
import { cancelFor, decideLeaves, getLeaveOverview, registerFor } from './leaveAdmin';
import { applyRosterChanges, type ChangeOp, autoSchedule, editRoster, editRosterLite, getDraft, managedPeriod, publishRoster, restoreRosterSnapshot, clearManualMarks } from './rosterAdmin';
import { fillAnnual, previewAnnualFill, setAnnual } from './annualLeave';
import { getYearStats } from './yearStats';
import {
  decideAttendance,
  editAttendance,
  fileAttendanceFor,
  getAttendanceAdmin,
  getAttendanceDay,
  getMyAttendance,
  resubmitAttendance,
  submitAttendance,
  voidAttendance,
  withdrawAttendance,
  type AttendanceInput,
} from './attendance';
import { parseDecision } from './forms';
import {
  notifyAttendanceDecided,
  notifyAttendanceSent,
  notifyLeaveFormCancelled,
  notifyLeaveFormDecided,
  notifyLeaveFormSent,
} from './formNotices';
import {
  cancelLeaveForm,
  changeApprovedLeaveForm,
  decideLeaveForm,
  fileLeaveFormFor,
  getLeaveDay,
  getLeaveFormAdmin,
  getMyLeaveForms,
  resubmitLeaveForm,
  submitLeaveForm,
  withdrawLeaveForm,
  type LeaveFormInput,
  type OwnerChoiceInput,
} from './leaveForms';
import { adjustTimeBank, getMyTimeBank, getTimeBankAdmin } from './timeBank';
import { addProof, getProof, removeProof } from './proofs';
import { addIssuePhoto, getAdminIssues, getIssuePhoto, getMyIssues, handleIssue, markIssuesSeen, removeIssuePhoto, submitIssue } from './issues';
import { getAppearance, saveAppearance } from './appearance';
import { deleteOwnerAway, getOwnerAway, saveOwnerAway } from './ownerAway';
import { decideBindingApproval, getBindingApprovals, getBoundDevices, revokeBoundDevice } from './bindingApproval';
import { BLOCKED_WHILE_ACTING, actingActor, actingDeps, listTargets, resolveTarget } from './impersonation';

const list = (raw: string | undefined) => (raw ?? '').split(',').map((d) => d.trim()).filter(Boolean);

/** 藥師排班 / 助理排班: the role a re-run is limited to (blank = the whole period). */
function scheduleScope(raw: string | undefined): Role | undefined {
  if (!raw) return undefined;
  if (raw === 'pharmacist' || raw === 'assistant') return raw;
  throw new AppError('INVALID_INPUT', 'role 要是 pharmacist 或 assistant');
}
import type { Deps } from './ports';

export type ApiResponse<T = unknown> =
  | { ok: true; data: T }
  | { ok: false; error: { code: ErrorCode; message: string } };

/** A request as sent by the PWA: action name, session token, and parameters. */
export interface ApiRequest {
  action?: string;
  token?: string;
  [param: string]: string | undefined;
}

type Handler = (deps: Deps, viewer: Viewer, req: ApiRequest) => unknown;

/** Actions any signed-in person may call. */
const staffActions: Record<string, Handler> = {
  me: (_deps, viewer) => viewer,
  banners: (deps, viewer) => getBanners(deps, viewer),
  // 顏色與格線設定 as saved by the 主管 (everyone's tables use it).
  appearance: (deps) => getAppearance(deps),
  // upcoming = 1: colleagues also get periods whose roster is not published, as a calendar with the registered leave
  // (upcoming.ts). An app from before 2026-12-24 does not send it and gets published periods only, as it expects.
  // Its published days then also say who is off (`away`).
  weekRoster: (deps, viewer, req) => {
    const cut = cutoffsFor(deps, viewer);
    return getWeekRoster(deps, {
      week: req.week || undefined,
      me: viewer.staffId ?? undefined,
      visibleFrom: cut?.roster,
      leaveFrom: cut && req.upcoming === '1' ? cut.leave : undefined,
    });
  },
  // forms = 1: the app can draw 請假單 leave in a cell.
  periodGrid: (deps, viewer, req) => getPeriodGrid(deps, viewer, { periodId: req.periodId || undefined, upcoming: req.upcoming === '1', forms: req.forms === '1' }),
  // year: YYYY, default this year; month: 1–12, blank = whole year.
  // Colleagues get their own rows, the 店長 everyone without pay / 全勤, the 主管 everything.
  yearStats: (deps, viewer, req) => getYearStats(deps, viewer, { year: req.year || undefined, month: req.month || undefined }),
  registration: (deps, viewer) => ({ ...getRegistration(deps, viewer), coordination: getCoordinations(deps, viewer) }),
  dayRegistrations: (deps, viewer, req) => getDayRegistrations(deps, viewer, req.date),
  registerLeave: (deps, viewer, req) => registerLeave(deps, viewer, req.date, parseLeaveType(req.type)),
  // dates: comma-separated YYYY-MM-DD list; type: designated | special | annual.
  registerLeaves: (deps, viewer, req) => registerLeaves(deps, viewer, list(req.dates), parseLeaveType(req.type)),
  cancelLeave: (deps, viewer, req) => cancelLeave(deps, viewer, req.leaveId),
  // leaveIds: comma-separated leave ids.
  cancelLeaves: (deps, viewer, req) => cancelLeaves(deps, viewer, list(req.leaveIds)),
  // 協調需求 on a full day (docs/leave-coordination.md). The service checks who may: anyone for themself,
  // only an asked colleague answers (answer: agree | refuse), only the applicant withdraws.
  requestCoordination: (deps, viewer, req) => requestCoordination(deps, viewer, { date: req.date, type: parseLeaveType(req.type), message: req.message }),
  answerCoordination: (deps, viewer, req) => answerCoordination(deps, viewer, req.coordinationId, req.answer),
  withdrawCoordination: (deps, viewer, req) => withdrawCoordination(deps, viewer, req.coordinationId),
  // 單班休 (own only, effective at once). dates: comma-separated; off: the shift NOT worked, early = 休早班, late = 休晚班.
  registerShiftOffs: (deps, viewer, req) => registerShiftOffs(deps, viewer, list(req.dates), req.off),
  // marks: comma-separated "YYYY-MM-DD:early|late".
  cancelShiftOffs: (deps, viewer, req) => cancelShiftOffs(deps, viewer, list(req.marks)),
  dayOvertime: (deps, viewer, req) => getDayOvertime(deps, viewer, req.date),
  // shift: early | late.
  signupOvertime: (deps, viewer, req) => signupOvertime(deps, viewer, req.date, req.shift),
  cancelOvertime: (deps, viewer, req) => cancelOvertime(deps, viewer, req.signupId),
  // 出勤異常申請. Form fields: see attendanceInput.
  attendanceDay: (deps, viewer, req) => getAttendanceDay(deps, viewer, req.date),
  myAttendance: (deps, viewer) => getMyAttendance(deps, viewer),
  submitAttendance: (deps, viewer, req) => notifyAttendanceSent(deps, viewer, submitAttendance(deps, viewer, attendanceInput(req))),
  resubmitAttendance: (deps, viewer, req) =>
    notifyAttendanceSent(deps, viewer, resubmitAttendance(deps, viewer, req.formId, attendanceInput(req))),
  withdrawAttendance: (deps, viewer, req) => withdrawAttendance(deps, viewer, req.formId),
  // 請假單. Form fields: see leaveFormInput; formId on leaveFormDay = the form being fixed.
  leaveFormDay: (deps, viewer, req) => getLeaveDay(deps, viewer, req.date, { formId: req.formId || undefined }),
  myLeaveForms: (deps, viewer) => getMyLeaveForms(deps, viewer),
  submitLeaveForm: (deps, viewer, req) => notifyLeaveFormSent(deps, viewer, submitLeaveForm(deps, viewer, leaveFormInput(req))),
  resubmitLeaveForm: (deps, viewer, req) =>
    notifyLeaveFormSent(deps, viewer, resubmitLeaveForm(deps, viewer, req.formId, leaveFormInput(req))),
  withdrawLeaveForm: (deps, viewer, req) => withdrawLeaveForm(deps, viewer, req.formId),
  // 預存時數: the viewer's own account (enabled: false when not in use).
  myTimeBank: (deps, viewer) => getMyTimeBank(deps, viewer),
  // 證明照片 (the service checks who may: applicant, 店長, 主管). formType: attendance | leave;
  // mimeType: image/jpeg | image/png | image/webp; data: base64 bytes.
  addProof: (deps, viewer, req) =>
    addProof(deps, viewer, { formType: req.formType, formId: req.formId, mimeType: req.mimeType, data: req.data }),
  removeProof: (deps, viewer, req) => removeProof(deps, viewer, req.proofId),
  proofPhoto: (deps, viewer, req) => getProof(deps, viewer, req.proofId),
  // 問題回報 (docs/issue-reports.md): own reports only. requestId: made by the page, one per report (twice = one report);
  // category: roster | punch | leave | login | other. Who sends it is the signed-in person, never a parameter.
  myIssues: (deps, viewer) => getMyIssues(deps, viewer),
  submitIssue: (deps, viewer, req) =>
    submitIssue(deps, viewer, { requestId: req.requestId, category: req.category, text: req.text, page: req.page, device: req.device }),
  // upTo: the newest updatedAt the page showed.
  markIssuesSeen: (deps, viewer, req) => markIssuesSeen(deps, viewer, req.upTo),
  // Photos of a report: the service checks who may (the reporter, 店長, 主管).
  addIssuePhoto: (deps, viewer, req) => addIssuePhoto(deps, viewer, { issueId: req.issueId, mimeType: req.mimeType, data: req.data }),
  issuePhoto: (deps, viewer, req) => getIssuePhoto(deps, viewer, req.photoId),
  removeIssuePhoto: (deps, viewer, req) => removeIssuePhoto(deps, viewer, req.photoId),
};

const attendanceInput = (req: ApiRequest): AttendanceInput => ({
  date: req.date,
  late: req.late,
  early: req.early,
  makeupDate: req.makeupDate,
  makeupFrom: req.makeupFrom,
  makeupTo: req.makeupTo,
  reasonKind: req.reasonKind,
  reason: req.reason,
});

const leaveFormInput = (req: ApiRequest): LeaveFormInput => ({
  kind: req.kind,
  dates: req.dates,
  from: req.from,
  to: req.to,
  substitutes: req.substitutes,
  reason: req.reason,
});

const ownerChoice = (req: ApiRequest): OwnerChoiceInput => ({ kind: req.kind, pay: req.pay, deduct: req.deduct });

/** Actions open to the 店長 and the 主管: read-only views, plus the 預排休 grid. */
const adminViewActions: Record<string, Handler> = {
  // Full staff list including emails.
  adminListStaff: (deps) => deps.repo.listStaff(),
  adminLeaveOverview: (deps, viewer, req) => ({ ...getLeaveOverview(deps, req.periodId || undefined), coordination: getEscalated(deps, viewer) }),
  // 預排休 grid of one period (default: the one being registered for). The 店長 and the 主管 both fill it.
  adminPreLeave: (deps, _viewer, req) => getPreLeave(deps, req.periodId || undefined),
  // 預排休 one cell: the 店長 AND the 主管 may set it (the audit actor is whoever is signed in).
  // mark: designated | special | annual | earlyOnly | lateOnly | overtimeEarly | overtimeLate; blank = clear.
  adminSetPreLeave: (deps, viewer, req) =>
    setPreLeave(deps, viewer, { periodId: req.periodId || undefined, staffId: req.staffId, date: req.date, mark: req.mark }),
  adminDraft: (deps, viewer, req) => getDraft(deps, viewer, req.periodId || undefined),
  // month: YYYY-MM, default this month.
  adminAttendance: (deps, viewer, req) => getAttendanceAdmin(deps, viewer, req.month || undefined),
  adminAttendanceDay: (deps, viewer, req) => getAttendanceDay(deps, viewer, req.date, req.staffId),
  adminTimeBank: (deps) => getTimeBankAdmin(deps),
  // month: YYYY-MM, default this month.
  adminLeaveForms: (deps, viewer, req) => getLeaveFormAdmin(deps, viewer, req.month || undefined),
  adminLeaveFormDay: (deps, viewer, req) =>
    getLeaveDay(deps, viewer, req.date, { staffId: req.staffId || undefined, formId: req.formId || undefined }),
  adminIssues: (deps, viewer) => getAdminIssues(deps, viewer),
};

/**
 * Form reviews, open to the 店長 and the 主管: the service checks who may decide each
 * form (only the 主管 for the 店長本人's; for 請假單 also by level).
 */
const reviewActions: Record<string, Handler> = {
  // decision: approve | return | reject; note: reason (needed to return); proofSeen: "yes" = 已看過證明;
  // seenUpdate (also edit / void) = updatedAt as the page showed it: refused when somebody was faster.
  reviewAttendance: (deps, viewer, req) => {
    const decision = parseDecision(req.decision);
    return notifyAttendanceDecided(deps, viewer, decideAttendance(deps, viewer, req.formId, decision, req.note, req.proofSeen === 'yes', req.seenUpdate), decision);
  },
  editAttendance: (deps, viewer, req) => editAttendance(deps, viewer, req.formId, attendanceInput(req), req.seenUpdate),
  voidAttendance: (deps, viewer, req) => voidAttendance(deps, viewer, req.formId, req.note, req.seenUpdate),
  // 請假單: the level it waits for (店長's: 店長 or 主管; 主管's: 主管 only, no reject).
  // 主管's approve also takes kind (change the type), pay (full | half | none), deduct (yes | no); blank = Rules default.
  reviewLeaveForm: (deps, viewer, req) => {
    const decision = parseDecision(req.decision);
    const form = decideLeaveForm(deps, viewer, req.formId, decision, req.note, ownerChoice(req), req.proofSeen === 'yes');
    return notifyLeaveFormDecided(deps, viewer, form, decision);
  },
  // 主管 changes an approved 請假單 (kind / pay / deduct as above); updates 主管最後核准時間.
  changeLeaveForm: (deps, viewer, req) => changeApprovedLeaveForm(deps, viewer, req.formId, ownerChoice(req), req.note),
  // 請假單 代填 (店長 or 主管): the 店長's level approved at once (roster changed); the 店長本人's own goes to the 主管.
  adminFileLeaveForm: (deps, viewer, req) => notifyLeaveFormSent(deps, viewer, fileLeaveFormFor(deps, viewer, req.staffId, leaveFormInput(req))),
  // 取消請假 (店長 or 主管). dates: comma-separated days to take off (default every day not started); some = 拆單.
  adminCancelLeaveForm: (deps, viewer, req) =>
    notifyLeaveFormCancelled(deps, viewer, cancelLeaveForm(deps, viewer, req.formId, req.note, list(req.dates))),
  // 手機核准 (punch-clock approvals through the Sheet): listed approvers only, checked by the service.
  bindingApprovals: (deps, viewer) => getBindingApprovals(deps, viewer),
  // id + requestedAt name the request (as the host wrote them); decision: approve | reject.
  decideBindingApproval: (deps, viewer, req) =>
    decideBindingApproval(deps, viewer, { id: req.id, requestedAt: req.requestedAt, decision: req.decision }),
  // 已綁定手機 list, and 移除綁定 (appends a DeviceRevocations row the host applies).
  boundDevices: (deps, viewer) => getBoundDevices(deps, viewer),
  revokeBoundDevice: (deps, viewer, req) => revokeBoundDevice(deps, viewer, { deviceId: req.deviceId, staffId: req.staffId, reason: req.reason }),
};

/** Auto-schedule (also re-running it over a draft) and publishing: the 主管 only (refused to the 店長 and colleagues). */
const schedulerActions: Record<string, Handler> = {
  // role: pharmacist | assistant = 藥師排班 / 助理排班 (only that role is planned again); empty = the whole period.
  adminAutoSchedule: (deps, viewer, req) => autoSchedule(deps, viewer, req.periodId || undefined, {}, scheduleScope(req.role)),
  adminPublishRoster: (deps, viewer, req) => publishRoster(deps, viewer, req.periodId || undefined),
  // 退回上一個版本 of a draft (one step; at = the snapshot the page offered, refused when a newer one exists).
  adminRestoreRoster: (deps, viewer, req) => restoreRosterSnapshot(deps, viewer, { periodId: req.periodId, at: req.at }),
  // 移除手排 (no date / shift / staffId: every hand-set cell) or 取消手排 of one cell: 手動 → 自動, shift and person kept.
  adminClearManual: (deps, viewer, req) =>
    clearManualMarks(deps, viewer, { periodId: req.periodId, date: req.date, shift: req.shift, staffId: req.staffId }),
};

/** Changes open to the 店長 and the 主管 (refused to colleagues). */
const adminActions: Record<string, Handler> = {
  adminApproveLeaves: (deps, viewer, req) => decideLeaves(deps, viewer, list(req.leaveIds), true, req.periodId || undefined),
  adminRejectLeaves: (deps, viewer, req) => decideLeaves(deps, viewer, list(req.leaveIds), false, req.periodId || undefined),
  adminRegisterLeaves: (deps, viewer, req) =>
    registerFor(deps, viewer, req.staffId, list(req.dates), parseLeaveType(req.type), req.periodId || undefined),
  adminCancelLeaves: (deps, viewer, req) => cancelFor(deps, viewer, list(req.leaveIds), req.periodId || undefined),
  // 協調不成: decision = approve (registered past the cap, like 代登記) | decline.
  adminDecideCoordination: (deps, viewer, req) => decideCoordination(deps, viewer, req.coordinationId, req.decision),
  // Roster flow. periodId defaults to the period being registered for / scheduled.
  // from / to: staff ids; replace (both), add (to only) or remove (from only). makeup: "yes" = add as 補班.
  // lite: "yes" = answer with the touched cells only (the page patches its own copy) instead of the whole draft.
  adminEditRoster: (deps, viewer, req) => {
    const edit = { periodId: req.periodId, date: req.date, shift: req.shift, from: req.from, to: req.to, makeup: req.makeup };
    return req.lite === 'yes' ? editRosterLite(deps, viewer, edit) : editRoster(deps, viewer, edit);
  },
  // Staged batch (drag-and-drop moves saved with 儲存): ops = JSON array of {date, shift, from?, to?}, all or nothing.
  adminApplyRosterChanges: (deps, viewer, req) => applyRosterChanges(deps, viewer, { periodId: req.periodId, ops: parseOps(req.ops) }),
  // 代填: approved at once (the 店長本人's own goes to the 主管).
  adminFileAttendance: (deps, viewer, req) => notifyAttendanceSent(deps, viewer, fileAttendanceFor(deps, viewer, req.staffId, attendanceInput(req))),
  // 預存時數 manual change. minutes: signed integer; reason required; date defaults to today.
  adminAdjustTimeBank: (deps, viewer, req) =>
    adjustTimeBank(deps, viewer, { staffId: req.staffId, minutes: req.minutes, reason: req.reason, date: req.date }),
  // 問題回報: status = open | doing | done; seenUpdate = updatedAt as the page showed it (refused when somebody was faster).
  adminHandleIssue: (deps, viewer, req) =>
    handleIssue(deps, viewer, { issueId: req.issueId, status: req.status, reply: req.reply, seenUpdate: req.seenUpdate }),
};

/** The 主管's own pages (refused to everyone else, the 店長 included). */
const ownerActions: Record<string, Handler> = {
  // 匯入班表 (owner 2026-12-25: no longer the 店長). payload: JSON-encoded ImportPayload; dryRun: "false" to write,
  // anything else previews.
  adminImportPeriod: (deps, _viewer, req) =>
    importPeriod(deps, parsePayload<ImportPayload>(req.payload), req.dryRun !== 'false'),
  ownerAway: (deps) => getOwnerAway(deps),
  // id: blank = add; date: YYYY-MM-DD; from / to: HH:MM, both blank = the whole day; note: optional.
  saveOwnerAway: (deps, viewer, req) => saveOwnerAway(deps, viewer, { id: req.id, date: req.date, from: req.from, to: req.to, note: req.note }),
  deleteOwnerAway: (deps, viewer, req) => deleteOwnerAway(deps, viewer, req.id),
  // settings: JSON of the colours / grid lines (validated: #rrggbb, allow-listed choices); blank = restore the defaults.
  saveAppearance: (deps, viewer, req) => saveAppearance(deps, viewer, req.settings),
  // 年假 (休假統計 page): the 主管's adjustment of 剩餘年假天數 (adjust: signed whole number, blank / 0 = none; older
  // clients send days = the 剩餘 itself, blank = automatic) and / or 本季保留 (reserve: yes | no).
  adminSetAnnual: (deps, viewer, req) =>
    setAnnual(deps, viewer, managedPeriod(deps, req.periodId || undefined), { staffId: req.staffId, adjust: req.adjust, days: req.days, reserve: req.reserve }),
  // 補排年假 (title-bar button on the 排班 page, draft only): the popup's list, then the write.
  adminAnnualFillPreview: (deps, _viewer, req) => previewAnnualFill(deps, managedPeriod(deps, req.periodId || undefined)),
  // fill: JSON {staffId: days}; each days 0 … that person's 待補.
  adminFillAnnual: (deps, viewer, req) => fillAnnual(deps, viewer, managedPeriod(deps, req.periodId || undefined), parseFill(req.fill)),
};

/**
 * 模擬使用者 (主管 only, never while already acting): the picker list, and
 * the start of acting (checked, written to AuditLog, returns the target's Viewer).
 */
const actAsActions: Record<string, Handler> = {
  actAsTargets: (deps, viewer) => listTargets(deps, viewer),
  startActingAs: (deps, viewer, req) => {
    const target = resolveTarget(deps, viewer, req.target ?? '');
    deps.repo.appendAudits([
      { at: new Date(deps.clock.now()).toISOString(), actor: actingActor(viewer.email, target), action: '模擬使用者開始', target: target.staffId ?? '店長', detail: target.name },
    ]);
    return target;
  },
  endActingAs: (deps, viewer, req) => {
    const target = resolveTarget(deps, viewer, req.target ?? '');
    deps.repo.appendAudits([
      { at: new Date(deps.clock.now()).toISOString(), actor: actingActor(viewer.email, target), action: '模擬使用者結束', target: target.staffId ?? '店長', detail: target.name },
    ]);
    return null;
  },
};

function parseOps(raw: string | undefined): ChangeOp[] {
  try {
    const value = JSON.parse(raw ?? '');
    if (Array.isArray(value) && value.every((o) => o && typeof o === 'object')) return value as ChangeOp[];
  } catch {
    // fall through
  }
  throw new AppError('INVALID_INPUT', 'ops 不是有效的 JSON 陣列');
}

function parseFill(raw: string | undefined): Record<string, number> {
  const value = parsePayload<Record<string, unknown>>(raw);
  const out: Record<string, number> = {};
  for (const [id, n] of Object.entries(value)) {
    if (typeof n !== 'number') throw new AppError('INVALID_INPUT', 'fill 的天數要是數字');
    out[id] = n;
  }
  return out;
}

function parsePayload<T>(raw: string | undefined): T {
  try {
    const value = JSON.parse(raw ?? '');
    if (value && typeof value === 'object') return value as T;
  } catch {
    // fall through
  }
  throw new AppError('INVALID_INPUT', 'payload 不是有效的 JSON');
}

/** Single entry point that doPost (and the offline demo) dispatch to. */
export function handleRequest(deps: Deps, req: ApiRequest): ApiResponse {
  try {
    const { action } = req;
    if (action === 'login') return { ok: true, data: login(deps, req.idToken) };

    const staffHandler = action ? staffActions[action] : undefined;
    const viewHandler = action ? adminViewActions[action] : undefined;
    const adminHandler = action ? adminActions[action] : undefined;
    const reviewHandler = action ? reviewActions[action] : undefined;
    const ownerHandler = action ? ownerActions[action] : undefined;
    const schedulerHandler = action ? schedulerActions[action] : undefined;
    const actAsHandler = action ? actAsActions[action] : undefined;
    if (!actAsHandler && !schedulerHandler && !staffHandler && !viewHandler && !adminHandler && !reviewHandler && !ownerHandler) {
      throw new AppError('UNKNOWN_ACTION', `Unknown action: ${action ?? '(none)'}`);
    }

    const signedIn = authenticate(deps, req.token);
    if (actAsHandler) {
      // Real person only: `actAs` here would be nesting, and the handlers check the real role.
      if (req.actAs) throw new AppError('FORBIDDEN', '模擬中不能再模擬其他人');
      return { ok: true, data: actAsHandler(deps, signedIn, req) };
    }
    let viewer = signedIn;
    if (req.actAs !== undefined && req.actAs !== '') {
      // The real session decides: only the 主管 may act as someone, on every request.
      if (BLOCKED_WHILE_ACTING.has(action ?? '')) throw new AppError('FORBIDDEN', '模擬中不能做手機綁定／核准');
      viewer = resolveTarget(deps, signedIn, req.actAs);
      deps = actingDeps(deps, signedIn, viewer);
    }
    if (viewHandler) {
      requireAdmin(viewer);
      return { ok: true, data: viewHandler(deps, viewer, req) };
    }
    if (reviewHandler) {
      requireAdmin(viewer);
      return { ok: true, data: reviewHandler(deps, viewer, req) };
    }
    if (schedulerHandler) {
      requireScheduler(viewer);
      return { ok: true, data: schedulerHandler(deps, viewer, req) };
    }
    if (ownerHandler) {
      requireOwner(viewer);
      return { ok: true, data: ownerHandler(deps, viewer, req) };
    }
    if (adminHandler) {
      requireManager(viewer);
      return { ok: true, data: adminHandler(deps, viewer, req) };
    }
    return { ok: true, data: staffHandler!(deps, viewer, req) };
  } catch (err) {
    if (err instanceof AppError) return { ok: false, error: { code: err.code, message: err.message } };
    // Unexpected: keep the details in the server log (Apps Script executions), show only a generic message.
    console.error(`action ${req.action ?? '(none)'} failed:`, err instanceof Error ? err.stack ?? err.message : err);
    return { ok: false, error: { code: 'INTERNAL', message: 'Internal error' } };
  }
}
