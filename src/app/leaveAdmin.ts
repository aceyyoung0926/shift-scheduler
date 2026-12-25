import { datesFrom, weekdayIndex } from '../domain/dates';
import { BLOCKING_LEAVE_STATUSES, isRostered, type IsoDate, type LeaveStatus, type LeaveType, type Role } from '../domain/types';
import type { Viewer } from './auth';
import type { EscalatedCoordination } from './coordination';
import { AppError } from './errors';
import { dailyCap, inLeaveTx, managedWindow, type BatchResult, type RegistrationWindow } from './leave';
import type { Deps } from './ports';
import { loadRules } from './rules';

export interface OverviewEntry {
  leaveId: string;
  staffId: string;
  name: string;
  role: Role;
  date: IsoDate;
  type: LeaveType;
  status: LeaveStatus;
  submittedAt: string;
}

export interface OverviewDay {
  date: IsoDate;
  weekday: number;
  /** Leave taken (active + pending + approved) and the cap, per role. */
  pharmacist: { taken: number; cap: number };
  assistant: { taken: number; cap: number };
  full: boolean;
  entries: OverviewEntry[];
}

export interface OverviewPerson {
  staffId: string;
  name: string;
  role: Role;
  /** Effective days by kind, and how many of them are still pending. */
  designated: number;
  special: number;
  annual: number;
  pending: number;
}

export interface LeaveOverview {
  window: RegistrationWindow;
  designatedCap: number;
  days: OverviewDay[];
  /** Waiting for a decision, oldest first. */
  pending: OverviewEntry[];
  people: OverviewPerson[];
  /** Colleagues with no leave at all in the period yet. */
  notRegistered: { staffId: string; name: string }[];
  /** 協調不成 of any period, waiting for the viewer's decision (absent from an older server). */
  coordination?: EscalatedCoordination[];
}

const ACTIVE: readonly LeaveStatus[] = BLOCKING_LEAVE_STATUSES;

/** The manager's view of a period's leave: per-day usage, pending requests, who has not registered. */
export function getLeaveOverview(deps: Deps, periodId?: string): LeaveOverview {
  const rules = loadRules(deps.repo);
  const window = managedWindow(deps, periodId, rules);
  const staff = deps.repo
    .listStaff()
    .filter((s) => (!s.startDate || s.startDate <= window.endDate) && (!s.endDate || s.endDate >= window.startDate));
  const byId = new Map(staff.map((s) => [s.id, s]));
  const leaves = deps.repo
    .listLeaves(window.startDate, window.endDate)
    .filter((l) => l.periodId === window.periodId && ACTIVE.includes(l.status) && byId.has(l.staffId))
    .sort((a, b) => a.submittedAt.localeCompare(b.submittedAt));
  const entry = (l: (typeof leaves)[number]): OverviewEntry => {
    const s = byId.get(l.staffId)!;
    return { leaveId: l.id, staffId: s.id, name: s.name, role: s.role, date: l.date, type: l.type, status: l.status, submittedAt: l.submittedAt };
  };

  const len = Math.round((Date.parse(window.endDate) - Date.parse(window.startDate)) / 86_400_000) + 1;
  const days = datesFrom(window.startDate, len).map((date): OverviewDay => {
    const that = leaves.filter((l) => l.date === date);
    // 參與排班 = 否 accounts keep their leave visible here but never use up the daily cap.
    const count = (role: Role) => that.filter((l) => byId.get(l.staffId)!.role === role && isRostered(byId.get(l.staffId)!)).length;
    const pharmacist = { taken: count('pharmacist'), cap: dailyCap(rules, 'pharmacist', date) };
    const assistant = { taken: count('assistant'), cap: dailyCap(rules, 'assistant', date) };
    return {
      date,
      weekday: weekdayIndex(date),
      pharmacist,
      assistant,
      full: pharmacist.taken >= pharmacist.cap || assistant.taken >= assistant.cap,
      entries: that.map(entry),
    };
  });

  const people = staff.map((s): OverviewPerson => {
    const mine = leaves.filter((l) => l.staffId === s.id);
    return {
      staffId: s.id,
      name: s.name,
      role: s.role,
      designated: mine.filter((l) => l.type === 'designated' || l.type === 'special').length,
      special: mine.filter((l) => l.type === 'special').length,
      annual: mine.filter((l) => l.type === 'annual').length,
      pending: mine.filter((l) => l.status === 'pending').length,
    };
  });

  return {
    window,
    designatedCap: rules.num('每期指定休假上限'),
    days,
    pending: leaves.filter((l) => l.status === 'pending').map(entry),
    people,
    notRegistered: people.filter((p) => p.designated + p.special + p.annual === 0 && isRostered(byId.get(p.staffId)!)).map((p) => ({ staffId: p.staffId, name: p.name })),
  };
}

const managerTx = <T>(deps: Deps, viewer: Viewer, periodId: string | undefined, work: Parameters<typeof inLeaveTx<T>>[3]): T =>
  inLeaveTx(deps, viewer, (d) => managedWindow(d, periodId), work);

const requireIds = (ids: string[]) => {
  const unique = [...new Set(ids)];
  if (!unique.length) throw new AppError('INVALID_INPUT', '請先選擇休假');
  return unique;
};

/** Approves or rejects pending requests; each stands on its own. */
export function decideLeaves(deps: Deps, viewer: Viewer, leaveIds: string[], approve: boolean, periodId?: string): BatchResult[] {
  const ids = requireIds(leaveIds);
  return managerTx(deps, viewer, periodId, (tx) =>
    tx.each(ids, (id) => tx.decide(id, approve), (id) => tx.dateOf(id)).sort((a, b) => a.date.localeCompare(b.date)),
  );
}

/** Registers leave on a colleague's behalf: any time, even on full days, approved at once. */
export function registerFor(
  deps: Deps,
  viewer: Viewer,
  staffId: string | undefined,
  dates: string[],
  type: LeaveType,
  periodId?: string,
): BatchResult[] {
  if (!staffId) throw new AppError('INVALID_INPUT', '請選擇同事');
  const unique = [...new Set(dates)].sort();
  if (!unique.length) throw new AppError('INVALID_INPUT', '請先選擇日期');
  return managerTx(deps, viewer, periodId, (tx) => tx.each(unique, (d) => tx.register(staffId, d, type, true), (d) => d));
}

/** Cancels any colleague's leave, approved or not, at any time. */
export function cancelFor(deps: Deps, viewer: Viewer, leaveIds: string[], periodId?: string): BatchResult[] {
  const ids = requireIds(leaveIds);
  return managerTx(deps, viewer, periodId, (tx) =>
    tx.each(ids, (id) => tx.cancel(id, true), (id) => tx.dateOf(id)).sort((a, b) => a.date.localeCompare(b.date)),
  );
}
