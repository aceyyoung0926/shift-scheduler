import { paidHolidayNames } from './paidHolidays';
import { addDays, datesFrom, isIsoDate, weekdayIndex } from '../domain/dates';
import { noShiftOffNote, offLabel, shiftOffOptions } from '../domain/shiftOff';
import {
  BLOCKING_LEAVE_STATUSES,
  isRostered,
  type IsoDate,
  type LeaveRequest,
  type LeaveStatus,
  type LeaveType,
  type Role,
  type ShiftCode,
  type ShiftUnavailability,
  type SpecialDayKind,
  type Staff,
} from '../domain/types';
import type { Viewer } from './auth';
import { annualRows, seasonFor } from './annualLeave';
import { AppError } from './errors';
import type { CoordinationView } from './coordination';
import type { AuditEntry, Deps } from './ports';
import { loadRules, shiftOffCaps, type Rules } from './rules';
import { shownKind } from './shownLeave';
import { SHIFT_OFF_REMOVED, ShiftOffMarks, selfChosenDays } from './shiftOffMarks';
import { tellPeople, type PersonalChange } from './personalNotices';
import { requireVisibleDate, visibleTo } from './visibility';

const DAY_MS = 86_400_000;

/** Epoch ms of `date` at "HH:MM" Taipei time (UTC+8, no DST). */
export function taipeiInstant(date: IsoDate, hhmm: string): number {
  return Date.parse(`${date}T${hhmm.padStart(5, '0')}:00+08:00`);
}

export interface RegistrationWindow {
  /** Period being registered for (its start date is its id). */
  periodId: string;
  startDate: IsoDate;
  endDate: IsoDate;
  opensAt: number;
  closesAt: number;
  /** When the period's roster is due to be published (by itself when Rules 到時自動公佈 = 是; see autoPublish.ts). */
  publishesAt: number;
  state: 'before' | 'open' | 'closed';
}

/** Registration windows of the fixed period cycle around today, oldest first. */
export function windowsAround(deps: Deps, rules: Rules): RegistrationWindow[] {
  const starts = deps.repo.listPeriods().map((p) => p.startDate).sort();
  if (!starts.length) throw new AppError('NOT_FOUND', '尚未設定任何期別');
  const anchor = starts[0];
  const len = rules.num('期別天數');
  const time = rules.text('登記開放時間');
  const now = deps.clock.now();
  const k = Math.floor((Date.parse(deps.clock.today()) - Date.parse(anchor)) / DAY_MS / len);
  const out: RegistrationWindow[] = [];
  for (let i = -1; i < 3; i++) {
    const current = addDays(anchor, (k + i) * len);
    const target = addDays(current, len);
    const opensAt = taipeiInstant(addDays(current, rules.num('登記開放（期別第幾天）')), time);
    const closesAt = taipeiInstant(addDays(current, rules.num('登記截止（期別第幾天）')), time);
    const publishesAt = taipeiInstant(addDays(current, rules.num('預定公佈（期別第幾天）')), time);
    const state = now < opensAt ? 'before' : now < closesAt ? 'open' : 'closed';
    out.push({ periodId: target, startDate: target, endDate: addDays(target, len - 1), opensAt, closesAt, publishesAt, state });
  }
  return out;
}

/**
 * The window that matters to colleagues now: the next period's if it has not
 * closed yet, otherwise the following one (not open yet).
 */
export function currentWindow(deps: Deps, rules: Rules = loadRules(deps.repo)): RegistrationWindow {
  const w = windowsAround(deps, rules).find((x) => x.state !== 'closed');
  if (!w) throw new AppError('INTERNAL', 'Registration window not found');
  return w;
}

/**
 * The window the manager works on: the most recently opened one (open, or
 * closed and awaiting scheduling) until the next one opens; or a given period.
 */
export function managedWindow(deps: Deps, periodId?: string, rules: Rules = loadRules(deps.repo)): RegistrationWindow {
  const all = windowsAround(deps, rules);
  if (periodId) {
    const w = all.find((x) => x.periodId === periodId);
    if (!w) throw new AppError('NOT_FOUND', '找不到這一期');
    return w;
  }
  const opened = all.filter((x) => x.state !== 'before');
  return opened[opened.length - 1] ?? all.find((x) => x.state === 'before')!;
}

const ACTIVE: readonly LeaveStatus[] = BLOCKING_LEAVE_STATUSES; // active, pending, approved

/** Max people of `role` on leave on `date`. */
export function dailyCap(rules: Rules, role: Role, date: IsoDate): number {
  if (role === 'pharmacist') return rules.num('每日休假上限：藥師');
  return weekdayIndex(date) >= 5 ? rules.num('每日休假上限：助理週末') : rules.num('每日休假上限：助理平日');
}

/** Leave of the day that uses up the role's daily places (an account that is 參與排班 = 否 never does). */
export function placesTaken<L extends Pick<LeaveRequest, 'staffId' | 'date' | 'status'>>(leaves: L[], staff: Map<string, Staff>, role: Role, date: IsoDate): L[] {
  return leaves.filter((l) => {
    const s = l.date === date && ACTIVE.includes(l.status) ? staff.get(l.staffId) : undefined;
    return !!s && s.role === role && isRostered(s);
  });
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
  /** Holiday / early-only / overtime day, if it is one. */
  special: { kind: SpecialDayKind; note: string } | null;
  /** 計薪假日: its name (說明, may be blank). Pay and the holiday note only; the day is otherwise ordinary. */
  paidHoliday?: string;
  /** Overtime days only: sign-up places per shift. */
  overtime: OvertimeDay | null;
  /** 休早班 / 休晚班 that day (absent from an older server). */
  shiftOff?: DayShiftOff;
}

export interface DayShiftOff {
  /** The shifts the viewer is not put on; `own` = chosen by the viewer, so they may take it back. Null on a leave day. */
  mine: { off: ShiftCode[]; own: boolean } | null;
  /** People of the viewer's role not put on each shift, and the cap per shift. */
  taken: Record<ShiftCode, number>;
  cap: number;
  /** Who is not put on each shift, both roles, in Staff tab order (absent from an older server). */
  who?: Record<ShiftCode, ShiftOffPerson[]>;
}

export interface ShiftOffPerson {
  name: string;
  role: Role;
  isMe: boolean;
}

/** The viewer's 單班休 account of the period (休早班 + 休晚班 together). */
export interface ShiftOffAccount {
  /** The viewer's 可上班別; `options` = what they may choose (empty for a one-shift person, with `note` saying why). */
  allowedShifts: ShiftCode[];
  options: ShiftCode[];
  note: string;
  used: number;
  cap: number;
}

export interface OvertimeSlot {
  /** Places on the shift (any role), and how many are taken. */
  quota: number;
  taken: number;
  /** The viewer's own sign-up id for this shift. */
  mine: string | null;
}

export type OvertimeDay = Record<ShiftCode, OvertimeSlot>;

export interface RegistrationView {
  window: RegistrationWindow;
  /** Designated-leave days the viewer has in the period, and the period cap. */
  designatedUsed: number;
  designatedCap: number;
  /** The viewer's own 年假 account for the period (read only; null for someone not on the roster). */
  annual: { remaining: number; scheduled: number; reserve: boolean } | null;
  /** Null for someone not on the roster; absent from an older server. */
  shiftOff?: ShiftOffAccount | null;
  /** 協調需求 of the viewer, sent and received (absent from an older server). */
  coordination?: CoordinationView;
  days: DayStatus[];
}

function ownAnnual(deps: Deps, viewer: Viewer, window: RegistrationWindow): RegistrationView['annual'] {
  const me = deps.repo.listStaff().find((s) => s.id === viewer.staffId);
  const period = { id: window.periodId, startDate: window.startDate, endDate: window.endDate };
  const a = me && isRostered(me) && seasonFor(deps, period) ? annualRows(deps, period, [me])[0] : undefined;
  return a ? { remaining: a.remaining, scheduled: a.scheduled, reserve: a.reserve } : null;
}

/** Calendar for the viewer's role: per-day usage against the cap, and own leave. */
export function getRegistration(deps: Deps, viewer: Viewer): RegistrationView {
  const rules = loadRules(deps.repo);
  const window = currentWindow(deps, rules);
  const staff = deps.repo.listStaff();
  const role: Role = staff.find((s) => s.id === viewer.staffId)?.role ?? 'assistant';
  const roleIds = new Set(staff.filter((s) => s.role === role && isRostered(s)).map((s) => s.id));
  const leaves = deps.repo
    .listLeaves(window.startDate, window.endDate)
    .filter((l) => l.periodId === window.periodId && ACTIVE.includes(l.status));
  const specials = new Map(deps.repo.listSpecialDays(window.startDate, window.endDate).map((d) => [d.date, d]));
  const paid = paidHolidayNames(deps.repo, window.startDate, window.endDate, specials);
  const signups = deps.repo
    .listOvertime(window.startDate, window.endDate)
    .filter((o) => o.periodId === window.periodId && o.status === 'active');

  const me = staff.find((s) => s.id === viewer.staffId && isRostered(s));
  const marks = new ShiftOffMarks(
    deps.repo.listUnavailability(window.startDate, window.endDate).filter((u) => u.periodId === window.periodId),
    leaves,
    staff,
  );
  const offCaps = shiftOffCaps(rules);
  const rostered = staff.filter(isRostered);
  const whoIsOff = (date: IsoDate, shift: ShiftCode): ShiftOffPerson[] =>
    rostered.filter((s) => marks.of(s.id, date).includes(shift)).map((s) => ({ name: s.name, role: s.role, isMe: s.id === viewer.staffId }));

  const len = Math.round((Date.parse(window.endDate) - Date.parse(window.startDate)) / DAY_MS) + 1;
  // Read the AuditLog only when there is a mark to tell apart.
  const own = me
    ? selfChosenDays(deps, me.id, datesFrom(window.startDate, len).filter((d) => marks.of(me.id, d).length), marks)
    : new Set<IsoDate>();
  const days = datesFrom(window.startDate, len)
    .filter((date) => visibleTo(deps, viewer, date, 'leave'))
    .map((date): DayStatus => {
    const that = leaves.filter((l) => l.date === date);
    const taken = that.filter((l) => roleIds.has(l.staffId)).length;
    const cap = dailyCap(rules, role, date);
    const mine = that.find((l) => l.staffId === viewer.staffId);
    const off = me ? marks.of(me.id, date) : [];
    const special = specials.get(date);
    const slot = (shift: ShiftCode): OvertimeSlot => {
      const on = signups.filter((o) => o.date === date && o.shift === shift);
      return {
        quota: special!.overtimeQuota,
        taken: on.length,
        mine: on.find((o) => o.staffId === viewer.staffId)?.id ?? null,
      };
    };
    return {
      date,
      weekday: weekdayIndex(date),
      taken,
      cap,
      full: taken >= cap,
      mine: mine ? { id: mine.id, type: mine.type, status: mine.status } : null,
      special: special ? { kind: special.kind, note: special.note } : null,
      ...(paid.has(date) ? { paidHoliday: paid.get(date) } : {}),
      overtime: special?.kind === 'overtime' ? { early: slot('early'), late: slot('late') } : null,
      shiftOff: {
        mine: off.length ? { off, own: own.has(date) } : null,
        taken: { early: marks.taken(role, date, 'early'), late: marks.taken(role, date, 'late') },
        cap: offCaps.perDay[role],
        who: { early: whoIsOff(date, 'early'), late: whoIsOff(date, 'late') },
      },
    };
  });

  return {
    window,
    designatedUsed: leaves.filter((l) => l.staffId === viewer.staffId && countsTowardCap(l.type)).length,
    designatedCap: rules.num('每期指定休假上限'),
    annual: ownAnnual(deps, viewer, window),
    shiftOff: me
      ? {
          allowedShifts: me.allowedShifts,
          options: shiftOffOptions(me.allowedShifts),
          note: noShiftOffNote(me.allowedShifts),
          used: marks.used(me.id),
          cap: offCaps.perPeriod,
        }
      : null,
    days,
  };
}

export interface DayEntry {
  name: string;
  role: Role;
  /** Server receipt time, ISO 8601. */
  submittedAt: string;
  status: LeaveStatus;
  /** Kind of leave; null = the viewer may not see it (shownLeave.ts). */
  type: LeaveType | null;
  isMe: boolean;
}

/**
 * Who has registered leave on a day of the period being registered, first come first. 年假 placed by 補排年假 comes
 * from a draft (see upcoming.ts): colleagues do not get somebody else's before the roster is out.
 */
export function getDayRegistrations(deps: Deps, viewer: Viewer, date: string | undefined): DayEntry[] {
  const window = currentWindow(deps);
  if (!date || !isIsoDate(date) || date < window.startDate || date > window.endDate) {
    throw new AppError('INVALID_DATE', '日期不在這一期');
  }
  requireVisibleDate(deps, viewer, date, 'leave');
  const staff = new Map(deps.repo.listStaff().map((s) => [s.id, s]));
  const published = deps.repo.listPeriods().some((p) => p.id === window.periodId && p.status === 'published');
  return deps.repo
    .listLeaves(date, date)
    .filter((l) => l.periodId === window.periodId && ACTIVE.includes(l.status))
    .filter((l) => !l.auto || published || viewer.isAdmin || l.staffId === viewer.staffId)
    .sort((a, b) => a.submittedAt.localeCompare(b.submittedAt))
    .map((l) => {
      const s = staff.get(l.staffId);
      const isMe = l.staffId === viewer.staffId;
      return {
        name: s?.name ?? l.staffId,
        role: s?.role ?? 'assistant',
        submittedAt: l.submittedAt,
        status: l.status,
        type: shownKind(l.type, isMe || viewer.isAdmin),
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

const LEAVE_TYPES: readonly LeaveType[] = ['designated', 'special', 'annual'];
/** 每期 6 天上限 counts 指定休假 and 特休 together (年假 is not counted, plan §4.2). */
export const countsTowardCap = (type: LeaveType): boolean => type === 'designated' || type === 'special';
const TYPE_NAME: Record<LeaveType, string> = { designated: '指定休假', special: '特休', annual: '年假' };
const STATUS_NAME: Record<LeaveStatus, string> = {
  active: '有效',
  pending: '待核准',
  approved: '已核准',
  rejected: '已退回',
  cancelled: '已取消',
};

export function parseLeaveType(raw: string | undefined): LeaveType {
  const t = (raw || 'designated') as LeaveType;
  if (!LEAVE_TYPES.includes(t)) throw new AppError('INVALID_INPUT', `不明的假別：${raw}`);
  return t;
}

const isoSeconds = (ms: number) => new Date(ms).toISOString().slice(0, 19) + 'Z';
const md = (date: string) => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;

/**
 * One locked unit of work on a period's leave: reads the Sheet once, applies
 * any number of changes in memory (each judged against the ones before it),
 * then writes everything in one go. Reading and writing per day made a 6-day
 * batch take ~20 s on Apps Script.
 */
export class LeaveTx {
  private readonly rules: Rules;
  private readonly staff: Map<string, Staff>;
  /** Effective leave (active / pending / approved) in the period, kept current. */
  private readonly active: LeaveRequest[];
  private readonly now: number;
  private readonly added: LeaveRequest[] = [];
  private readonly updated: LeaveRequest[] = [];
  /** 休早班 / 休晚班 rows replaced by whole-day leave. */
  private readonly unblocked: ShiftUnavailability[] = [];
  private readonly audits: AuditEntry[] = [];
  private readonly overtimeDays: Set<IsoDate>;
  /** What the 店長 / the 主管 did for others, to tell them. */
  private readonly changes: PersonalChange[] = [];
  /** Days (staffId/date) whose 年假 came from a draft nobody has seen: nothing about them is told. */
  private readonly draftDays = new Set<string>();

  constructor(
    private readonly deps: Deps,
    private readonly actor: Viewer,
    readonly window: RegistrationWindow,
  ) {
    this.rules = loadRules(deps.repo);
    this.staff = new Map(deps.repo.listStaff().map((s) => [s.id, s]));
    this.active = deps.repo
      .listLeaves(window.startDate, window.endDate)
      .filter((l) => l.periodId === window.periodId && ACTIVE.includes(l.status));
    this.now = deps.clock.now();
    this.overtimeDays = new Set(
      deps.repo.listSpecialDays(window.startDate, window.endDate).filter((d) => d.kind === 'overtime').map((d) => d.date),
    );
  }

  private isPublished(): boolean {
    return this.deps.repo.listPeriods().some((p) => p.id === this.window.periodId && p.status === 'published');
  }

  private person(staffId: string): Staff {
    const s = this.staff.get(staffId);
    if (!s) throw new AppError('NOT_FOUND', '名單上沒有這個人');
    return s;
  }

  private audit(action: string, l: LeaveRequest, detail: string): void {
    this.audits.push({
      at: isoSeconds(this.now),
      actor: this.actor.email,
      action,
      target: `${l.staffId} ${l.date}`,
      detail,
    });
  }

  /** The 店長 / the 主管 changed someone's day: `from` / `to` = the leave or 休早班 / 休晚班 there, '' = none. */
  changed(staffId: string, date: IsoDate, from: string, to: string): void {
    if (this.draftDays.has(`${staffId}/${date}`)) return;
    this.changes.push({ staffId, kind: 'leave', date, from, to });
  }

  private replace(leave: LeaveRequest, next: LeaveRequest): void {
    const i = this.active.findIndex((l) => l.id === leave.id);
    if (ACTIVE.includes(next.status)) this.active[i] = next;
    else this.active.splice(i, 1);
    const fresh = this.added.findIndex((l) => l.id === leave.id);
    if (fresh >= 0) this.added[fresh] = next;
    else {
      const j = this.updated.findIndex((l) => l.id === leave.id);
      if (j >= 0) this.updated[j] = next;
      else this.updated.push(next);
    }
  }

  /**
   * Registers a day of leave. A colleague needs the window open and a free
   * slot; 特休/年假 and designated days past the period cap are pending. The
   * manager (`byManager`) may register at any time, past full days, approved.
   */
  register(staffId: string, date: string | undefined, type: LeaveType, byManager = false): LeaveRequest {
    return this.add(staffId, date, type, byManager, false);
  }

  /** No leave place left for the person's role that day (never so for a 參與排班 = 否 account). */
  isFull(staffId: string, date: IsoDate): boolean {
    const { role, ...person } = this.person(staffId);
    return isRostered(person) && placesTaken(this.active, this.staff, role, date).length >= dailyCap(this.rules, role, date);
  }

  /**
   * 協調 agreed: the holder of `leaveId` gives the day to `staffId`, one for one, so the number of people off
   * does not change (also on a day the 店長 filled past its cap). Refused when a place is free by now: then
   * nobody has to give anything up.
   */
  exchange(leaveId: string, staffId: string, type: LeaveType): LeaveRequest {
    const given = this.active.find((l) => l.id === leaveId);
    if (!given) throw new AppError('NOT_FOUND', '這天的休假已經不在了，不用再回覆');
    if (this.window.state !== 'open') throw new AppError('CLOSED', '現在不是登記期間');
    if (!this.isFull(staffId, given.date)) {
      throw new AppError('INVALID_INPUT', `${md(given.date)} 現在有空名額，對方可以直接登記，你的休假不用取消`);
    }
    this.replace(given, { ...given, status: 'cancelled', cancelledAt: isoSeconds(this.now) });
    this.audit('協調：讓出休假', given, `${TYPE_NAME[given.type]}（讓給 ${staffId}）${given.id}`);
    return this.add(staffId, given.date, type, false, true);
  }

  private add(staffId: string, date: string | undefined, type: LeaveType, byManager: boolean, exchanged: boolean): LeaveRequest {
    const w = this.window;
    if (!byManager && w.state !== 'open') throw new AppError('CLOSED', '現在不是登記期間');
    if (!date || !isIsoDate(date) || date < w.startDate || date > w.endDate) {
      throw new AppError('INVALID_DATE', `${date ?? ''} 不在這一期`);
    }
    // Nobody is scheduled on an overtime day unless they sign up, so there is nothing to take leave from.
    if (!byManager && this.overtimeDays.has(date)) throw new AppError('INVALID_DATE', `${md(date)} 是加班日，不用請假`);
    const person = this.person(staffId);
    if (this.active.some((l) => l.staffId === staffId && l.date === date)) {
      throw new AppError('ALREADY', `${md(date)} ${person.name} 已經登記過了`);
    }
    // A 參與排班 = 否 account neither uses up nor is stopped by the daily cap.
    if (!byManager && !exchanged && this.isFull(staffId, date)) {
      throw new AppError('FULL', `${md(date)} 已額滿，要休請點這天「發協調需求」`);
    }
    const used = this.active.filter((l) => l.staffId === staffId && countsTowardCap(l.type)).length;
    const status: LeaveStatus = byManager
      ? 'approved'
      : type !== 'designated' || used >= this.rules.num('每期指定休假上限')
        ? 'pending'
        : 'active';
    const leave: LeaveRequest = {
      id: `${w.periodId}-${staffId}-${date}-${this.now}`,
      periodId: w.periodId,
      staffId,
      date,
      type,
      status,
      submittedAt: isoSeconds(this.now),
      cancelledAt: null,
    };
    this.active.push(leave);
    this.added.push(leave);
    this.audit(byManager ? '店長代登記' : exchanged ? '協調：登記休假' : '登記休假', leave, `${TYPE_NAME[type]}（${STATUS_NAME[status]}）`);
    const replaced = this.dropShiftOff(leave);
    if (byManager) this.changed(staffId, date, replaced, TYPE_NAME[type]);
    return leave;
  }

  /**
   * Whole-day leave replaces a 休早班 / 休晚班 of that day (one day holds one mark). Never a refusal: an
   * older cached page does not know the mark exists and must still be able to register the day.
   */
  private dropShiftOff(leave: LeaveRequest): string {
    const rows = this.deps.repo
      .listUnavailability(leave.date, leave.date)
      .filter((u) => u.periodId === leave.periodId && u.staffId === leave.staffId);
    if (!rows.length) return '';
    this.unblocked.push(...rows);
    const label = offLabel([...new Set(rows.map((u) => u.shift))]);
    this.audit(SHIFT_OFF_REMOVED, leave, `${label}（改登記全天休）`);
    return label;
  }

  /**
   * Cancels a day of leave. A colleague may cancel only their own, not yet
   * approved, while the window is open; the manager may cancel any at any time.
   */
  cancel(leaveId: string | undefined, byManager = false): LeaveRequest {
    const leave = this.active.find((l) => l.id === leaveId && (byManager || l.staffId === this.actor.staffId));
    if (!leave) throw new AppError('NOT_FOUND', '找不到這筆休假');
    if (!byManager) {
      if (this.window.state !== 'open') throw new AppError('CLOSED', '現在不是登記期間');
      if (leave.status === 'approved') throw new AppError('FORBIDDEN', `${md(leave.date)} 已核准，要取消請找店長`);
    }
    const next: LeaveRequest = { ...leave, status: 'cancelled', cancelledAt: isoSeconds(this.now) };
    this.replace(leave, next);
    this.audit(byManager ? '店長代取消' : '取消休假', leave, leave.id);
    if (byManager) {
      // 年假 placed by 補排年假 belongs to the draft: taking it away, or putting another mark in its place, stays quiet.
      if (leave.auto && !this.isPublished()) this.draftDays.add(`${leave.staffId}/${leave.date}`);
      this.changed(leave.staffId, leave.date, TYPE_NAME[leave.type], '');
    }
    return next;
  }

  /** Manager decision on a pending request. */
  decide(leaveId: string | undefined, approve: boolean): LeaveRequest {
    const leave = this.active.find((l) => l.id === leaveId);
    if (!leave) throw new AppError('NOT_FOUND', '找不到這筆休假');
    if (leave.status !== 'pending') throw new AppError('INVALID_INPUT', `${md(leave.date)} 不是待核准`);
    const next: LeaveRequest = { ...leave, status: approve ? 'approved' : 'rejected' };
    this.replace(leave, next);
    this.audit(approve ? '核准休假' : '退回休假', leave, `${TYPE_NAME[leave.type]} ${leave.id}`);
    if (!approve) this.changes.push({ staffId: leave.staffId, kind: 'leaveRejected', date: leave.date, from: TYPE_NAME[leave.type], to: '' });
    return next;
  }

  /** Date of a leave id in this period (for reporting a failure), or the id itself. */
  dateOf(leaveId: string): string {
    return this.active.find((l) => l.id === leaveId)?.date ?? leaveId;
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

  /** `tell: false` = the caller tells the person itself (協調需求 has its own result message). */
  commit(opts: { tell?: boolean } = {}): void {
    if (this.added.length) this.deps.repo.addLeaves(this.added);
    if (this.updated.length) this.deps.repo.updateLeaves(this.updated);
    if (this.unblocked.length) this.deps.repo.removeUnavailability(this.unblocked);
    if (this.audits.length) this.deps.repo.appendAudits(this.audits);
    if (opts.tell !== false) tellPeople(this.deps, this.actor, this.changes);
  }
}

/** Runs `work` in one locked transaction on the given window's period. */
export function inLeaveTx<T>(deps: Deps, actor: Viewer, window: (deps: Deps) => RegistrationWindow, work: (tx: LeaveTx) => T): T {
  return deps.repo.runExclusive(() => {
    const tx = new LeaveTx(deps, actor, window(deps));
    const result = work(tx);
    tx.commit();
    return result;
  });
}

/**
 * A colleague's transaction. Registering targets the window colleagues see;
 * cancelling targets the most recently opened one, so after the deadline a
 * cancel is refused as closed rather than "not found".
 */
const colleagueTx = <T>(
  deps: Deps,
  viewer: Viewer,
  work: (tx: LeaveTx, staffId: string) => T,
  window: (d: Deps) => RegistrationWindow = (d) => currentWindow(d),
): T => {
  const staffId = requireStaff(viewer);
  return inLeaveTx(deps, viewer, window, (tx) => work(tx, staffId));
};

/**
 * Registers a day of leave for the signed-in colleague. Serialized under the
 * write lock so the daily cap is first come, first served.
 */
export function registerLeave(deps: Deps, viewer: Viewer, date: string | undefined, type: LeaveType = 'designated'): LeaveRequest {
  return colleagueTx(deps, viewer, (tx, me) => tx.register(me, date, type));
}

/**
 * Registers several days in one go (one lock, earliest date first). Each day
 * stands on its own: a day someone else just filled fails alone and the rest
 * still go through.
 */
export function registerLeaves(deps: Deps, viewer: Viewer, dates: string[], type: LeaveType = 'designated'): BatchResult[] {
  const unique = [...new Set(dates)].sort();
  if (!unique.length) throw new AppError('INVALID_INPUT', '請先選擇日期');
  if (unique.length > 42) throw new AppError('INVALID_INPUT', '一次最多登記 42 天');
  return colleagueTx(deps, viewer, (tx, me) => tx.each(unique, (d) => tx.register(me, d, type), (d) => d));
}

/** Cancels the colleague's own leave before the deadline; the slot frees at once. */
export function cancelLeave(deps: Deps, viewer: Viewer, leaveId: string | undefined): LeaveRequest {
  return colleagueTx(deps, viewer, (tx) => tx.cancel(leaveId), (d) => managedWindow(d));
}

/** Cancels several of the colleague's own days in one go; each stands on its own. */
export function cancelLeaves(deps: Deps, viewer: Viewer, leaveIds: string[]): BatchResult[] {
  const unique = [...new Set(leaveIds)];
  if (!unique.length) throw new AppError('INVALID_INPUT', '請先選擇要取消的日期');
  return colleagueTx(
    deps,
    viewer,
    (tx) => tx.each(unique, (id) => tx.cancel(id), (id) => tx.dateOf(id)).sort((a, b) => a.date.localeCompare(b.date)),
    (d) => managedWindow(d),
  );
}
