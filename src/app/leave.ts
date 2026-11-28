import { addDays, datesFrom, isIsoDate, weekdayIndex } from '../domain/dates';
import { BLOCKING_LEAVE_STATUSES, type IsoDate, type LeaveRequest, type LeaveStatus, type LeaveType, type Role } from '../domain/types';
import type { Viewer } from './auth';
import { AppError } from './errors';
import type { Deps } from './ports';
import { loadRules, type Rules } from './rules';

const DAY_MS = 86_400_000;

/** Epoch ms of `date` at "HH:MM" Taipei time (UTC+8, no DST). */
function taipeiInstant(date: IsoDate, hhmm: string): number {
  return Date.parse(`${date}T${hhmm.padStart(5, '0')}:00+08:00`);
}

export interface RegistrationWindow {
  /** Period being registered for (its start date is its id). */
  periodId: string;
  startDate: IsoDate;
  endDate: IsoDate;
  opensAt: number;
  closesAt: number;
  state: 'before' | 'open';
}

/**
 * The registration window that matters now: the one for the next period if it
 * has not closed yet, otherwise the one after it (not open yet). Periods are a
 * fixed cycle anchored at the earliest period in the Periods tab.
 */
export function currentWindow(deps: Deps, rules: Rules = loadRules(deps.repo)): RegistrationWindow {
  const starts = deps.repo.listPeriods().map((p) => p.startDate).sort();
  if (!starts.length) throw new AppError('NOT_FOUND', '尚未設定任何期別');
  const anchor = starts[0];
  const len = rules.num('期別天數');
  const time = rules.text('登記開放時間');
  const now = deps.clock.now();
  const today = deps.clock.today();

  const k = Math.floor((Date.parse(today) - Date.parse(anchor)) / DAY_MS / len);
  for (let i = 0; i < 3; i++) {
    const current = addDays(anchor, (k + i) * len);
    const target = addDays(current, len);
    const opensAt = taipeiInstant(addDays(current, rules.num('登記開放（期別第幾天）')), time);
    const closesAt = taipeiInstant(addDays(current, rules.num('登記截止（期別第幾天）')), time);
    if (now < closesAt) {
      return { periodId: target, startDate: target, endDate: addDays(target, len - 1), opensAt, closesAt, state: now >= opensAt ? 'open' : 'before' };
    }
  }
  throw new AppError('INTERNAL', 'Registration window not found');
}

const ACTIVE: readonly LeaveStatus[] = BLOCKING_LEAVE_STATUSES; // active, pending, approved

/** Max people of `role` on leave on `date`. */
export function dailyCap(rules: Rules, role: Role, date: IsoDate): number {
  if (role === 'pharmacist') return rules.num('每日休假上限：藥師');
  return weekdayIndex(date) >= 5 ? rules.num('每日休假上限：助理週末') : rules.num('每日休假上限：助理平日');
}

export interface DayStatus {
  date: IsoDate;
  weekday: number;
  /** Leave already taken by the viewer's role that day, and the cap. */
  taken: number;
  cap: number;
  full: boolean;
  /** The viewer's own leave that day, if any. */
  mine: { id: string; type: LeaveType; status: LeaveStatus } | null;
}

export interface RegistrationView {
  window: RegistrationWindow;
  /** Designated-leave days the viewer has in the period, and the period cap. */
  designatedUsed: number;
  designatedCap: number;
  days: DayStatus[];
}

function roleOf(deps: Deps, staffId: string): Role | undefined {
  return deps.repo.listStaff().find((s) => s.id === staffId)?.role;
}

/** Calendar for the viewer's role: per-day usage against the cap, and own leave. */
export function getRegistration(deps: Deps, viewer: Viewer): RegistrationView {
  const rules = loadRules(deps.repo);
  const window = currentWindow(deps, rules);
  const staff = deps.repo.listStaff();
  const role: Role = staff.find((s) => s.id === viewer.staffId)?.role ?? 'assistant';
  const roleIds = new Set(staff.filter((s) => s.role === role).map((s) => s.id));
  const leaves = deps.repo
    .listLeaves(window.startDate, window.endDate)
    .filter((l) => l.periodId === window.periodId && ACTIVE.includes(l.status));

  const len = Math.round((Date.parse(window.endDate) - Date.parse(window.startDate)) / DAY_MS) + 1;
  const days = datesFrom(window.startDate, len).map((date): DayStatus => {
    const that = leaves.filter((l) => l.date === date);
    const taken = that.filter((l) => roleIds.has(l.staffId)).length;
    const cap = dailyCap(rules, role, date);
    const mine = that.find((l) => l.staffId === viewer.staffId);
    return {
      date,
      weekday: weekdayIndex(date),
      taken,
      cap,
      full: taken >= cap,
      mine: mine ? { id: mine.id, type: mine.type, status: mine.status } : null,
    };
  });

  return {
    window,
    designatedUsed: leaves.filter((l) => l.staffId === viewer.staffId && l.type === 'designated').length,
    designatedCap: rules.num('每期指定休假上限'),
    days,
  };
}

export interface DayEntry {
  name: string;
  role: Role;
  /** Server receipt time, ISO 8601. */
  submittedAt: string;
  status: LeaveStatus;
  /** Kind of leave: only for the viewer's own entries and the manager. */
  type: LeaveType | null;
  isMe: boolean;
}

/** Who has registered leave on a day of the period being registered, first come first. */
export function getDayRegistrations(deps: Deps, viewer: Viewer, date: string | undefined): DayEntry[] {
  const window = currentWindow(deps);
  if (!date || !isIsoDate(date) || date < window.startDate || date > window.endDate) {
    throw new AppError('INVALID_DATE', '日期不在這一期');
  }
  const staff = new Map(deps.repo.listStaff().map((s) => [s.id, s]));
  return deps.repo
    .listLeaves(date, date)
    .filter((l) => l.periodId === window.periodId && ACTIVE.includes(l.status))
    .sort((a, b) => a.submittedAt.localeCompare(b.submittedAt))
    .map((l) => {
      const s = staff.get(l.staffId);
      const isMe = l.staffId === viewer.staffId;
      return {
        name: s?.name ?? l.staffId,
        role: s?.role ?? 'assistant',
        submittedAt: l.submittedAt,
        status: l.status,
        type: isMe || viewer.isAdmin ? l.type : null,
        isMe,
      };
    });
}

function requireOpen(deps: Deps, rules: Rules): RegistrationWindow {
  const window = currentWindow(deps, rules);
  if (window.state !== 'open') throw new AppError('CLOSED', '現在不是登記期間');
  return window;
}

/**
 * Registers a day of 指定休假 for the signed-in colleague. Serialized under
 * the write lock so the daily cap is first come, first served.
 */
export function registerLeave(deps: Deps, viewer: Viewer, date: string | undefined): LeaveRequest {
  const staffId = requireStaff(viewer);
  return deps.repo.runExclusive(() => registerOne(deps, viewer, staffId, date));
}

export interface BatchResult {
  date: string;
  ok: boolean;
  status?: LeaveStatus;
  code?: string;
  message?: string;
}

/**
 * Registers several days in one go (one lock, earliest date first). Each day
 * stands on its own: a day someone else just filled fails alone and the rest
 * still go through.
 */
export function registerLeaves(deps: Deps, viewer: Viewer, dates: string[]): BatchResult[] {
  const staffId = requireStaff(viewer);
  const unique = [...new Set(dates)].sort();
  if (!unique.length) throw new AppError('INVALID_INPUT', '請先選擇日期');
  if (unique.length > 42) throw new AppError('INVALID_INPUT', '一次最多登記 42 天');
  return deps.repo.runExclusive(() =>
    unique.map((date): BatchResult => {
      try {
        const leave = registerOne(deps, viewer, staffId, date);
        return { date, ok: true, status: leave.status };
      } catch (err) {
        if (err instanceof AppError) return { date, ok: false, code: err.code, message: err.message };
        throw err;
      }
    }),
  );
}

function requireStaff(viewer: Viewer): string {
  if (!viewer.staffId) throw new AppError('FORBIDDEN', '只有同事可以登記自己的休假');
  return viewer.staffId;
}

/** One registration; the caller holds the write lock. */
function registerOne(deps: Deps, viewer: Viewer, staffId: string, date: string | undefined): LeaveRequest {
  const rules = loadRules(deps.repo);
  const window = requireOpen(deps, rules);
  if (!date || !isIsoDate(date) || date < window.startDate || date > window.endDate) {
    throw new AppError('INVALID_DATE', '日期不在下一期');
  }
  const role = roleOf(deps, staffId)!;
  const periodLeaves = deps.repo
    .listLeaves(window.startDate, window.endDate)
    .filter((l) => l.periodId === window.periodId && ACTIVE.includes(l.status));
  if (periodLeaves.some((l) => l.staffId === staffId && l.date === date)) {
    throw new AppError('ALREADY', '這天已經登記過了');
  }
  const roleIds = new Set(deps.repo.listStaff().filter((s) => s.role === role).map((s) => s.id));
  const taken = periodLeaves.filter((l) => l.date === date && roleIds.has(l.staffId)).length;
  if (taken >= dailyCap(rules, role, date)) throw new AppError('FULL', '這天已額滿，請找主管');

  const used = periodLeaves.filter((l) => l.staffId === staffId && l.type === 'designated').length;
  const now = deps.clock.now();
  const leave: LeaveRequest = {
    id: `${window.periodId}-${staffId}-${date}-${now}`,
    periodId: window.periodId,
    staffId,
    date,
    type: 'designated',
    status: used >= rules.num('每期指定休假上限') ? 'pending' : 'active',
    submittedAt: new Date(now).toISOString().slice(0, 19) + 'Z',
    cancelledAt: null,
  };
  deps.repo.addLeave(leave);
  deps.repo.appendAudit({
    at: leave.submittedAt,
    actor: viewer.email,
    action: '登記休假',
    target: `${staffId} ${date}`,
    detail: `指定休假（${leave.status === 'pending' ? '待核准' : '有效'}）`,
  });
  return leave;
}

/** Cancels the colleague's own leave before the deadline; the slot frees at once. */
export function cancelLeave(deps: Deps, viewer: Viewer, leaveId: string | undefined): LeaveRequest {
  const staffId = requireStaff(viewer);
  return deps.repo.runExclusive(() => cancelOne(deps, viewer, staffId, leaveId));
}

/** Cancels several of the colleague's own days in one go; each stands on its own. */
export function cancelLeaves(deps: Deps, viewer: Viewer, leaveIds: string[]): BatchResult[] {
  const staffId = requireStaff(viewer);
  const unique = [...new Set(leaveIds)];
  if (!unique.length) throw new AppError('INVALID_INPUT', '請先選擇要取消的日期');
  return deps.repo.runExclusive(() =>
    unique
      .map((id): BatchResult => {
        try {
          const leave = cancelOne(deps, viewer, staffId, id);
          return { date: leave.date, ok: true, status: leave.status };
        } catch (err) {
          if (err instanceof AppError) return { date: id, ok: false, code: err.code, message: err.message };
          throw err;
        }
      })
      .sort((a, b) => a.date.localeCompare(b.date)),
  );
}

/** One cancellation; the caller holds the write lock. */
function cancelOne(deps: Deps, viewer: Viewer, staffId: string, leaveId: string | undefined): LeaveRequest {
  const rules = loadRules(deps.repo);
  const window = requireOpen(deps, rules);
  const leave = deps.repo
    .listLeaves(window.startDate, window.endDate)
    .find((l) => l.id === leaveId && l.staffId === staffId && l.periodId === window.periodId);
  if (!leave || !ACTIVE.includes(leave.status)) throw new AppError('NOT_FOUND', '找不到這筆休假');
  if (leave.status === 'approved') throw new AppError('FORBIDDEN', '已核准的休假要取消，請找主管');

  const now = new Date(deps.clock.now()).toISOString().slice(0, 19) + 'Z';
  const cancelled: LeaveRequest = { ...leave, status: 'cancelled', cancelledAt: now };
  deps.repo.updateLeave(cancelled);
  deps.repo.appendAudit({ at: now, actor: viewer.email, action: '取消休假', target: `${staffId} ${leave.date}`, detail: leave.id });
  return cancelled;
}
