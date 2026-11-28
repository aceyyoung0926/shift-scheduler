import { addDays, datesFrom, isIsoDate, weekdayIndex } from '../domain/dates';
import { BLOCKING_LEAVE_STATUSES, type IsoDate, type LeaveRequest, type LeaveStatus, type LeaveType, type Role } from '../domain/types';
import type { Viewer } from './auth';
import { AppError } from './errors';
import type { AuditEntry, Deps } from './ports';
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

function requireStaff(viewer: Viewer): string {
  if (!viewer.staffId) throw new AppError('FORBIDDEN', '只有同事可以登記或取消自己的休假');
  return viewer.staffId;
}

export interface BatchResult {
  date: string;
  ok: boolean;
  status?: LeaveStatus;
  code?: string;
  message?: string;
}

const isoSeconds = (ms: number) => new Date(ms).toISOString().slice(0, 19) + 'Z';

/**
 * One locked unit of work on the colleague's leave: reads the Sheet once,
 * applies any number of registrations/cancellations in memory (each judged
 * against the ones before it), then writes everything in one go. Reading and
 * writing per day made a 6-day batch take ~20 s on Apps Script.
 */
class LeaveTx {
  private readonly rules: Rules;
  private readonly window: RegistrationWindow;
  private readonly roleIds: Set<string>;
  private readonly role: Role;
  /** Effective leave in the period, kept current as the batch proceeds. */
  private readonly active: LeaveRequest[];
  private readonly now: number;
  private readonly added: LeaveRequest[] = [];
  private readonly updated: LeaveRequest[] = [];
  private readonly audits: AuditEntry[] = [];

  constructor(
    private readonly deps: Deps,
    private readonly viewer: Viewer,
    private readonly staffId: string,
  ) {
    this.rules = loadRules(deps.repo);
    this.window = currentWindow(deps, this.rules);
    const staff = deps.repo.listStaff();
    this.role = staff.find((s) => s.id === staffId)?.role ?? 'assistant';
    this.roleIds = new Set(staff.filter((s) => s.role === this.role).map((s) => s.id));
    this.active = deps.repo
      .listLeaves(this.window.startDate, this.window.endDate)
      .filter((l) => l.periodId === this.window.periodId && ACTIVE.includes(l.status));
    this.now = deps.clock.now();
  }

  register(date: string | undefined): LeaveRequest {
    const w = this.window;
    if (w.state !== 'open') throw new AppError('CLOSED', '現在不是登記期間');
    if (!date || !isIsoDate(date) || date < w.startDate || date > w.endDate) {
      throw new AppError('INVALID_DATE', `${date ?? ''} 不在下一期`);
    }
    const label = `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;
    if (this.active.some((l) => l.staffId === this.staffId && l.date === date)) {
      throw new AppError('ALREADY', `${label} 已經登記過了`);
    }
    const taken = this.active.filter((l) => l.date === date && this.roleIds.has(l.staffId)).length;
    if (taken >= dailyCap(this.rules, this.role, date)) throw new AppError('FULL', `${label} 已額滿，請找主管`);

    const used = this.active.filter((l) => l.staffId === this.staffId && l.type === 'designated').length;
    const leave: LeaveRequest = {
      id: `${w.periodId}-${this.staffId}-${date}-${this.now}`,
      periodId: w.periodId,
      staffId: this.staffId,
      date,
      type: 'designated',
      status: used >= this.rules.num('每期指定休假上限') ? 'pending' : 'active',
      submittedAt: isoSeconds(this.now),
      cancelledAt: null,
    };
    this.active.push(leave);
    this.added.push(leave);
    this.audits.push({
      at: leave.submittedAt,
      actor: this.viewer.email,
      action: '登記休假',
      target: `${this.staffId} ${date}`,
      detail: `指定休假（${leave.status === 'pending' ? '待核准' : '有效'}）`,
    });
    return leave;
  }

  cancel(leaveId: string | undefined): LeaveRequest {
    if (this.window.state !== 'open') throw new AppError('CLOSED', '現在不是登記期間');
    const i = this.active.findIndex((l) => l.id === leaveId && l.staffId === this.staffId);
    if (i < 0) throw new AppError('NOT_FOUND', '找不到這筆休假');
    const leave = this.active[i];
    if (leave.status === 'approved') {
      throw new AppError('FORBIDDEN', `${Number(leave.date.slice(5, 7))}/${Number(leave.date.slice(8, 10))} 已核准，要取消請找主管`);
    }
    const cancelled: LeaveRequest = { ...leave, status: 'cancelled', cancelledAt: isoSeconds(this.now) };
    this.active.splice(i, 1);
    const pendingAdd = this.added.findIndex((l) => l.id === leave.id);
    if (pendingAdd >= 0) this.added[pendingAdd] = cancelled;
    else this.updated.push(cancelled);
    this.audits.push({
      at: cancelled.cancelledAt!,
      actor: this.viewer.email,
      action: '取消休假',
      target: `${this.staffId} ${leave.date}`,
      detail: leave.id,
    });
    return cancelled;
  }

  /** Runs `op` for each item; an expected failure affects only that item. */
  each<T>(items: T[], op: (item: T) => LeaveRequest, label: (item: T) => string): BatchResult[] {
    return items.map((item) => {
      try {
        const l = op(item);
        return { date: l.date, ok: true, status: l.status };
      } catch (err) {
        if (err instanceof AppError) return { date: label(item), ok: false, code: err.code, message: err.message };
        throw err;
      }
    });
  }

  commit(): void {
    if (this.added.length) this.deps.repo.addLeaves(this.added);
    if (this.updated.length) this.deps.repo.updateLeaves(this.updated);
    if (this.audits.length) this.deps.repo.appendAudits(this.audits);
  }
}

function inTx<T>(deps: Deps, viewer: Viewer, work: (tx: LeaveTx) => T): T {
  const staffId = requireStaff(viewer);
  return deps.repo.runExclusive(() => {
    const tx = new LeaveTx(deps, viewer, staffId);
    const result = work(tx);
    tx.commit();
    return result;
  });
}

/**
 * Registers a day of 指定休假 for the signed-in colleague. Serialized under
 * the write lock so the daily cap is first come, first served.
 */
export function registerLeave(deps: Deps, viewer: Viewer, date: string | undefined): LeaveRequest {
  return inTx(deps, viewer, (tx) => tx.register(date));
}

/**
 * Registers several days in one go (one lock, earliest date first). Each day
 * stands on its own: a day someone else just filled fails alone and the rest
 * still go through.
 */
export function registerLeaves(deps: Deps, viewer: Viewer, dates: string[]): BatchResult[] {
  const unique = [...new Set(dates)].sort();
  if (!unique.length) throw new AppError('INVALID_INPUT', '請先選擇日期');
  if (unique.length > 42) throw new AppError('INVALID_INPUT', '一次最多登記 42 天');
  return inTx(deps, viewer, (tx) => tx.each(unique, (d) => tx.register(d), (d) => d));
}

/** Cancels the colleague's own leave before the deadline; the slot frees at once. */
export function cancelLeave(deps: Deps, viewer: Viewer, leaveId: string | undefined): LeaveRequest {
  return inTx(deps, viewer, (tx) => tx.cancel(leaveId));
}

/** Cancels several of the colleague's own days in one go; each stands on its own. */
export function cancelLeaves(deps: Deps, viewer: Viewer, leaveIds: string[]): BatchResult[] {
  const unique = [...new Set(leaveIds)];
  if (!unique.length) throw new AppError('INVALID_INPUT', '請先選擇要取消的日期');
  return inTx(deps, viewer, (tx) =>
    tx.each(unique, (id) => tx.cancel(id), (id) => id).sort((a, b) => a.date.localeCompare(b.date)),
  );
}
