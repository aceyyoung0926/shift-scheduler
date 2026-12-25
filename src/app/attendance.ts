import { addDays, isIsoDate } from '../domain/dates';
import {
  SHIFT_CODES,
  isRegular,
  type AttendanceForm,
  type AttendanceReason,
  type FormStatus,
  type IsoDate,
  type Reviewer,
  type ShiftCode,
} from '../domain/types';
import { accountEmails, type Viewer } from './auth';
import { AppError } from './errors';
import {
  ATTENDANCE_STATUS_LABEL,
  DECISION_LABEL,
  authorityFor,
  isLive,
  isOverdue,
  isPending,
  pendingStatusFor,
  refuseAttendanceReview,
  reviewerOf,
  statusAfter,
  waitingFor,
  type Decision,
} from './forms';
import { taipeiInstant } from './leave';
import { requireVisibleDate, visibleTo } from './visibility';
import { canAttachProof, proofsByForm, type ProofInfo } from './proofs';
import { tellPeople, type PersonalChange } from './personalNotices';
import { attendanceTrail, proxyFiler, signOffNames, type SignOff, type SignOffNames } from './formPrint';
import type { AuditEntry, Deps, ShiftTime } from './ports';
import { loadRules, type Rules } from './rules';

// 出勤異常申請 (plan §10 points 24–28): 遲到 / 早退 / 補時數 in minutes, one
// decision (by the 店長 or the 主管, whoever is first; by the 主管 for the
// 店長本人's own). Never changes the roster, pay or the 預存時數 account. Notifications (V6), photos (V5), stats (V7), print (V8) come later.

/** Shifts tab defaults, used for any shift the tab does not list. */
export const DEFAULT_SHIFT_TIMES: ShiftTime[] = [
  { shift: 'early', start: '07:30', end: '16:00' },
  { shift: 'late', start: '15:00', end: '23:00' },
];

export const REASON_LABEL: Record<AttendanceReason, string> = { traffic: '交通', family: '家庭', health: '身體不適', other: '其他' };

const isoSeconds = (ms: number) => new Date(ms).toISOString().slice(0, 19) + 'Z';
const md = (date: string) => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;
const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;
const minutesOf = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** "7:05" / "07:05" → "07:05"; anything else → null. */
function parseTime(raw: string | undefined): string | null {
  const t = (raw ?? '').trim();
  const m = t.match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const hhmm = `${m[1].padStart(2, '0')}:${m[2]}`;
  return HHMM.test(hhmm) ? hhmm : null;
}

/** What the applicant (or the 店長 on their behalf) fills in. Raw request strings. */
export interface AttendanceInput {
  date?: string;
  /** 遲到: actual arrival "HH:MM"; empty = no late arrival. */
  late?: string;
  /** 早退: actual or planned departure "HH:MM"; empty = no early leave. */
  early?: string;
  /** 補時數: date (defaults to `date`) and span; empty from/to = no make-up. */
  makeupDate?: string;
  makeupFrom?: string;
  makeupTo?: string;
  reasonKind?: string;
  reason?: string;
}

export interface DayShift {
  date: IsoDate;
  /** Published shifts that day; empty when not scheduled. */
  shifts: ShiftCode[];
  start: string | null;
  end: string | null;
}

/**
 * Shift times for a 時段組: the group's own row, else the default group's row
 * (blank group), else the built-in default. An unknown group = the default group.
 */
export function shiftTimesFor(rows: ShiftTime[], group: string | undefined): Record<ShiftCode, ShiftTime> {
  const g = (group ?? '').trim();
  const valid = (r: ShiftTime) => !!(parseTime(r.start) && parseTime(r.end));
  const out = {} as Record<ShiftCode, ShiftTime>;
  for (const d of DEFAULT_SHIFT_TIMES) {
    const ofShift = rows.filter((r) => r.shift === d.shift && valid(r));
    const row = (g && ofShift.find((r) => (r.group ?? '').trim() === g)) || ofShift.find((r) => !(r.group ?? '').trim());
    out[d.shift] = row ? { group: (row.group ?? '').trim(), shift: d.shift, start: parseTime(row.start)!, end: parseTime(row.end)! } : { ...d, group: '' };
  }
  return out;
}

function shiftTimes(deps: Deps, staffId: string): Record<ShiftCode, ShiftTime> {
  const group = deps.repo.listStaff().find((s) => s.id === staffId)?.timeGroup;
  return shiftTimesFor(deps.repo.listShiftTimes(), group);
}

/** A person's published shifts on a day, with the scheduled start and end. */
export function dayShift(deps: Deps, staffId: string, date: IsoDate): DayShift {
  const published = new Set(deps.repo.listPeriods().filter((p) => p.status === 'published').map((p) => p.id));
  const mine = new Set(
    deps.repo
      .listRoster(date, date)
      .filter((e) => e.staffId === staffId && published.has(e.periodId) && isRegular(e))
      .map((e) => e.shift),
  );
  const shifts = SHIFT_CODES.filter((s) => mine.has(s));
  if (!shifts.length) return { date, shifts, start: null, end: null };
  const times = shiftTimes(deps, staffId);
  const starts = shifts.map((s) => times[s].start).sort();
  const ends = shifts.map((s) => times[s].end).sort();
  return { date, shifts, start: starts[0], end: ends[ends.length - 1] };
}

/** Validates the input and works out the minutes. Throws INVALID_INPUT with a readable message. */
function buildFields(deps: Deps, staffId: string, input: AttendanceInput) {
  const date = (input.date ?? '').trim();
  if (!isIsoDate(date)) throw new AppError('INVALID_DATE', '請選擇日期');

  const rawLate = (input.late ?? '').trim();
  const rawEarly = (input.early ?? '').trim();
  const rawFrom = (input.makeupFrom ?? '').trim();
  const rawTo = (input.makeupTo ?? '').trim();
  const lateArrival = rawLate ? parseTime(rawLate) : null;
  const earlyLeave = rawEarly ? parseTime(rawEarly) : null;
  if (rawLate && !lateArrival) throw new AppError('INVALID_INPUT', '到達時間格式不對（例 08:10）');
  if (rawEarly && !earlyLeave) throw new AppError('INVALID_INPUT', '離開時間格式不對（例 15:30）');
  const hasMakeup = !!(rawFrom || rawTo);
  if (!lateArrival && !earlyLeave && !hasMakeup) throw new AppError('INVALID_INPUT', '請至少填遲到、早退或補時數其中一項');

  const day = dayShift(deps, staffId, date);
  let lateMinutes = 0;
  let earlyMinutes = 0;
  if (lateArrival || earlyLeave) {
    if (!day.start || !day.end) throw new AppError('INVALID_INPUT', `${md(date)} 沒有排班，不能申請遲到或早退`);
    const start = minutesOf(day.start);
    const end = minutesOf(day.end);
    if (lateArrival) {
      lateMinutes = minutesOf(lateArrival) - start;
      if (lateMinutes <= 0) throw new AppError('INVALID_INPUT', `到達時間要晚於上班時間 ${day.start}`);
      if (minutesOf(lateArrival) >= end) throw new AppError('INVALID_INPUT', `到達時間要早於下班時間 ${day.end}`);
    }
    if (earlyLeave) {
      earlyMinutes = end - minutesOf(earlyLeave);
      if (earlyMinutes <= 0) throw new AppError('INVALID_INPUT', `離開時間要早於下班時間 ${day.end}`);
      if (minutesOf(earlyLeave) <= start) throw new AppError('INVALID_INPUT', `離開時間要晚於上班時間 ${day.start}`);
    }
    if (lateArrival && earlyLeave && minutesOf(earlyLeave) <= minutesOf(lateArrival)) {
      throw new AppError('INVALID_INPUT', '離開時間要晚於到達時間');
    }
  }

  let makeupDate: IsoDate | null = null;
  let makeupFrom: string | null = null;
  let makeupTo: string | null = null;
  let makeupMinutes = 0;
  if (hasMakeup) {
    makeupDate = (input.makeupDate ?? '').trim() || date;
    if (!isIsoDate(makeupDate)) throw new AppError('INVALID_DATE', '補時數日期格式不對');
    makeupFrom = parseTime(rawFrom);
    makeupTo = parseTime(rawTo);
    if (!makeupFrom || !makeupTo) throw new AppError('INVALID_INPUT', '補時數請填開始與結束時間（例 16:30）');
    makeupMinutes = minutesOf(makeupTo) - minutesOf(makeupFrom);
    if (makeupMinutes <= 0) throw new AppError('INVALID_INPUT', '補時數的結束時間要晚於開始時間');
  }

  const reasonKind = input.reasonKind as AttendanceReason;
  if (!(reasonKind in REASON_LABEL)) throw new AppError('INVALID_INPUT', '請選擇事由');
  const reason = (input.reason ?? '').trim().slice(0, 500);
  if (reasonKind === 'other' && !reason) throw new AppError('INVALID_INPUT', '事由選「其他」時請說明原因');
  // When the exception started: the earliest of shift start (late), departure (early), make-up start.
  const starts = [
    lateArrival ? taipeiInstant(date, day.start!) : null,
    earlyLeave ? taipeiInstant(date, earlyLeave) : null,
    makeupDate ? taipeiInstant(makeupDate, makeupFrom!) : null,
  ].filter((x): x is number => x !== null);

  return {
    fields: {
      date,
      shifts: day.shifts,
      shiftStart: day.start,
      shiftEnd: day.end,
      lateArrival,
      lateMinutes,
      earlyLeave,
      earlyMinutes,
      makeupDate,
      makeupFrom,
      makeupTo,
      makeupMinutes,
      reasonKind,
      reason,
    },
    startedAt: Math.min(...starts),
  };
}

type Fields = ReturnType<typeof buildFields>['fields'];

/** One-line summary for the AuditLog and lists, e.g. "1/13 遲到 10 分・補時數 1/14 16:30–16:40". */
export function summarize(f: Pick<AttendanceForm, 'date' | 'lateMinutes' | 'earlyMinutes' | 'makeupDate' | 'makeupFrom' | 'makeupTo' | 'makeupMinutes'>): string {
  const parts: string[] = [];
  if (f.lateMinutes) parts.push(`遲到 ${f.lateMinutes} 分`);
  if (f.earlyMinutes) parts.push(`早退 ${f.earlyMinutes} 分`);
  if (f.makeupMinutes) parts.push(`補時數 ${md(f.makeupDate!)} ${f.makeupFrom}–${f.makeupTo}（${f.makeupMinutes} 分）`);
  return `${md(f.date)} ${parts.join('・')}`;
}

/** A form plus the names and rights the pages need. */
export interface AttendanceView extends AttendanceForm {
  name: string;
  /** Who filled in a 代填 form; absent when it is not one, or when that is not known (shown as 由店長代填). */
  proxyBy?: Reviewer;
  statusLabel: string;
  /** 'owner' = only the 主管 decides (the 店長本人's own); 'manager' = the 店長 or the 主管. */
  authority: Reviewer;
  /** Proof photos (no bytes; fetch each with proofPhoto). */
  proofs: ProofInfo[];
  /** What the viewer may do with it now. proof: add / remove photos. */
  can: { withdraw: boolean; resubmit: boolean; decide: boolean; edit: boolean; void: boolean; proof: boolean };
  /** For the printed form: 電子簽核紀錄 (replaces the signature boxes). */
  trail: SignOff[];
}

function viewOf(
  viewer: Viewer,
  rules: Rules,
  f: AttendanceForm,
  names: Map<string, string>,
  proofs: Map<string, ProofInfo[]>,
  nowMs: number,
  signOff: SignOffNames,
): AttendanceView {
  const authority = waitingFor(f.status) ?? authorityFor(rules, f.staffId);
  const reviews = !refuseAttendanceReview(viewer, rules, f);
  const own = viewer.staffId === f.staffId;
  return {
    ...f,
    name: names.get(f.staffId) ?? f.staffId,
    statusLabel: ATTENDANCE_STATUS_LABEL[f.status],
    authority,
    proofs: proofs.get(f.id) ?? [],
    can: {
      proof: canAttachProof(viewer, 'attendance', f, nowMs),
      withdraw: own && (isPending(f.status) || f.status === 'returned'),
      resubmit: own && f.status === 'returned',
      decide: isPending(f.status) && reviews,
      edit: f.status === 'approved' && reviews,
      void: f.status === 'approved' && reviews,
    },
    trail: attendanceTrail(f, signOff, rules),
    proxyBy: proxyFiler(signOff, f),
  };
}

const newest = (a: AttendanceForm, b: AttendanceForm) => b.date.localeCompare(a.date) || b.submittedAt.localeCompare(a.submittedAt);

/** Every form of the last ~13 months and the next 2, any status. */
function recentForms(deps: Deps): AttendanceForm[] {
  const today = deps.clock.today();
  return deps.repo.listAttendance(addDays(today, -400), addDays(today, 62));
}

/** Runs `work` under the write lock with the form `id`, then saves it and its audit line. `tell`: the applicant hears of it. */
function changeForm(
  deps: Deps,
  viewer: Viewer,
  id: string | undefined,
  work: (form: AttendanceForm, rules: Rules, now: string) => { form: AttendanceForm; action: string; detail?: string; tell?: PersonalChange['kind'] },
): AttendanceForm {
  if (!id) throw new AppError('INVALID_INPUT', '缺少申請單 id');
  return deps.repo.runExclusive(() => {
    const form = recentForms(deps).find((f) => f.id === id);
    if (!form || !visibleTo(deps, viewer, form.date)) throw new AppError('NOT_FOUND', '找不到這張申請單');
    const rules = loadRules(deps.repo);
    const now = isoSeconds(deps.clock.now());
    const out = work(form, rules, now);
    // Always later than the change before: `seenUpdate` tells two changes within one second apart.
    const saved = { ...out.form, updatedAt: now > form.updatedAt ? now : isoSeconds(Date.parse(form.updatedAt) + 1000) };
    deps.repo.updateAttendance([saved]);
    deps.repo.appendAudits([audit(now, viewer, out.action, saved, out.detail)]);
    if (out.tell) tellPeople(deps, viewer, [{ staffId: saved.staffId, kind: out.tell, date: saved.date, from: '', to: '', formId: saved.id }]);
    return saved;
  });
}

/** Throws unless the viewer may decide / edit / void the form, and still sees it as it is now. */
function requireReview(viewer: Viewer, rules: Rules, form: AttendanceForm, seenUpdate: string | undefined): void {
  const why = refuseAttendanceReview(viewer, rules, form);
  if (why) throw new AppError('FORBIDDEN', why);
  // Older pages do not send it.
  if (seenUpdate && seenUpdate !== form.updatedAt) throw new AppError('ALREADY', '這張申請單已處理過或剛改過，請看最新內容再操作');
}

/** For the one who came second: who handled the form, and how. */
function alreadyHandled(deps: Deps, form: AttendanceForm): AppError {
  if (form.status === 'withdrawn') return new AppError('ALREADY', '這張申請單申請人已撤回，不用再審核');
  const { manager, owner } = accountEmails(deps.repo.getRules());
  const by = (form.decidedBy ?? '').trim().toLowerCase();
  const role = by && by === owner ? '主管' : by && by === manager ? '店長' : '';
  return new AppError('ALREADY', `這張申請單已處理（${role ? `${role}・` : ''}${ATTENDANCE_STATUS_LABEL[form.status]}），請看最新內容`);
}

function audit(at: string, viewer: Viewer, action: string, f: AttendanceForm, detail?: string): AuditEntry {
  return { at, actor: viewer.email, action, target: f.id, detail: `${f.staffId} ${detail ?? summarize(f)}` };
}

/** A colleague may not file a second late (or early) arrival for the same day. */
function refuseDuplicate(deps: Deps, staffId: string, fields: Fields, exceptId?: string): void {
  if (!fields.lateArrival && !fields.earlyLeave) return;
  const clash = deps.repo
    .listAttendance(fields.date, fields.date)
    .find(
      (f) =>
        f.id !== exceptId &&
        f.staffId === staffId &&
        isLive(f.status) &&
        ((fields.lateArrival && f.lateArrival) || (fields.earlyLeave && f.earlyLeave)),
    );
  if (clash) throw new AppError('ALREADY', `${md(fields.date)} 已經有一張遲到／早退申請（${ATTENDANCE_STATUS_LABEL[clash.status]}）`);
}

function create(
  deps: Deps,
  viewer: Viewer,
  staffId: string,
  input: AttendanceInput,
  proxy: boolean,
): AttendanceForm {
  if (isIsoDate((input.date ?? '').trim())) requireVisibleDate(deps, viewer, input.date!.trim());
  return deps.repo.runExclusive(() => {
    const rules = loadRules(deps.repo);
    const { fields, startedAt } = buildFields(deps, staffId, input);
    requireVisibleDate(deps, viewer, fields.date);
    refuseDuplicate(deps, staffId, fields);
    const nowMs = deps.clock.now();
    const now = isoSeconds(nowMs);
    const authority = authorityFor(rules, staffId);
    // A form the 店長 fills in is already approved by the 店長, unless it is the 店長本人's own.
    const approved = proxy && authority === 'manager';
    const form: AttendanceForm = {
      id: `att-${staffId}-${fields.date}-${nowMs}`,
      staffId,
      ...fields,
      status: approved ? 'approved' : pendingStatusFor(authority),
      returnedBy: null,
      overdue: isOverdue(startedAt, nowMs, rules.num('申請時限（小時）')),
      proxy,
      hasProof: false,
      submittedAt: now,
      updatedAt: now,
      decidedBy: approved ? viewer.email : null,
      decidedAt: approved ? now : null,
      note: '',
    };
    deps.repo.addAttendance([form]);
    deps.repo.appendAudits([audit(now, viewer, proxy ? '出勤異常代填' : '出勤異常送出', form)]);
    return form;
  });
}

function requireStaff(viewer: Viewer): string {
  if (!viewer.staffId) throw new AppError('FORBIDDEN', '只有排班名單上的同事可以申請；店長請用代填');
  return viewer.staffId;
}

// ---- colleague ----

/** The colleague's published shift on `date`, to fill in the form. */
export function getAttendanceDay(deps: Deps, viewer: Viewer, date: string | undefined, staffId?: string): DayShift {
  const who = staffId && viewer.isAdmin ? staffId : requireStaff(viewer);
  if (!date || !isIsoDate(date)) throw new AppError('INVALID_DATE', '日期格式不對');
  if (who === viewer.staffId) requireVisibleDate(deps, viewer, date);
  return dayShift(deps, who, date);
}

/** The colleague's own forms, newest first. */
export function getMyAttendance(deps: Deps, viewer: Viewer): AttendanceView[] {
  const me = requireStaff(viewer);
  const rules = loadRules(deps.repo);
  const names = new Map([[me, viewer.name]]);
  const proofs = proofsByForm(deps);
  const nowMs = deps.clock.now();
  const signOff = signOffNames(deps, rules);
  return recentForms(deps)
    .filter((f) => f.staffId === me && visibleTo(deps, viewer, f.date))
    .sort(newest)
    .map((f) => viewOf(viewer, rules, f, names, proofs, nowMs, signOff));
}

export function submitAttendance(deps: Deps, viewer: Viewer, input: AttendanceInput): AttendanceForm {
  return create(deps, viewer, requireStaff(viewer), input, false);
}

/** Sends a returned form back, fixed, to whoever returned it. */
export function resubmitAttendance(deps: Deps, viewer: Viewer, id: string | undefined, input: AttendanceInput): AttendanceForm {
  const me = requireStaff(viewer);
  return changeForm(deps, viewer, id, (form, rules) => {
    if (form.staffId !== me) throw new AppError('FORBIDDEN', '只能修改自己的申請單');
    if (form.status !== 'returned') throw new AppError('INVALID_INPUT', '只有被退回的申請單可以修改重送');
    if (isIsoDate((input.date ?? '').trim())) requireVisibleDate(deps, viewer, input.date!.trim());
    const { fields } = buildFields(deps, me, input);
    requireVisibleDate(deps, viewer, fields.date);
    refuseDuplicate(deps, me, fields, form.id);
    const to = form.returnedBy ?? authorityFor(rules, me);
    return { form: { ...form, ...fields, status: pendingStatusFor(to), returnedBy: null }, action: '出勤異常重送' };
  });
}

/** Withdraws the colleague's own form before it is approved. */
export function withdrawAttendance(deps: Deps, viewer: Viewer, id: string | undefined): AttendanceForm {
  const me = requireStaff(viewer);
  return changeForm(deps, viewer, id, (form) => {
    if (form.staffId !== me) throw new AppError('FORBIDDEN', '只能撤回自己的申請單');
    if (!isPending(form.status) && form.status !== 'returned') {
      throw new AppError('INVALID_INPUT', `${ATTENDANCE_STATUS_LABEL[form.status]}的申請單不能撤回`);
    }
    return { form: { ...form, status: 'withdrawn' }, action: '出勤異常撤回' };
  });
}

// ---- 店長 / 主管 ----

export interface AttendanceAdminView {
  /** What this viewer may decide now, oldest first. */
  pending: AttendanceView[];
  /** Month shown (YYYY-MM) and every form dated in it, newest first. */
  month: string;
  forms: AttendanceView[];
  /** Colleagues the 店長 or 主管 may fill in for. */
  staff: { staffId: string; name: string }[];
}

/** The review page: forms waiting for the viewer, and one month's forms (default this month). */
export function getAttendanceAdmin(deps: Deps, viewer: Viewer, month?: string): AttendanceAdminView {
  if (!reviewerOf(viewer)) throw new AppError('FORBIDDEN', '只有店長或主管可以查看');
  const m = month && /^\d{4}-(0[1-9]|1[0-2])$/.test(month) ? month : deps.clock.today().slice(0, 7);
  const rules = loadRules(deps.repo);
  const staff = deps.repo.listStaff();
  const names = new Map(staff.map((s) => [s.id, s.name]));
  const proofs = proofsByForm(deps);
  const nowMs = deps.clock.now();
  const signOff = signOffNames(deps, rules);
  const view = (f: AttendanceForm) => viewOf(viewer, rules, f, names, proofs, nowMs, signOff);
  const pending = recentForms(deps)
    .filter((f) => isPending(f.status) && !refuseAttendanceReview(viewer, rules, f))
    .sort((a, b) => a.submittedAt.localeCompare(b.submittedAt))
    .map(view);
  const forms = deps.repo.listAttendance(`${m}-01`, `${m}-31`).sort(newest).map(view);
  const today = deps.clock.today();
  return {
    pending,
    month: m,
    forms,
    staff: staff.filter((s) => !s.endDate || s.endDate >= addDays(today, -62)).map((s) => ({ staffId: s.id, name: s.name })),
  };
}

/**
 * 核准 / 退回修改 / 駁回 by whoever may (the first one decides). Returning needs a
 * reason. proofSeen: 已看過證明 ticked with the approval. seenUpdate: `updatedAt`
 * as the page showed it; anything newer is refused.
 */
export function decideAttendance(
  deps: Deps,
  viewer: Viewer,
  id: string | undefined,
  decision: Decision,
  note: string | undefined,
  proofSeen = false,
  seenUpdate?: string,
): AttendanceForm {
  const reason = (note ?? '').trim().slice(0, 500);
  if (decision === 'return' && !reason) throw new AppError('INVALID_INPUT', '退回時請寫原因，讓同事知道要改什麼');
  return changeForm(deps, viewer, id, (form, rules, now) => {
    // The level it goes back to when resent (not who acted: that is decidedBy).
    const level = waitingFor(form.status);
    if (!level) throw alreadyHandled(deps, form);
    requireReview(viewer, rules, form, seenUpdate);
    const status: FormStatus = statusAfter(decision);
    return {
      form: {
        ...form,
        status,
        returnedBy: decision === 'return' ? level : null,
        decidedBy: viewer.email,
        decidedAt: now,
        note: reason,
        ...(decision === 'approve' ? { proofSeen } : {}),
      },
      action: `出勤異常${DECISION_LABEL[decision]}`,
      detail: `${summarize(form)}${decision === 'approve' && proofSeen ? '；已看過證明' : ''}${reason ? `；原因：${reason}` : ''}`,
      // 退回修改 already has its own reminder on the home page.
      ...(decision === 'reject' ? { tell: 'attendanceRejected' as const } : {}),
    };
  });
}

/** The 店長 or 主管 fills in a form for a colleague: approved at once (the 店長本人's own goes to the 主管). */
export function fileAttendanceFor(deps: Deps, viewer: Viewer, staffId: string | undefined, input: AttendanceInput): AttendanceForm {
  if (!reviewerOf(viewer)) throw new AppError('FORBIDDEN', '只有店長或主管可以代填');
  if (!staffId || !deps.repo.listStaff().some((s) => s.id === staffId)) throw new AppError('INVALID_INPUT', '請選擇同事');
  return create(deps, viewer, staffId, input, true);
}

/** Changes an approved form (店長 or 主管; only the 主管 for the 店長本人's own). Stays approved. */
export function editAttendance(deps: Deps, viewer: Viewer, id: string | undefined, input: AttendanceInput, seenUpdate?: string): AttendanceForm {
  return changeForm(deps, viewer, id, (form, rules) => {
    if (form.status === 'voided') throw alreadyHandled(deps, form);
    if (form.status !== 'approved') throw new AppError('INVALID_INPUT', '只有已核准的申請單可以修改；待審的請用退回');
    requireReview(viewer, rules, form, seenUpdate);
    const { fields } = buildFields(deps, form.staffId, input);
    refuseDuplicate(deps, form.staffId, fields, form.id);
    const next = { ...form, ...fields };
    return { form: next, action: '出勤異常修改', detail: `${summarize(form)} → ${summarize(next)}` };
  });
}

/** Voids an approved form (店長 or 主管; only the 主管 for the 店長本人's own). */
export function voidAttendance(deps: Deps, viewer: Viewer, id: string | undefined, note: string | undefined, seenUpdate?: string): AttendanceForm {
  const reason = (note ?? '').trim().slice(0, 500);
  if (!reason) throw new AppError('INVALID_INPUT', '作廢時請寫原因');
  return changeForm(deps, viewer, id, (form, rules, now) => {
    if (form.status === 'voided') throw alreadyHandled(deps, form);
    if (form.status !== 'approved') throw new AppError('INVALID_INPUT', '只有已核准的申請單可以作廢；待審的請用駁回');
    requireReview(viewer, rules, form, seenUpdate);
    return {
      form: { ...form, status: 'voided', decidedBy: viewer.email, decidedAt: now, note: reason },
      action: '出勤異常作廢',
      detail: `${summarize(form)}；原因：${reason}`,
      tell: 'attendanceVoided',
    };
  });
}

/** How many forms the viewer (店長 / 主管) may decide now, for the home banner. */
export function countWaiting(deps: Deps, viewer: Viewer): number {
  if (!reviewerOf(viewer)) return 0;
  const rules = loadRules(deps.repo);
  return recentForms(deps).filter((f) => isPending(f.status) && !refuseAttendanceReview(viewer, rules, f)).length;
}

/** How many of the colleague's own forms were returned for fixing. */
export function countReturned(deps: Deps, viewer: Viewer): number {
  return viewer.staffId ? recentForms(deps).filter((f) => f.staffId === viewer.staffId && f.status === 'returned' && visibleTo(deps, viewer, f.date)).length : 0;
}
