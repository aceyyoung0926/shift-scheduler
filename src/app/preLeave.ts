import { paidHolidayNames } from './paidHolidays';
import { offLabel } from '../domain/shiftOff';
import { datesFrom, isIsoDate, weekdayIndex } from '../domain/dates';
import {
  BLOCKING_LEAVE_STATUSES,
  isRostered,
  type IsoDate,
  type LeaveStatus,
  type LeaveType,
  type OvertimeSignup,
  type Role,
  type ShiftCode,
  type ShiftUnavailability,
  type SpecialDayKind,
  type Staff,
} from '../domain/types';
import { annualQuotaWarning } from './annualLeave';
import type { Viewer } from './auth';
import { AppError } from './errors';
import { countsTowardCap, currentWindow, dailyCap, LeaveTx, windowsAround, type RegistrationWindow } from './leave';
import { totalCapOn } from '../scheduler/days';
import { activeOvertime } from './overtime';
import type { AuditEntry, Deps } from './ports';
import { lateShiftCap, loadRules, weekendShiftCaps } from './rules';
import { ONLY_SHIFT_CLEARED, ONLY_SHIFT_SET } from './shiftOffMarks';

// 預排休: the 店長 fills a whole period for everyone on one grid, before or
// while registration is open. Every cell holds ONE mark:
//   休 / 特休 / 年假  = a LeaveRequests row entered on the person's behalf (approved at once, the
//                       same as the 休假管理 代登記: past full days, past the period cap),
//   早班 / 晚班       = only that shift that day, stored as 不排 the other shift (Unavailable),
//   加班              = an overtime sign-up (only on SpecialDays 加班日). Overtime is NOT part of the one-mark
//                       cell: a person may sign up for 早班 加班, 晚班 加班 or both on the same day, whatever
//                       their usual 可上班別 or earlyOnly / lateOnly marks say (the only things that refuse
//                       are a whole-day leave the same day and an early-only day's late shift).
// The caps never refuse the 店長 here; the page marks the breaches (preLeaveWarnings).

export type PreLeaveMark =
  | 'designated'
  | 'special'
  | 'annual'
  | 'earlyOnly'
  | 'lateOnly'
  | 'overtimeEarly'
  | 'overtimeLate'
  /** Removes that shift's overtime sign-up only (the other shift's and the cell stay). */
  | 'clearOvertimeEarly'
  | 'clearOvertimeLate';

const MARKS: readonly PreLeaveMark[] = [
  'designated',
  'special',
  'annual',
  'earlyOnly',
  'lateOnly',
  'overtimeEarly',
  'overtimeLate',
  'clearOvertimeEarly',
  'clearOvertimeLate',
];
const LEAVE_MARKS: readonly PreLeaveMark[] = ['designated', 'special', 'annual'];
const SHIFT_NAME: Record<ShiftCode, string> = { early: '早班', late: '晚班' };
const LEAVE_NAME: Record<LeaveType, string> = { designated: '休假', special: '特休', annual: '年假' };
const MARK_NAME: Record<PreLeaveMark, string> = {
  designated: '休假',
  special: '特休',
  annual: '年假',
  earlyOnly: '早班',
  lateOnly: '晚班',
  overtimeEarly: '加班（早班）',
  overtimeLate: '加班（晚班）',
  clearOvertimeEarly: '取消加班（早班）',
  clearOvertimeLate: '取消加班（晚班）',
};
const ACTIVE: readonly LeaveStatus[] = BLOCKING_LEAVE_STATUSES;
const DAY_MS = 86_400_000;

export type PreLeaveCell =
  | { kind: 'leave'; id: string; type: LeaveType; status: LeaveStatus; /** Written by 補排年假 (來源 = 自動分配年假). */ auto?: true }
  /** Only this shift that day (the other one is 不排). */
  | { kind: 'only'; shift: ShiftCode }
  /** Both shifts are 不排 (e.g. from an import): not leave; shown as ×, cleared by a tap. */
  | { kind: 'blocked' };

/** The overtime sign-ups of one person on one day: the id per shift, null = none (both may be set). */
export interface PreLeaveOvertime {
  early: string | null;
  late: string | null;
}

export interface PreLeavePerson {
  staffId: string;
  name: string;
  shortName: string;
  role: Role;
  allowedShifts: ShiftCode[];
  /** One cell per date of the period, null = empty. */
  cells: (PreLeaveCell | null)[];
  /** Overtime sign-ups per date, independent of `cells`; null = none that day. */
  overtime: (PreLeaveOvertime | null)[];
}

export interface PreLeaveView {
  window: RegistrationWindow;
  /** Period already published: the grid is read only. */
  published: boolean;
  /** The periods the 店長 may fill in (around today), oldest first. */
  windows: { periodId: string; startDate: IsoDate; endDate: IsoDate; state: RegistrationWindow['state'] }[];
  dates: { date: IsoDate; weekday: number; special: { kind: SpecialDayKind; note: string } | null; paidHoliday?: string; overtimeQuota: number }[];
  /** People of the period in roster order (pharmacists first, then the Staff tab order). */
  people: PreLeavePerson[];
  /** Daily 休假 cap per role, per date (Rules). */
  caps: Record<Role, number[]>;
  /** 每期指定休假上限 (指定休假 + 特休 together; 年假 is not counted, plan §4.2). */
  designatedCap: number;
  /** 晚班人數上限 (Rules). */
  lateCap: number;
  /** 週末早／晚班人數上限 (Rules). */
  weekendEarlyCap: number;
  weekendLateCap: number;
  /** AnnualQuota rows the system ignores (期別 not a 年假季 key), shown as a warning; null = none. */
  annualQuotaWarning: string | null;
}

const ROLE_ORDER: Record<Role, number> = { pharmacist: 0, assistant: 1 };
const isoSeconds = (ms: number) => new Date(ms).toISOString().slice(0, 19) + 'Z';
const md = (date: string) => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;
const lengthOf = (w: RegistrationWindow) => Math.round((Date.parse(w.endDate) - Date.parse(w.startDate)) / DAY_MS) + 1;

function resolveWindow(deps: Deps, periodId: string | undefined): RegistrationWindow {
  const rules = loadRules(deps.repo);
  if (!periodId) return currentWindow(deps, rules);
  const w = windowsAround(deps, rules).find((x) => x.periodId === periodId);
  if (!w) throw new AppError('NOT_FOUND', '找不到這一期');
  return w;
}

const isPublished = (deps: Deps, w: RegistrationWindow) =>
  deps.repo.listPeriods().find((p) => p.id === w.periodId)?.status === 'published';

const employedIn = (s: Staff, w: Pick<RegistrationWindow, 'startDate' | 'endDate'>) =>
  (!s.startDate || s.startDate <= w.endDate) && (!s.endDate || s.endDate >= w.startDate);

/** The 店長's whole-period grid: everyone in roster order, one cell per day, with what is already registered. */
export function getPreLeave(deps: Deps, periodId?: string): PreLeaveView {
  const rules = loadRules(deps.repo);
  const window = resolveWindow(deps, periodId);
  const staff = deps.repo.listStaff();
  const sheetOrder = new Map(staff.map((s, i) => [s.id, i]));
  const people = staff
    .filter((s) => isRostered(s) && employedIn(s, window))
    .sort((a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role] || sheetOrder.get(a.id)! - sheetOrder.get(b.id)!);
  const dates = datesFrom(window.startDate, lengthOf(window));
  const index = new Map(dates.map((d, i) => [d, i]));
  const specials = new Map(deps.repo.listSpecialDays(window.startDate, window.endDate).map((d) => [d.date, d]));
  const paid = paidHolidayNames(deps.repo, window.startDate, window.endDate, specials);

  const leaves = deps.repo
    .listLeaves(window.startDate, window.endDate)
    .filter((l) => l.periodId === window.periodId && ACTIVE.includes(l.status));
  const signups = activeOvertime(deps, window);
  const unavailable = deps.repo
    .listUnavailability(window.startDate, window.endDate)
    .filter((u) => u.periodId === window.periodId);

  const rows = people.map((s): PreLeavePerson => {
    const cells: (PreLeaveCell | null)[] = dates.map(() => null);
    const overtime: (PreLeaveOvertime | null)[] = dates.map(() => null);
    for (const u of unavailable.filter((x) => x.staffId === s.id)) {
      const i = index.get(u.date);
      if (i === undefined) continue;
      const cur = cells[i];
      cells[i] = cur ? { kind: 'blocked' } : { kind: 'only', shift: u.shift === 'early' ? 'late' : 'early' };
    }
    for (const o of signups.filter((x) => x.staffId === s.id)) {
      const i = index.get(o.date);
      if (i === undefined) continue;
      overtime[i] = { early: null, late: null, ...overtime[i], [o.shift]: o.id };
    }
    for (const l of leaves.filter((x) => x.staffId === s.id)) {
      const i = index.get(l.date);
      if (i !== undefined) cells[i] = { kind: 'leave', id: l.id, type: l.type, status: l.status, ...(l.auto ? { auto: true as const } : {}) };
    }
    return { staffId: s.id, name: s.name, shortName: s.shortName, role: s.role, allowedShifts: s.allowedShifts, cells, overtime };
  });

  return {
    window,
    published: isPublished(deps, window),
    windows: windowsAround(deps, rules).map((w) => ({ periodId: w.periodId, startDate: w.startDate, endDate: w.endDate, state: w.state })),
    dates: dates.map((date) => {
      const sp = specials.get(date);
      return {
        date,
        weekday: weekdayIndex(date),
        special: sp ? { kind: sp.kind, note: sp.note } : null,
        ...(paid.has(date) ? { paidHoliday: paid.get(date) } : {}),
        overtimeQuota: sp?.kind === 'overtime' ? sp.overtimeQuota : 0,
      };
    }),
    people: rows,
    caps: {
      pharmacist: dates.map((d) => dailyCap(rules, 'pharmacist', d)),
      assistant: dates.map((d) => dailyCap(rules, 'assistant', d)),
    },
    designatedCap: rules.num('每期指定休假上限'),
    annualQuotaWarning: annualQuotaWarning(deps),
    lateCap: lateShiftCap(rules),
    weekendEarlyCap: weekendShiftCaps(rules).early,
    weekendLateCap: weekendShiftCaps(rules).late,
  };
}

/**
 * Whole-day leave (休 / 特休 / 年假) on day `i`, per role, and whether the day is over the daily cap of
 * either role (藥師 `每日休假上限：藥師`, 助理 weekday / weekend caps in `view.caps`). One source for the
 * red warning (`preLeaveWarnings`) and for the 休假人數 row, which shows the total on a normal day and
 * the 藥師+助理 split only when `over`.
 */
export function leaveCountOn(view: PreLeaveView, i: number): { pharmacist: number; assistant: number; over: boolean } {
  const n = (role: Role) => view.people.filter((p) => p.role === role && p.cells[i]?.kind === 'leave').length;
  const pharmacist = n('pharmacist');
  const assistant = n('assistant');
  return { pharmacist, assistant, over: pharmacist > view.caps.pharmacist[i] || assistant > view.caps.assistant[i] };
}

/**
 * Where a role stands against its daily cap on day `i`: 'over' (the red warning), 'full' (exactly at the cap,
 * a hint only: the 店長 may still go past it) or null. An overtime day takes no leave, so it is never 'full'.
 */
export function leaveLevelOn(view: PreLeaveView, i: number): Record<Role, 'full' | 'over' | null> {
  const count = leaveCountOn(view, i);
  const level = (role: Role) => {
    const cap = view.caps[role][i];
    if (count[role] > cap) return 'over';
    return count[role] === cap && view.dates[i].special?.kind !== 'overtime' ? 'full' : null;
  };
  return { pharmacist: level('pharmacist'), assistant: level('assistant') };
}

export interface PreLeaveWarnings {
  /** Days with more people of a role off than the daily cap. */
  days: { date: IsoDate; role: Role; taken: number; cap: number }[];
  /** People with more 指定休假 + 特休 than the period cap. */
  people: { staffId: string; designated: number; cap: number }[];
  /** Overtime shifts with more sign-ups than places. */
  overtime: { date: IsoDate; shift: ShiftCode; taken: number; quota: number }[];
  /** Shifts whose overtime sign-ups alone are more than the 晚班人數上限 (weekday late) / 週末早／晚班人數上限 (Saturday, Sunday). */
  lateOver: { date: IsoDate; shift: ShiftCode; taken: number; cap: number }[];
}

/**
 * Everything the grid shows in red. The same function judges the page (live,
 * as cells change) and the tests; the server never refuses on these.
 */
export function preLeaveWarnings(view: PreLeaveView): PreLeaveWarnings {
  const out: PreLeaveWarnings = { days: [], people: [], overtime: [], lateOver: [] };
  view.dates.forEach((d, i) => {
    for (const role of ['pharmacist', 'assistant'] as const) {
      const taken = leaveCountOn(view, i)[role];
      const cap = view.caps[role][i];
      if (taken > cap) out.days.push({ date: d.date, role, taken, cap });
    }
    for (const shift of ['early', 'late'] as const) {
      const taken = view.people.filter((p) => {
        return !!p.overtime[i]?.[shift];
      }).length;
      if (taken > d.overtimeQuota) out.overtime.push({ date: d.date, shift, taken, quota: d.overtimeQuota });
      const cap = totalCapOn({ late: view.lateCap, weekendEarly: view.weekendEarlyCap, weekendLate: view.weekendLateCap }, d.date, shift);
      if (cap && taken > cap) out.lateOver.push({ date: d.date, shift, taken, cap });
    }
  });
  for (const p of view.people) {
    const designated = p.cells.filter((c) => c?.kind === 'leave' && countsTowardCap(c.type)).length;
    if (designated > view.designatedCap) out.people.push({ staffId: p.staffId, designated, cap: view.designatedCap });
  }
  return out;
}

export interface SetPreLeaveInput {
  periodId?: string;
  staffId?: string;
  date?: string;
  /** A PreLeaveMark, or blank to clear the cell (leave / only-one-shift; overtime is cleared by clearOvertime*). */
  mark?: string;
}

export interface SetPreLeaveResult {
  /** The one-mark cell as it is now. */
  cell: PreLeaveCell | null;
  /** The overtime sign-ups of the person that day as they are now. */
  overtime: PreLeaveOvertime | null;
}

const isOvertimeMark = (m: string): m is 'overtimeEarly' | 'overtimeLate' => m === 'overtimeEarly' || m === 'overtimeLate';
const isClearOvertime = (m: string): m is 'clearOvertimeEarly' | 'clearOvertimeLate' =>
  m === 'clearOvertimeEarly' || m === 'clearOvertimeLate';

/**
 * Sets (or clears) one mark. The cell (leave / only one shift) holds one mark, so setting another cell
 * mark replaces the old one; the same mark again changes nothing. Overtime is separate: 加班（早班） and
 * 加班（晚班） are two sign-ups that can both exist the same day and are added / removed one by one, and
 * they do not look at the person's 可上班別 or their only-one-shift mark. Whole-day leave and overtime
 * on the same day exclude each other: the second one is REFUSED (nothing is replaced silently).
 * One write lock, one Sheet read per kind, so a tap stays fast.
 */
export function setPreLeave(deps: Deps, viewer: Viewer, input: SetPreLeaveInput): SetPreLeaveResult {
  const mark = (input.mark ?? '') as PreLeaveMark | '';
  if (mark && !MARKS.includes(mark)) throw new AppError('INVALID_INPUT', `不明的標記：${input.mark}`);
  return deps.repo.runExclusive(() => {
    const w = resolveWindow(deps, input.periodId);
    if (isPublished(deps, w)) throw new AppError('ALREADY', '這一期已發佈，預排休不能再改；請用「休假管理」或排班頁手動調整');
    const date = input.date;
    if (!date || !isIsoDate(date) || date < w.startDate || date > w.endDate) {
      throw new AppError('INVALID_DATE', `${date ?? ''} 不在這一期`);
    }
    const person = deps.repo.listStaff().find((s) => s.id === input.staffId);
    if (!person) throw new AppError('NOT_FOUND', '名單上沒有這個人');
    if (!isRostered(person)) throw new AppError('FORBIDDEN', `${person.name} 不參與排班（Staff 分頁「參與排班」= 否），不在預排休表上`);

    const leaves = deps.repo
      .listLeaves(date, date)
      .filter((l) => l.periodId === w.periodId && l.staffId === person.id && ACTIVE.includes(l.status));
    const signups = activeOvertime(deps, w).filter((o) => o.staffId === person.id && o.date === date);
    const periodUnavailable = deps.repo.listUnavailability(w.startDate, w.endDate).filter((u) => u.periodId === w.periodId);
    const myUnavailable = periodUnavailable.filter((u) => u.staffId === person.id && u.date === date);
    const otOf = (shift: ShiftCode) => signups.find((o) => o.shift === shift);
    const overtimeNow = (): PreLeaveOvertime | null => {
      const early = otOf('early')?.id ?? null;
      const late = otOf('late')?.id ?? null;
      return early || late ? { early, late } : null;
    };

    const current = cellOf(leaves[0], myUnavailable);
    const day = deps.repo.listSpecialDays(date, date).find((d) => d.date === date);
    const now = deps.clock.now();
    const at = isoSeconds(now);
    const audits: AuditEntry[] = [];
    const audit = (action: string, detail: string) =>
      audits.push({ at, actor: viewer.email, action, target: `${person.id} ${date}`, detail });

    // ---- overtime: its own sign-up per shift, no cell involved ----
    if (isClearOvertime(mark) || isOvertimeMark(mark)) {
      const shift: ShiftCode = mark === 'overtimeEarly' || mark === 'clearOvertimeEarly' ? 'early' : 'late';
      const existing = otOf(shift);
      if (isClearOvertime(mark)) {
        if (existing) {
          deps.repo.updateOvertime([{ ...existing, status: 'cancelled', cancelledAt: at }]);
          audit('預排休：取消加班', `${SHIFT_NAME[shift]} ${existing.id}`);
          deps.repo.appendAudits(audits);
          signups.splice(signups.indexOf(existing), 1);
        }
        return { cell: current, overtime: overtimeNow() };
      }
      if (existing) return { cell: current, overtime: overtimeNow() }; // idempotent
      if (day?.kind === 'earlyOnly' && shift === 'late') {
        throw new AppError('FORBIDDEN', `${md(date)} ${day.note || '這天'}只開早班，晚班不能標記`);
      }
      if (day?.kind !== 'overtime') {
        throw new AppError('INVALID_DATE', `${md(date)} 不是加班日（特殊日期沒有設為加班日），不能報名加班`);
      }
      if (day.overtimeQuota <= 0) throw new AppError('FORBIDDEN', `${md(date)} 沒有加班名額`);
      if (leaves[0]) {
        throw new AppError('INVALID_INPUT', `${person.name} ${md(date)} 已登記${LEAVE_NAME[leaves[0].type]}，請假和加班同一天不能並存；要加班請先清除休假`);
      }
      const signup: OvertimeSignup = {
        id: `${w.periodId}-${person.id}-${date}-${shift}-${now}`,
        periodId: w.periodId,
        staffId: person.id,
        date,
        shift,
        status: 'active',
        submittedAt: at,
        cancelledAt: null,
      };
      const taken = activeOvertime(deps, w).filter((o) => o.date === date && o.shift === shift).length;
      deps.repo.addOvertime([signup]);
      audit('預排休：報名加班', `${SHIFT_NAME[shift]}${taken >= day.overtimeQuota ? '（超過名額）' : ''}`);
      deps.repo.appendAudits(audits);
      signups.push(signup);
      return { cell: current, overtime: overtimeNow() };
    }

    // ---- the one-mark cell: leave / only one shift / clear ----
    const wanted = wantedCell(mark);
    if (wanted && current && same(current, wanted)) return { cell: current, overtime: overtimeNow() }; // idempotent

    // Judge the new mark before anything is removed, so a refusal leaves the old one in place.
    if (mark === 'earlyOnly' || mark === 'lateOnly') {
      const keep: ShiftCode = mark === 'earlyOnly' ? 'early' : 'late';
      const other: ShiftCode = keep === 'early' ? 'late' : 'early';
      if (!person.allowedShifts.includes(keep)) throw new AppError('FORBIDDEN', `${person.name} 不能上${SHIFT_NAME[keep]}`);
      if (!person.allowedShifts.includes(other)) {
        throw new AppError('INVALID_INPUT', `${person.name} 本來就只上${SHIFT_NAME[keep]}，不用另外標`);
      }
      // An early-only day (除夕) has no late shift: nothing can be put on it, whole-day leave excepted.
      if (day?.kind === 'earlyOnly' && mark === 'lateOnly') {
        throw new AppError('FORBIDDEN', `${md(date)} ${day.note || '這天'}只開早班，晚班不能標記`);
      }
    }
    if (mark && LEAVE_MARKS.includes(mark) && signups.length) {
      throw new AppError(
        'INVALID_INPUT',
        `${person.name} ${md(date)} 已報名加班，請假和加班同一天不能並存；要請假請先取消加班`,
      );
    }

    const tx = new LeaveTx(deps, viewer, w);

    // 1. take away what is there now
    if (current) {
      if (leaves[0]) tx.cancel(leaves[0].id, true); // audited by the leave transaction (店長代取消)
      if (myUnavailable.length) {
        const gone = new Set(myUnavailable);
        deps.repo.replacePeriodUnavailability(w.periodId, periodUnavailable.filter((u) => !gone.has(u)));
        tx.changed(person.id, date, offLabel([...new Set(myUnavailable.map((u) => u.shift))]), '');
        audit(ONLY_SHIFT_CLEARED, myUnavailable.map((u) => `不排${SHIFT_NAME[u.shift]}`).join('、'));
      }
    }

    // 2. put the new mark
    let cell: PreLeaveCell | null = null;
    if (mark && LEAVE_MARKS.includes(mark)) {
      const leave = tx.register(person.id, date, mark as LeaveType, true); // 店長代登記, approved
      cell = { kind: 'leave', id: leave.id, type: leave.type, status: leave.status };
    } else if (mark === 'earlyOnly' || mark === 'lateOnly') {
      const blocked: ShiftUnavailability = {
        periodId: w.periodId,
        staffId: person.id,
        date,
        shift: mark === 'earlyOnly' ? 'late' : 'early',
      };
      const rest = periodUnavailable.filter((u) => !myUnavailable.includes(u));
      deps.repo.replacePeriodUnavailability(w.periodId, [...rest, blocked]);
      tx.changed(person.id, date, '', offLabel([blocked.shift]));
      audit(ONLY_SHIFT_SET, `${MARK_NAME[mark]}（不排${SHIFT_NAME[blocked.shift]}）`);
      cell = { kind: 'only', shift: mark === 'earlyOnly' ? 'early' : 'late' };
    }
    tx.commit();
    if (audits.length) deps.repo.appendAudits(audits);
    return { cell, overtime: overtimeNow() };
  });
}

function cellOf(
  leave: { id: string; type: LeaveType; status: LeaveStatus; auto?: boolean } | undefined,
  unavailable: ShiftUnavailability[],
): PreLeaveCell | null {
  if (leave) return { kind: 'leave', id: leave.id, type: leave.type, status: leave.status, ...(leave.auto ? { auto: true as const } : {}) };
  if (unavailable.length > 1) return { kind: 'blocked' };
  if (unavailable.length === 1) return { kind: 'only', shift: unavailable[0].shift === 'early' ? 'late' : 'early' };
  return null;
}

/** What a cell mark looks like as a cell, ignoring ids. */
function wantedCell(mark: PreLeaveMark | ''): { kind: string; type?: LeaveType; shift?: ShiftCode } | null {
  if (!mark) return null;
  if (LEAVE_MARKS.includes(mark)) return { kind: 'leave', type: mark as LeaveType };
  if (mark === 'earlyOnly') return { kind: 'only', shift: 'early' };
  return { kind: 'only', shift: 'late' };
}

function same(a: PreLeaveCell, b: { kind: string; type?: LeaveType; shift?: ShiftCode }): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === 'leave') return a.type === b.type;
  if (a.kind === 'only') return a.shift === b.shift;
  return false;
}
