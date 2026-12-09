import { addDays, isIsoDate } from '../domain/dates';
import {
  BLOCKING_LEAVE_STATUSES,
  isRegular,
  type IsoDate,
  type LeaveForm,
  type LeaveFormDay,
  type LeaveKind,
  type Period,
  type Reviewer,
  type RosterChange,
  type RosterEntry,
  type ShiftCode,
  type Staff,
} from '../domain/types';
import { checkRoster } from '../scheduler/checker';
import { dayShift, shiftTimesFor, type DayShift } from './attendance';
import type { Viewer } from './auth';
import { AppError } from './errors';
import {
  DECISION_LABEL,
  FORM_STATUS_LABEL,
  authorityFor,
  isLive,
  isOverdue,
  pendingStatusFor,
  reviewerOf,
  statusAfter,
  waitingFor,
  type Decision,
} from './forms';
import { taipeiInstant } from './leave';
import type { AuditEntry, Deps } from './ports';
import { buildSchedulerInput } from './rosterAdmin';
import { loadRules, type Rules } from './rules';

// 請假單 (plan §10 points 2, 7, 10–14, 16, 18): absence after the roster is
// published, or of a type 休假登記 does not offer. Two levels (店長 → 主管);
// the 主管's level, pay and 全勤 come with V4. The 店長's approval changes the
// published roster for whole shifts: the 職務代理人 takes the slot, or it is
// removed and shows as a gap. 取消請假 puts it back while the time is still ahead.

export const LEAVE_KIND_LABEL: Record<LeaveKind, string> = {
  business: '公差',
  official: '公假',
  personal: '事假',
  sick: '病假',
  bereavement: '喪假',
  marriage: '婚假',
  maternity: '產假',
  compTime: '補休',
  special: '特休',
  other: '其他',
};

/** Most days one form may cover. */
const MAX_DAYS = 31;

const SHIFT_NAME: Record<ShiftCode, string> = { early: '早班', late: '晚班' };
const isoSeconds = (ms: number) => new Date(ms).toISOString().slice(0, 19) + 'Z';
const md = (date: string) => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;
const minutesOf = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

function parseTime(raw: string | undefined): string | null {
  const m = (raw ?? '').trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const hhmm = `${m[1].padStart(2, '0')}:${m[2]}`;
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(hhmm) ? hhmm : null;
}

/** What the applicant (or the 店長 on their behalf) fills in. Raw request strings. */
export interface LeaveFormInput {
  kind?: string;
  /** Comma-separated YYYY-MM-DD. */
  dates?: string;
  /** Partial hours on a single day ("HH:MM"); both empty = whole shifts. */
  from?: string;
  to?: string;
  /** 職務代理人 per day: "YYYY-MM-DD:staffId" pairs, comma-separated; a day may be left out. */
  substitutes?: string;
  reason?: string;
  /** "yes" | "no". */
  proof?: string;
}

/** Someone who may stand in, with the rule breaks it would cause (shown, never blocking). */
export interface Candidate {
  staffId: string;
  name: string;
  warnings: string[];
}

/** One day of the form being filled in: the applicant's shifts and who may stand in. */
export interface LeaveDay extends DayShift {
  candidates: Candidate[];
}

const employedOn = (s: Staff, date: IsoDate) => (!s.startDate || s.startDate <= date) && (!s.endDate || s.endDate >= date);

function publishedPeriodOn(deps: Deps, date: IsoDate): Period | undefined {
  return deps.repo.listPeriods().find((p) => p.status === 'published' && p.startDate <= date && p.endDate >= date);
}

const periodRoster = (deps: Deps, p: Period): RosterEntry[] =>
  deps.repo.listRoster(p.startDate, p.endDate).filter((e) => e.periodId === p.id);

/** Every form of the last ~13 months and the next 3, any status. */
function recentForms(deps: Deps): LeaveForm[] {
  const today = deps.clock.today();
  return deps.repo.listLeaveForms(addDays(today, -400), addDays(today, 92));
}

/** People off on `date` (leave, or a live 請假單 other than `exceptId`) or already working that day. */
function busyOn(deps: Deps, date: IsoDate, exceptId?: string): Set<string> {
  const published = new Set(deps.repo.listPeriods().filter((p) => p.status === 'published').map((p) => p.id));
  const busy = new Set<string>();
  for (const e of deps.repo.listRoster(date, date)) if (published.has(e.periodId)) busy.add(e.staffId);
  for (const l of deps.repo.listLeaves(date, date)) if (BLOCKING_LEAVE_STATUSES.includes(l.status)) busy.add(l.staffId);
  for (const f of deps.repo.listLeaveForms(date, date)) {
    if (f.id !== exceptId && isLive(f.status) && f.days.some((d) => d.date === date)) busy.add(f.staffId);
  }
  return busy;
}

const violationKey = (v: { rule: string; date: string; staffId: string; shift?: string }) => `${v.rule}/${v.date}/${v.staffId}/${v.shift ?? ''}`;

/**
 * 職務代理人 who qualify for `applicant`'s shifts on `date`: same role, may work
 * every one of those shifts, employed, not working and not off that day.
 * Each carries the hard-rule breaks the swap would add (warning only).
 */
export function candidatesFor(deps: Deps, applicant: Staff, date: IsoDate, shifts: ShiftCode[], exceptId?: string): Candidate[] {
  if (!shifts.length) return [];
  const busy = busyOn(deps, date, exceptId);
  const people = deps.repo
    .listStaff()
    .filter(
      (s) =>
        s.id !== applicant.id &&
        s.role === applicant.role &&
        shifts.every((sh) => s.allowedShifts.includes(sh)) &&
        employedOn(s, date) &&
        !busy.has(s.id),
    );
  const period = publishedPeriodOn(deps, date);
  if (!period) return people.map((s) => ({ staffId: s.id, name: s.name, warnings: [] }));
  const input = buildSchedulerInput(deps, period);
  const regular = periodRoster(deps, period).filter(isRegular);
  const before = new Set(checkRoster(input, regular).map(violationKey));
  const mine = (e: RosterEntry) => e.date === date && e.staffId === applicant.id && shifts.includes(e.shift);
  return people.map((s) => {
    const next = regular.map((e) => (mine(e) ? { ...e, staffId: s.id } : e));
    const warnings = checkRoster(input, next)
      .filter((v) => v.staffId === s.id && !before.has(violationKey(v)))
      .map((v) => v.message);
    return { staffId: s.id, name: s.name, warnings };
  });
}

/** "2027-01-12:s03,2027-01-13:" → date → staff id. */
function parseSubstitutes(raw: string | undefined): Map<string, string> {
  const out = new Map<string, string>();
  for (const pair of (raw ?? '').split(',')) {
    const [date, id] = pair.split(':').map((x) => (x ?? '').trim());
    if (date && id) out.set(date, id);
  }
  return out;
}

/** Validates the input against the published roster. Throws INVALID_INPUT with a readable message. */
function buildFields(deps: Deps, staffId: string, input: LeaveFormInput, exceptId?: string) {
  const rules = loadRules(deps.repo);
  const applicant = deps.repo.listStaff().find((s) => s.id === staffId);
  if (!applicant) throw new AppError('NOT_FOUND', `名單上沒有這個人：${staffId}`);

  const kind = input.kind as LeaveKind;
  if (!(kind in LEAVE_KIND_LABEL)) throw new AppError('INVALID_INPUT', '請選擇假別');

  const dates = [...new Set((input.dates ?? '').split(',').map((d) => d.trim()).filter(Boolean))].sort();
  if (!dates.length) throw new AppError('INVALID_DATE', '請選擇請假日期');
  if (dates.length > MAX_DAYS) throw new AppError('INVALID_INPUT', `一張單最多 ${MAX_DAYS} 天，請分開申請`);
  for (const d of dates) if (!isIsoDate(d)) throw new AppError('INVALID_DATE', `日期格式不對：${d}`);

  const rawFrom = (input.from ?? '').trim();
  const rawTo = (input.to ?? '').trim();
  const partial = !!(rawFrom || rawTo);
  if (partial && kind === 'special') throw new AppError('INVALID_INPUT', '特休只能整班請');
  if (partial && dates.length > 1) throw new AppError('INVALID_INPUT', '請部分時數一次只能選一天');

  const shiftsOn = dates.map((date) => dayShift(deps, staffId, date));
  for (const day of shiftsOn) {
    if (!day.shifts.length) throw new AppError('INVALID_INPUT', `${md(day.date)} 沒有排班，不能請假`);
  }

  // One person, one leave a day: no second live form for the same day.
  const clash = deps.repo
    .listLeaveForms(dates[0], dates[dates.length - 1])
    .find((f) => f.id !== exceptId && f.staffId === staffId && isLive(f.status) && f.days.some((d) => dates.includes(d.date)));
  if (clash) {
    const date = clash.days.find((d) => dates.includes(d.date))!.date;
    throw new AppError('ALREADY', `${md(date)} 已經有一張請假單（${FORM_STATUS_LABEL[clash.status]}）`);
  }

  let from: string | null = null;
  let to: string | null = null;
  let hours = 0;
  if (partial) {
    const day = shiftsOn[0];
    from = parseTime(rawFrom);
    to = parseTime(rawTo);
    if (!from || !to) throw new AppError('INVALID_INPUT', '請填請假的開始與結束時間（例 13:00）');
    const minutes = minutesOf(to) - minutesOf(from);
    if (minutes <= 0) throw new AppError('INVALID_INPUT', '結束時間要晚於開始時間');
    if (minutes % 60) throw new AppError('INVALID_INPUT', '請假時數以 1 小時為單位');
    if (minutesOf(from) < minutesOf(day.start!) || minutesOf(to) > minutesOf(day.end!)) {
      throw new AppError('INVALID_INPUT', `請假時間要在班內（${day.start}–${day.end}）`);
    }
    if (minutes >= minutesOf(day.end!) - minutesOf(day.start!)) throw new AppError('INVALID_INPUT', '整個班都請假，請選「整班」');
    hours = minutes / 60;
  }

  const wanted = parseSubstitutes(input.substitutes);
  const days: LeaveFormDay[] = shiftsOn.map((day) => {
    const id = partial ? undefined : wanted.get(day.date);
    if (id && !candidatesFor(deps, applicant, day.date, day.shifts, exceptId).some((c) => c.staffId === id)) {
      const name = deps.repo.listStaff().find((s) => s.id === id)?.name ?? id;
      throw new AppError('INVALID_INPUT', `${name} 不能代理 ${md(day.date)} 的班（職務、班別不合，或當天有班、請假）`);
    }
    return { date: day.date, shifts: day.shifts, substitute: id ?? null };
  });

  const reason = (input.reason ?? '').trim().slice(0, 500);
  if (kind === 'other' && !reason) throw new AppError('INVALID_INPUT', '假別選「其他」時請說明原因');
  if (input.proof !== 'yes' && input.proof !== 'no') throw new AppError('INVALID_INPUT', '請選擇證明文件有或無');

  const perDay = rules.num('請假一天（小時）') || 8;
  return {
    fields: {
      kind,
      date: dates[0],
      days,
      from,
      to,
      hours,
      dayCount: partial ? Math.round((hours / perDay) * 1000) / 1000 : days.length,
      reason,
      hasProof: input.proof === 'yes',
    },
    startedAt: taipeiInstant(dates[0], from ?? shiftsOn[0].start!),
  };
}

/** When each day of the leave starts: the partial start, or the start of that day's first shift. */
function dayStarts(deps: Deps, form: LeaveForm): Map<IsoDate, number> {
  if (form.from) return new Map([[form.date, taipeiInstant(form.date, form.from)]]);
  const group = deps.repo.listStaff().find((s) => s.id === form.staffId)?.timeGroup;
  const times = shiftTimesFor(deps.repo.listShiftTimes(), group);
  return new Map(form.days.map((d) => [d.date, taipeiInstant(d.date, d.shifts.map((s) => times[s].start).sort()[0] ?? '00:00')]));
}

/** Days of the form that have not started yet (the ones 取消請假 may still take off). */
function daysAhead(deps: Deps, form: LeaveForm): IsoDate[] {
  const now = deps.clock.now();
  return [...dayStarts(deps, form)].filter(([, start]) => start > now).map(([date]) => date);
}

/** 店長已核准 and not cancelled: 取消請假 applies. */
const managerApproved = (f: LeaveForm) => !!f.managerApprovedAt && (f.status === 'ownerPending' || f.status === 'approved');

/** One-line summary for the AuditLog and lists, e.g. "1/12–1/13 病假 2 天" or "1/12 事假 13:00–16:00（3 小時）". */
export function summarize(f: Pick<LeaveForm, 'kind' | 'days' | 'from' | 'to' | 'hours'>): string {
  const first = f.days[0]?.date ?? '';
  const last = f.days[f.days.length - 1]?.date ?? first;
  const when = first === last ? md(first) : `${md(first)}–${md(last)}`;
  const size = f.from ? `${f.from}–${f.to}（${f.hours} 小時）` : `${f.days.length} 天`;
  return `${when} ${LEAVE_KIND_LABEL[f.kind]} ${size}`;
}

// ---- the roster ----

/**
 * Applies the 店長's approval to the published roster: on every whole-shift
 * day the applicant's slot goes to the 職務代理人 (marked manual, the applicant
 * recorded as the original) or is removed. Slots the applicant is no longer
 * on are skipped and reported. Partial hours change nothing.
 */
function applyToRoster(deps: Deps, form: LeaveForm, at: string): { changes: RosterChange[]; notes: string[] } {
  const changes: RosterChange[] = [];
  const notes: string[] = [];
  if (form.from) return { changes, notes };
  const staff = deps.repo.listStaff();
  const nameOf = (id: string) => staff.find((s) => s.id === id)?.name ?? id;
  const rosters = new Map<string, { period: Period; entries: RosterEntry[] }>();

  for (const day of form.days) {
    const period = publishedPeriodOn(deps, day.date);
    if (!period) {
      notes.push(`${md(day.date)} 的班表未發佈，沒有改動`);
      continue;
    }
    if (!rosters.has(period.id)) rosters.set(period.id, { period, entries: periodRoster(deps, period) });
    const r = rosters.get(period.id)!;
    if (day.substitute && r.entries.some((e) => e.date === day.date && e.staffId === day.substitute)) {
      throw new AppError('ALREADY', `代理人 ${nameOf(day.substitute)} ${md(day.date)} 已經有班，請退回修改代理人`);
    }
    for (const shift of day.shifts) {
      const entry = r.entries.find((e) => e.date === day.date && e.shift === shift && e.staffId === form.staffId && isRegular(e));
      if (!entry) {
        notes.push(`${md(day.date)} ${SHIFT_NAME[shift]}已不在班表上`);
        continue;
      }
      r.entries = r.entries.filter((e) => e !== entry);
      if (day.substitute) {
        // Keep the person from before the first manual change (same as a manual edit).
        const original = entry.source === 'manual' && entry.modifiedAt ? entry.originalStaffId ?? null : entry.staffId;
        r.entries.push({ periodId: period.id, date: day.date, shift, staffId: day.substitute, source: 'manual', modifiedAt: at, originalStaffId: original });
      }
      changes.push({ date: day.date, shift, substitute: day.substitute, entry, at });
    }
  }
  for (const { period, entries } of rosters.values()) deps.repo.replacePeriodRoster(period.id, entries);
  return { changes, notes };
}

/**
 * Puts the applicant back on every slot the approval changed. A slot changed
 * by hand since (or one the applicant is already back on) is left alone and
 * reported, never overwritten.
 */
function revertRoster(deps: Deps, form: LeaveForm): string[] {
  const warnings: string[] = [];
  const periods = new Map(deps.repo.listPeriods().map((p) => [p.id, p]));
  const rosters = new Map<string, RosterEntry[]>();
  for (const c of form.rosterChanges) {
    const period = periods.get(c.entry.periodId);
    if (!period) continue;
    if (!rosters.has(period.id)) rosters.set(period.id, periodRoster(deps, period));
    const entries = rosters.get(period.id)!;
    const where = `${md(c.date)} ${SHIFT_NAME[c.shift]}`;
    const slot = entries.filter((e) => e.date === c.date && e.shift === c.shift);
    const sub = c.substitute ? slot.find((e) => e.staffId === c.substitute && e.modifiedAt === c.at) : undefined;
    const touched = slot.some((e) => (e.modifiedAt ?? '') > c.at) || (c.substitute && !sub);
    if (touched) {
      warnings.push(`${where}在核准後被手動改過，沒有自動改回，請到班表調整`);
      continue;
    }
    if (entries.some((e) => e.date === c.date && e.staffId === form.staffId)) {
      warnings.push(`${where}：申請人當天已經在班表上，沒有再排上`);
      continue;
    }
    rosters.set(period.id, [...entries.filter((e) => e !== sub), { ...c.entry }]);
  }
  for (const [periodId, entries] of rosters) deps.repo.replacePeriodRoster(periodId, entries);
  return warnings;
}

const changesText = (changes: RosterChange[], nameOf: (id: string) => string) =>
  changes
    .map((c) => `${md(c.date)} ${SHIFT_NAME[c.shift]}${c.substitute ? ` → ${nameOf(c.substitute)}` : ' 移除（缺口）'}`)
    .join('、');

// ---- views ----

/** A form plus the names and rights the pages need. */
export interface LeaveFormView extends LeaveForm {
  name: string;
  kindLabel: string;
  statusLabel: string;
  /** Who it waits for, or who decides it (the 主管 for the 店長本人's own). */
  authority: Reviewer;
  /** Names of the 職務代理人, by Staff id. */
  names: Record<string, string>;
  can: { withdraw: boolean; resubmit: boolean; decide: boolean; cancel: boolean };
  /** Days 取消請假 may still take off (not started yet); empty when it cannot be cancelled. */
  cancellable: IsoDate[];
}

function viewOf(deps: Deps, viewer: Viewer, rules: Rules, f: LeaveForm, names: Map<string, string>): LeaveFormView {
  const authority = waitingFor(f.status) ?? authorityFor(rules, f.staffId);
  const me = reviewerOf(viewer);
  const own = viewer.staffId === f.staffId;
  const notApproved = f.status === 'managerPending' || f.status === 'returned' || (f.status === 'ownerPending' && !f.managerApprovedAt);
  const cancellable = me && managerApproved(f) ? daysAhead(deps, f) : [];
  const ids = [f.staffId, ...f.days.map((d) => d.substitute).filter((x): x is string => !!x)];
  return {
    ...f,
    name: names.get(f.staffId) ?? f.staffId,
    kindLabel: LEAVE_KIND_LABEL[f.kind],
    statusLabel: f.status === 'ownerPending' && f.managerApprovedAt ? '店長已核准・待主管核准' : FORM_STATUS_LABEL[f.status],
    authority,
    names: Object.fromEntries(ids.map((id) => [id, names.get(id) ?? id])),
    can: {
      withdraw: own && notApproved,
      resubmit: own && f.status === 'returned',
      // The 店長's level, open to the 主管 too; the 主管's own level comes with V4.
      decide: f.status === 'managerPending' && !!me,
      cancel: cancellable.length > 0,
    },
    cancellable,
  };
}

const newest = (a: LeaveForm, b: LeaveForm) => b.date.localeCompare(a.date) || b.submittedAt.localeCompare(a.submittedAt);

const staffNames = (deps: Deps) => new Map(deps.repo.listStaff().map((s) => [s.id, s.name]));

function audit(at: string, viewer: Viewer, action: string, f: LeaveForm, detail?: string): AuditEntry {
  return { at, actor: viewer.email, action, target: f.id, detail: `${f.staffId} ${detail ?? summarize(f)}` };
}

/** Runs `work` under the write lock with the form `id`, then saves it and its audit line. */
function changeForm<T = undefined>(
  deps: Deps,
  viewer: Viewer,
  id: string | undefined,
  work: (form: LeaveForm, rules: Rules, now: string) => { form: LeaveForm; action: string; detail?: string; extra?: T },
): { form: LeaveForm; extra?: T } {
  if (!id) throw new AppError('INVALID_INPUT', '缺少請假單 id');
  return deps.repo.runExclusive(() => {
    const form = recentForms(deps).find((f) => f.id === id);
    if (!form) throw new AppError('NOT_FOUND', '找不到這張請假單');
    const rules = loadRules(deps.repo);
    const now = isoSeconds(deps.clock.now());
    const out = work(form, rules, now);
    const saved = { ...out.form, updatedAt: now };
    deps.repo.updateLeaveForms([saved]);
    deps.repo.appendAudits([audit(now, viewer, out.action, saved, out.detail)]);
    return { form: saved, extra: out.extra };
  });
}

/** The 店長's approval: roster changed, then on to the 主管. */
function managerApprove(deps: Deps, viewer: Viewer, form: LeaveForm, now: string): { form: LeaveForm; detail: string } {
  const { changes, notes } = applyToRoster(deps, form, now);
  const names = staffNames(deps);
  const roster = changes.length ? `；班表：${changesText(changes, (id) => names.get(id) ?? id)}` : '';
  return {
    form: {
      ...form,
      status: 'ownerPending',
      returnedBy: null,
      decidedBy: viewer.email,
      decidedAt: now,
      managerApprovedBy: viewer.email,
      managerApprovedAt: now,
      rosterChanges: changes,
    },
    detail: `${summarize(form)}${roster}${notes.length ? `；${notes.join('；')}` : ''}`,
  };
}

function requireStaff(viewer: Viewer): string {
  if (!viewer.staffId) throw new AppError('FORBIDDEN', '只有排班名單上的同事可以請假；店長請用代填');
  return viewer.staffId;
}

function create(deps: Deps, viewer: Viewer, staffId: string, input: LeaveFormInput, proxy: boolean): LeaveForm {
  return deps.repo.runExclusive(() => {
    const rules = loadRules(deps.repo);
    const { fields, startedAt } = buildFields(deps, staffId, input);
    const nowMs = deps.clock.now();
    const now = isoSeconds(nowMs);
    const authority = authorityFor(rules, staffId);
    let form: LeaveForm = {
      id: `lv-${staffId}-${fields.date}-${nowMs}`,
      staffId,
      ...fields,
      status: pendingStatusFor(authority),
      returnedBy: null,
      overdue: isOverdue(startedAt, nowMs, rules.num('申請時限（小時）')),
      proxy,
      submittedAt: now,
      updatedAt: now,
      decidedBy: null,
      decidedAt: null,
      note: '',
      managerApprovedBy: null,
      managerApprovedAt: null,
      rosterChanges: [],
    };
    let detail: string | undefined;
    // A form the 店長 fills in counts as approved by the 店長 (the 店長本人's own still goes to the 主管 first).
    if (proxy && authority === 'manager') ({ form, detail } = managerApprove(deps, viewer, form, now));
    deps.repo.addLeaveForms([form]);
    deps.repo.appendAudits([audit(now, viewer, proxy ? '請假單代填' : '請假單送出', form, detail)]);
    return form;
  });
}

// ---- colleague ----

/** The applicant's published shifts on `date` and who may stand in. */
export function getLeaveDay(deps: Deps, viewer: Viewer, date: string | undefined, opts: { staffId?: string; formId?: string } = {}): LeaveDay {
  const who = opts.staffId && viewer.isAdmin ? opts.staffId : requireStaff(viewer);
  if (!date || !isIsoDate(date)) throw new AppError('INVALID_DATE', '日期格式不對');
  const applicant = deps.repo.listStaff().find((s) => s.id === who);
  if (!applicant) throw new AppError('NOT_FOUND', `名單上沒有這個人：${who}`);
  const day = dayShift(deps, who, date);
  return { ...day, candidates: candidatesFor(deps, applicant, date, day.shifts, opts.formId) };
}

/** The colleague's own forms, newest first. */
export function getMyLeaveForms(deps: Deps, viewer: Viewer): LeaveFormView[] {
  const me = requireStaff(viewer);
  const rules = loadRules(deps.repo);
  const names = staffNames(deps);
  return recentForms(deps)
    .filter((f) => f.staffId === me)
    .sort(newest)
    .map((f) => viewOf(deps, viewer, rules, f, names));
}

export function submitLeaveForm(deps: Deps, viewer: Viewer, input: LeaveFormInput): LeaveForm {
  return create(deps, viewer, requireStaff(viewer), input, false);
}

/** Sends a returned form back, fixed, to whoever returned it. */
export function resubmitLeaveForm(deps: Deps, viewer: Viewer, id: string | undefined, input: LeaveFormInput): LeaveForm {
  const me = requireStaff(viewer);
  return changeForm(deps, viewer, id, (form, rules) => {
    if (form.staffId !== me) throw new AppError('FORBIDDEN', '只能修改自己的請假單');
    if (form.status !== 'returned') throw new AppError('INVALID_INPUT', '只有被退回的請假單可以修改重送');
    const { fields } = buildFields(deps, me, input, form.id);
    const to = form.returnedBy ?? authorityFor(rules, me);
    return { form: { ...form, ...fields, status: pendingStatusFor(to), returnedBy: null }, action: '請假單重送' };
  }).form;
}

/** Withdraws the colleague's own form before the 店長 approves it. */
export function withdrawLeaveForm(deps: Deps, viewer: Viewer, id: string | undefined): LeaveForm {
  const me = requireStaff(viewer);
  return changeForm(deps, viewer, id, (form) => {
    if (form.staffId !== me) throw new AppError('FORBIDDEN', '只能撤回自己的請假單');
    const open = form.status === 'managerPending' || form.status === 'returned' || (form.status === 'ownerPending' && !form.managerApprovedAt);
    if (!open) {
      const why = form.managerApprovedAt ? '店長已核准，要取消請找店長' : `${FORM_STATUS_LABEL[form.status]}的請假單不能撤回`;
      throw new AppError('INVALID_INPUT', why);
    }
    return { form: { ...form, status: 'withdrawn' }, action: '請假單撤回' };
  }).form;
}

// ---- 店長 / 主管 ----

export interface LeaveFormAdminView {
  /** Waiting for this viewer, oldest first. */
  pending: LeaveFormView[];
  /** Month shown (YYYY-MM) and every form with a day in it, newest first. */
  month: string;
  forms: LeaveFormView[];
  /** Colleagues the 店長 / 主管 may fill in for. */
  staff: { staffId: string; name: string }[];
}

export function getLeaveFormAdmin(deps: Deps, viewer: Viewer, month?: string): LeaveFormAdminView {
  const me = reviewerOf(viewer);
  if (!me) throw new AppError('FORBIDDEN', '只有店長或主管可以查看');
  const m = month && /^\d{4}-(0[1-9]|1[0-2])$/.test(month) ? month : deps.clock.today().slice(0, 7);
  const rules = loadRules(deps.repo);
  const staff = deps.repo.listStaff();
  const names = new Map(staff.map((s) => [s.id, s.name]));
  const view = (f: LeaveForm) => viewOf(deps, viewer, rules, f, names);
  const pending = recentForms(deps)
    // Both may decide the 店長's level; the 主管 also sees what waits for the 主管.
    .filter((f) => f.status === 'managerPending' || (me === 'owner' && f.status === 'ownerPending'))
    .sort((a, b) => a.submittedAt.localeCompare(b.submittedAt))
    .map(view);
  const forms = deps.repo.listLeaveForms(`${m}-01`, `${m}-31`).sort(newest).map(view);
  const today = deps.clock.today();
  return {
    pending,
    month: m,
    forms,
    staff: staff.filter((s) => employedOn(s, today) || (s.endDate ?? '') >= addDays(today, -62)).map((s) => ({ staffId: s.id, name: s.name })),
  };
}

/**
 * The 店長's level: 核准 (roster changed, on to the 主管), 退回修改 (needs a
 * reason) or 駁回 (roster untouched). The 主管 may act on it too. The 主管's
 * own level comes with V4.
 */
export function decideLeaveForm(deps: Deps, viewer: Viewer, id: string | undefined, decision: Decision, note: string | undefined): LeaveForm {
  const reason = (note ?? '').trim().slice(0, 500);
  if (decision === 'return' && !reason) throw new AppError('INVALID_INPUT', '退回時請寫原因，讓同事知道要改什麼');
  return changeForm(deps, viewer, id, (form, _rules, now) => {
    const who = waitingFor(form.status);
    if (!who) throw new AppError('INVALID_INPUT', `這張請假單${FORM_STATUS_LABEL[form.status]}，不用再審核`);
    if (who === 'owner') throw new AppError('INVALID_INPUT', '主管核准請假單在下一版開放');
    if (!reviewerOf(viewer)) throw new AppError('FORBIDDEN', '只有店長或主管可以審核');
    if (decision === 'approve') {
      const out = managerApprove(deps, viewer, form, now);
      return { form: { ...out.form, note: reason }, action: '請假單核准', detail: out.detail };
    }
    return {
      form: { ...form, status: statusAfter(decision), returnedBy: decision === 'return' ? who : null, decidedBy: viewer.email, decidedAt: now, note: reason },
      action: `請假單${DECISION_LABEL[decision]}`,
      detail: `${summarize(form)}${reason ? `；原因：${reason}` : ''}`,
    };
  }).form;
}

/** The 店長 (or 主管) fills in a form for a colleague: the 店長's level approved at once (the 店長本人's own goes to the 主管). */
export function fileLeaveFormFor(deps: Deps, viewer: Viewer, staffId: string | undefined, input: LeaveFormInput): LeaveForm {
  if (!reviewerOf(viewer)) throw new AppError('FORBIDDEN', '只有店長或主管可以代填');
  if (!staffId || !deps.repo.listStaff().some((s) => s.id === staffId)) throw new AppError('INVALID_INPUT', '請選擇同事');
  return create(deps, viewer, staffId, input, true);
}

export interface CancelResult {
  /** The form as it stands: voided, or (split) keeping the days not taken off. */
  form: LeaveForm;
  /** When only some days were taken off: the new voided form holding them. */
  split: LeaveForm | null;
  /** Slots that were not put back (changed by hand since). */
  warnings: string[];
}

/**
 * 取消請假 by the 店長 or 主管 once the 店長's level approved it: takes off
 * `dates` (default: every day not started yet), each of which must still be
 * ahead, and puts the roster back where nobody changed it since. Taking off
 * every day voids the form; taking off some splits it (拆單): the form keeps
 * the other days (the 主管 may change their type later) and a new voided form
 * holds the days taken off.
 */
export function cancelLeaveForm(
  deps: Deps,
  viewer: Viewer,
  id: string | undefined,
  note: string | undefined,
  dates: string[] = [],
): CancelResult {
  if (!reviewerOf(viewer)) throw new AppError('FORBIDDEN', '只有店長或主管可以取消請假');
  if (!id) throw new AppError('INVALID_INPUT', '缺少請假單 id');
  const reason = (note ?? '').trim().slice(0, 500);
  return deps.repo.runExclusive(() => {
    const form = recentForms(deps).find((f) => f.id === id);
    if (!form) throw new AppError('NOT_FOUND', '找不到這張請假單');
    if (!managerApproved(form)) throw new AppError('INVALID_INPUT', '只有店長已核准的請假單可以取消；待審的請用駁回');
    const ahead = daysAhead(deps, form);
    const own = new Set(form.days.map((d) => d.date));
    const wanted = dates.length ? [...new Set(dates)] : ahead;
    for (const d of wanted) {
      if (!own.has(d)) throw new AppError('INVALID_INPUT', `這張請假單沒有 ${isIsoDate(d) ? md(d) : d}`);
      if (!ahead.includes(d)) throw new AppError('INVALID_INPUT', `${md(d)} 的請假時段已經開始，不能取消；請主管改假別`);
    }
    if (!wanted.length) throw new AppError('INVALID_INPUT', '請假時段都已經開始，不能取消；請主管改假別');

    const off = new Set(wanted);
    const nowMs = deps.clock.now();
    const now = isoSeconds(nowMs);
    const offChanges = form.rosterChanges.filter((c) => off.has(c.date));
    const warnings = revertRoster(deps, { ...form, rosterChanges: offChanges });
    const tail = `${reason ? `；原因：${reason}` : ''}${warnings.length ? `；未改回：${warnings.join('；')}` : ''}`;
    const voided = (f: LeaveForm): LeaveForm => ({ ...f, status: 'voided', decidedBy: viewer.email, decidedAt: now, note: reason, updatedAt: now });

    if (off.size === form.days.length) {
      const saved = voided(form);
      deps.repo.updateLeaveForms([saved]);
      deps.repo.appendAudits([audit(now, viewer, '取消請假', saved, `${summarize(form)}${tail}`)]);
      return { form: saved, split: null, warnings };
    }

    // 拆單: the form keeps the other days; a new voided form holds the days taken off.
    const keepDays = form.days.filter((d) => !off.has(d.date));
    const offDays = form.days.filter((d) => off.has(d.date));
    const kept: LeaveForm = {
      ...form,
      date: keepDays[0].date,
      days: keepDays,
      dayCount: keepDays.length,
      rosterChanges: form.rosterChanges.filter((c) => !off.has(c.date)),
      updatedAt: now,
    };
    const split: LeaveForm = voided({
      ...form,
      id: `${form.id}-x${nowMs}`,
      date: offDays[0].date,
      days: offDays,
      dayCount: offDays.length,
      rosterChanges: offChanges,
      splitFrom: form.id,
    });
    deps.repo.updateLeaveForms([kept]);
    deps.repo.addLeaveForms([split]);
    deps.repo.appendAudits([
      audit(now, viewer, '取消請假（拆單）', split, `${summarize(split)}，拆自 ${form.id}，保留 ${summarize(kept)}${tail}`),
    ]);
    return { form: kept, split, warnings };
  });
}

/** Forms waiting for the 店長 (the 主管's level comes with V4), for the home banner. */
export function countWaitingLeaveForms(deps: Deps, viewer: Viewer): number {
  return reviewerOf(viewer) === 'manager' ? recentForms(deps).filter((f) => f.status === 'managerPending').length : 0;
}

/** The colleague's own forms returned for fixing. */
export function countReturnedLeaveForms(deps: Deps, viewer: Viewer): number {
  return viewer.staffId ? recentForms(deps).filter((f) => f.staffId === viewer.staffId && f.status === 'returned').length : 0;
}

