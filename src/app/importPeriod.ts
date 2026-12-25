import { shiftChanges, tellPeople } from './personalNotices';
import { addDays, isIsoDate, weekdayIndex } from '../domain/dates';
import {
  isRostered,
  type IsoDate,
  type LeaveRequest,
  type LeaveType,
  type RosterEntry,
  type ShiftCode,
  type ShiftUnavailability,
  type Staff,
} from '../domain/types';
import { AppError } from './errors';
import type { Deps } from './ports';

/**
 * A hand-made roster in a format-neutral shape. People are referred to by their
 * one-character alias (單字代稱) or full name, as on the manager's paper roster.
 */
export interface ImportPayload {
  /** First day of the period; must be a Monday. */
  startDate: IsoDate;
  /** Period length in days (default 42 = six weeks). */
  days?: number;
  shifts: { date: IsoDate; shift: ShiftCode; who: string }[];
  /**
   * Marked days off. `shift` says which shift's table the mark was on: if the
   * person works the other shift that day, the mark means "not this shift"
   * rather than leave.
   */
  leaves: { date: IsoDate; who: string; type: LeaveType; shift?: ShiftCode }[];
}

export interface ImportResult {
  periodId: string;
  startDate: IsoDate;
  endDate: IsoDate;
  rosterCount: number;
  leaveCount: number;
  /** "Not this shift" marks on days the person works the other shift. */
  unavailableCount: number;
  /** Suspicious but importable data, e.g. someone on two shifts in one day. */
  warnings: string[];
  /** False for a dry run: nothing was written. */
  written: boolean;
}

const PERIOD_DAYS = 42;
const SHIFTS: readonly ShiftCode[] = ['early', 'late'];
const LEAVE_TYPES: readonly LeaveType[] = ['designated', 'special', 'annual'];

/**
 * Imports a manager-made period as published. Re-importing the same period
 * replaces its roster and leave entirely. With `dryRun` it only validates and
 * reports what would be written.
 */
export function importPeriod(deps: Deps, payload: ImportPayload, dryRun: boolean): ImportResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  const { startDate } = payload;
  if (!isIsoDate(startDate) || weekdayIndex(startDate) !== 0) {
    throw new AppError('INVALID_INPUT', `開始日必須是星期一：${startDate}`);
  }
  const days = payload.days ?? PERIOD_DAYS;
  const endDate = addDays(startDate, days - 1);
  const periodId = startDate;
  const inPeriod = (d: string) => isIsoDate(d) && d >= startDate && d <= endDate;

  const staff = deps.repo.listStaff();
  const byAlias = new Map<string, Staff>();
  for (const s of staff) {
    if (s.shortName) byAlias.set(s.shortName, s);
    byAlias.set(s.name, s);
  }
  const resolve = (who: string, where: string): Staff | undefined => {
    const s = byAlias.get(who.trim());
    if (!s) errors.push(`${where}：名單上找不到「${who}」`);
    return s;
  };

  const roster: RosterEntry[] = [];
  const seen = new Map<string, ShiftCode>(); // date/staffId -> shift
  for (const row of payload.shifts) {
    const where = `${row.date} ${row.shift === 'early' ? '早班' : '晚班'}`;
    if (!inPeriod(row.date)) {
      errors.push(`${where}：日期不在這一期（${startDate}～${endDate}）`);
      continue;
    }
    if (!SHIFTS.includes(row.shift)) {
      errors.push(`${row.date}：不明的班別「${row.shift}」`);
      continue;
    }
    const s = resolve(row.who, where);
    if (!s) continue;
    if (!isRostered(s)) {
      errors.push(`${where}：${s.name} 不參與排班（Staff 分頁「參與排班」= 否）`);
      continue;
    }
    const key = `${row.date}/${s.id}`;
    const already = seen.get(key);
    if (already === row.shift) continue; // duplicate mark on the same cell
    if (already) warnings.push(`${row.date}：${s.name} 同一天早晚班都有`);
    if (!s.allowedShifts.includes(row.shift)) warnings.push(`${where}：${s.name} 平常不上這個班別`);
    seen.set(key, row.shift);
    roster.push({ periodId, date: row.date, shift: row.shift, staffId: s.id, source: 'import' });
  }

  const now = new Date(deps.clock.now()).toISOString();
  const leaves: LeaveRequest[] = [];
  const leaveSeen = new Set<string>();
  const unavailability: ShiftUnavailability[] = [];
  const unavailableSeen = new Set<string>();
  for (const row of payload.leaves) {
    const where = `${row.date} 休假`;
    if (!inPeriod(row.date)) {
      errors.push(`${where}：日期不在這一期（${startDate}～${endDate}）`);
      continue;
    }
    if (!LEAVE_TYPES.includes(row.type)) {
      errors.push(`${where}：不明的假別「${row.type}」`);
      continue;
    }
    const s = resolve(row.who, where);
    if (!s) continue;
    const key = `${row.date}/${s.id}`;
    const worked = seen.get(key);
    if (worked && row.shift && worked !== row.shift) {
      // Marked on one shift's table while working the other: "not this shift".
      if (!unavailableSeen.has(`${key}/${row.shift}`)) {
        unavailableSeen.add(`${key}/${row.shift}`);
        unavailability.push({ periodId, staffId: s.id, date: row.date, shift: row.shift });
      }
      continue;
    }
    if (leaveSeen.has(key)) continue;
    leaveSeen.add(key);
    if (worked) warnings.push(`${row.date}：${s.name} 同一天有排班也有休假`);
    leaves.push({
      id: `${periodId}-import-${leaves.length + 1}`,
      periodId,
      staffId: s.id,
      date: row.date,
      type: row.type,
      status: 'approved',
      submittedAt: now,
      cancelledAt: null,
    });
  }

  if (errors.length) throw new AppError('INVALID_INPUT', errors.join('\n'));

  if (!dryRun) {
    deps.repo.runExclusive(() => {
      // Importing over a period that is out changes people's shifts; a first import is a publication.
      const wasOut = deps.repo.listPeriods().some((p) => p.id === periodId && p.status === 'published');
      const before = wasOut ? deps.repo.listRoster(startDate, endDate).filter((e) => e.periodId === periodId) : [];
      deps.repo.savePeriod({ id: periodId, startDate, endDate, status: 'published' });
      deps.repo.replacePeriodRoster(periodId, roster);
      deps.repo.replacePeriodLeaves(periodId, leaves);
      deps.repo.replacePeriodUnavailability(periodId, unavailability);
      if (wasOut) tellPeople(deps, { staffId: null, isOwner: true }, shiftChanges(before, roster)); // 匯入班表 is the 主管's
    });
  }

  return {
    periodId,
    startDate,
    endDate,
    rosterCount: roster.length,
    leaveCount: leaves.length,
    unavailableCount: unavailability.length,
    warnings,
    written: !dryRun,
  };
}
