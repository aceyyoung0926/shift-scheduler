import { paidHolidayNames } from './paidHolidays';
import { datesFrom, weekdayIndex } from '../domain/dates';
import { isRegular, isRostered, type IsoDate, type LeaveStatus, type Period, type PeriodStatus, type Role, type ShiftCode, type SpecialDayKind, type Staff } from '../domain/types';
import type { Viewer } from './auth';
import { shiftTimesFor } from './attendance';
import { AppError } from './errors';
import { awaySpansByDate, type AwaySpan } from './ownerAway';
import type { Deps } from './ports';
import { cutoffsFor } from './visibility';
import { formLeaveBetween, shownKind, type ShownLeave } from './shownLeave';
import { computePeriodStats, type PeriodStats } from './periodStats';
import { calendarPeriods, isRegisteredLeave, publicStatus, roleFullOn, unpublishedInfo, type RoleFull, type UnpublishedInfo } from './upcoming';
import { loadRequirements } from './requirements';
import { lateShiftCap, loadRules, periodDeductsDesignated, periodWorkDays, weekendShiftCaps, weekMinDays } from './rules';
import { capsOn, needOn, type RoleCaps } from '../scheduler/days';

export type GridCell =
  /**
   * `manual` (manager only): changed by hand, when, and who was on the slot before.
   * `makeup`: 補班 (預存時數), an extra day that is not counted.
   */
  | { kind: 'on'; manual?: { at: string; originalName: string | null }; makeup?: true; /** Client only: staged (unsaved) move onto this cell. */ pending?: 'to' }
  | { kind: 'off'; /** Client only: a staged move left this cell. */ pending?: 'from' }
  /** On leave, by 休假登記 or 請假單. `leaveType` is null when the viewer may not see which kind ("休" only, see shownLeave.ts). */
  | { kind: 'leave'; leaveType: ShownLeave | null }
  /** Not available for this shift on this day (not leave). */
  | { kind: 'unavailable' };

export interface GridRow {
  staffId: string;
  name: string;
  shortName: string;
  role: Role;
  isMe: boolean;
  cells: GridCell[];
}

export interface ShiftGrid {
  shift: ShiftCode;
  rows: GridRow[];
  /** Headcount per date, split by role. Empty while the roster is not published (see PeriodGrid.unpublished). */
  counts: { pharmacist: number; assistant: number }[];
  /** Minimum headcount per date (manager only), to mark gaps. */
  mins: { pharmacist: number; assistant: number }[] | null;
  /** Ceiling per date (manager only; null entries = no ceiling). Absent in grids cached before it existed. */
  maxs?: RoleCaps[] | null;
  /** "HH:MM–HH:MM" of every time group on this table, default group first. */
  times: string[];
}

export interface PeriodSummary {
  id: string;
  startDate: IsoDate;
  endDate: IsoDate;
  /** Absent in grids cached before it existed (the printed sheet then assumes published). */
  status?: PeriodStatus;
}

export interface PeriodGrid {
  period: PeriodSummary;
  /** Previous / current / next periods the viewer may open. */
  periods: PeriodSummary[];
  dates: {
    date: IsoDate;
    weekday: number;
    isToday: boolean;
    special: { kind: SpecialDayKind; note: string } | null;
    /** 計薪假日: its name (說明, may be blank). Pay and the holiday note only; the day is otherwise ordinary. */
    paidHoliday?: string;
    /** Only with `unpublished`, from the leave cutoff on: no leave place left (absent from an older server). */
    full?: RoleFull;
    /** When the 主管 is out that day (absent = not out). Home grid only, not the 排班 page. */
    ownerAway?: AwaySpan[];
  }[];
  /** The 主管 is out today, whatever period is shown. `date` lets a stored copy tell that it is from another day. */
  ownerAwayToday?: { date: IsoDate; spans: AwaySpan[] };
  /** Early grid on top, late grid below. */
  shifts: ShiftGrid[];
  /** Fairness table, the same for every viewer. No rows while the roster is not published. */
  stats: PeriodStats;
  /**
   * Colleagues only: this period's roster is not out. The cells are the calendar with the registered leave;
   * 'off' then means "roster not out yet", not a day off.
   */
  unpublished?: UnpublishedInfo;
}

/** Leave that is in effect and therefore shown on the published roster. */
const SHOWN_LEAVE: readonly LeaveStatus[] = ['active', 'approved'];
const ROLE_ORDER: Record<Role, number> = { pharmacist: 0, assistant: 1 };

export const summary = (p: Period): PeriodSummary => ({ id: p.id, startDate: p.startDate, endDate: p.endDate, status: p.status });

/**
 * The viewer's visible periods: prev / current / next around today. With `upcoming`, colleagues get every
 * coming period as well, published or not.
 */
function visiblePeriods(deps: Deps, viewer: Viewer, upcoming: boolean): { list: Period[]; current: Period | undefined } {
  const today = deps.clock.today();
  const cut = cutoffsFor(deps, viewer);
  const all = (upcoming ? calendarPeriods(deps) : deps.repo.listPeriods())
    .filter((p) => viewer.isAdmin || upcoming || p.status === 'published')
    // Colleagues: a period wholly before the cutoff does not exist for them.
    .filter((p) => !cut || p.endDate >= cut.roster)
    .sort((a, b) => a.startDate.localeCompare(b.startDate));
  let i = all.findIndex((p) => p.startDate <= today && today <= p.endDate);
  if (i < 0) i = all.reduce((best, p, idx) => (p.startDate <= today ? idx : best), -1);
  if (i < 0) i = 0;
  return { list: all.slice(Math.max(0, i - 1), upcoming ? undefined : i + 2), current: all[i] };
}

/**
 * The whole-period grid shown on wide screens: for each shift, people × dates,
 * plus daily headcounts. Everybody sees the kind of everybody's leave (owner 2026-12-25; shownLeave.ts).
 *
 * `upcoming` (sent by app versions that can show it): colleagues may also open periods whose roster is not
 * published, as a calendar with the registered leave. Without it they get published periods only.
 *
 * `forms` (likewise): whole shifts off by 請假單 are leave cells too. An app from before 2026-12-25 cannot draw them
 * and keeps getting an empty cell.
 */
export function getPeriodGrid(deps: Deps, viewer: Viewer, input: { periodId?: string; upcoming?: boolean; forms?: boolean } = {}): PeriodGrid {
  const upcoming = !!input.upcoming && !viewer.isAdmin;
  const { list, current } = visiblePeriods(deps, viewer, upcoming);
  const period = input.periodId ? list.find((p) => p.id === input.periodId) : current;
  if (!period) throw new AppError('NOT_FOUND', '找不到這一期班表');
  const withForms = !!input.forms && period.status === 'published';
  if (!upcoming) return withOwnerAway(deps, buildPeriodGrid(deps, viewer, period, list.map(summary), undefined, withForms));
  const told = (p: Period): Period => ({ ...p, status: publicStatus(deps, p) });
  const unpublished = period.status === 'published' ? undefined : unpublishedInfo(deps, period);
  return withOwnerAway(deps, buildPeriodGrid(deps, viewer, told(period), list.map((p) => summary(told(p))), unpublished, withForms));
}

/** Adds when the 主管 is out: dates and times only, the same for every viewer. Counts and statistics are made without it. */
function withOwnerAway(deps: Deps, grid: PeriodGrid): PeriodGrid {
  const away = awaySpansByDate(deps);
  if (!away.size) return grid;
  const today = deps.clock.today();
  const spans = away.get(today);
  return {
    ...grid,
    dates: grid.dates.map((d) => (away.has(d.date) ? { ...d, ownerAway: away.get(d.date) } : d)),
    ...(spans ? { ownerAwayToday: { date: today, spans } } : {}),
  };
}

/**
 * The grid of one period, whatever its status (callers decide who may see it). With `unpublished` the roster is
 * never read: no working cell, head count or statistic, and nobody is listed because of a draft.
 * `withForms`: see getPeriodGrid; the 店長's / 主管's working grid does without.
 */
export function buildPeriodGrid(deps: Deps, viewer: Viewer, period: Period, periods: PeriodSummary[], unpublished?: UnpublishedInfo, withForms = false): PeriodGrid {
  const today = deps.clock.today();
  const dayCount =
    Math.round((Date.parse(period.endDate) - Date.parse(period.startDate)) / 86_400_000) + 1;
  // Colleagues see the days from the roster cutoff on; leave and 不排 markers only from the leave cutoff.
  const cut = cutoffsFor(deps, viewer);
  const dates = datesFrom(period.startDate, dayCount).filter((d) => !cut || d >= cut.roster);
  if (!dates.length) throw new AppError('NOT_FOUND', '找不到這一期班表');
  const trim = (p: PeriodSummary): PeriodSummary => (cut && p.startDate < cut.roster ? { ...p, startDate: cut.roster } : p);
  const shown = (date: IsoDate) => dateIndex.has(date);
  const dateIndex = new Map(dates.map((d, i) => [d, i]));

  const everyone = deps.repo.listStaff();
  // 參與排班 = 否 accounts are not on the grid, in its counts or in its statistics (their rows stay in the Sheet).
  const staff = everyone.filter(isRostered);
  const sheetOrder = new Map(staff.map((s, i) => [s.id, i]));
  const rosteredIds = new Set(staff.map((s) => s.id));
  const roster = unpublished
    ? []
    : deps.repo
        .listRoster(period.startDate, period.endDate)
        .filter((e) => e.periodId === period.id && shown(e.date) && rosteredIds.has(e.staffId));
  const periodLeaves = deps.repo.listLeaves(period.startDate, period.endDate).filter((l) => l.periodId === period.id);
  const leaves = periodLeaves
    .filter((l) => (unpublished ? isRegisteredLeave(l) : SHOWN_LEAVE.includes(l.status)) && rosteredIds.has(l.staffId) && shown(l.date) && (!cut || l.date >= cut.leave));
  const unavailable = deps.repo
    .listUnavailability(period.startDate, period.endDate)
    .filter((u) => u.periodId === period.id && rosteredIds.has(u.staffId) && shown(u.date) && (!cut || u.date >= cut.leave));

  const formLeaves = withForms && !unpublished
    ? formLeaveBetween(deps, dates[0], dates[dates.length - 1]).filter((f) => rosteredIds.has(f.staffId) && shown(f.date) && (!cut || f.date >= cut.leave))
    : [];

  const employedDuring = (s: Staff) =>
    (!s.startDate || s.startDate <= period.endDate) && (!s.endDate || s.endDate >= period.startDate);

  const nameOf = new Map(everyone.map((s) => [s.id, s.name]));
  const requirements = viewer.isAdmin ? loadRequirements(deps.repo) : null;
  const rulesForCaps = loadRules(deps.repo);
  const weekendCaps = weekendShiftCaps(rulesForCaps);
  const totalCaps = { late: lateShiftCap(rulesForCaps), weekendEarly: weekendCaps.early, weekendLate: weekendCaps.late };
  const specials = new Map(deps.repo.listSpecialDays(period.startDate, period.endDate).map((d) => [d.date, d]));
  const paid = paidHolidayNames(deps.repo, period.startDate, period.endDate, specials);

  const timeRows = deps.repo.listShiftTimes();
  const range = (group: string | undefined, shift: ShiftCode) => {
    const t = shiftTimesFor(timeRows, group)[shift];
    return `${t.start}–${t.end}`;
  };
  const shifts: ShiftGrid[] = (['early', 'late'] as const).map((shift) => {
    const onShift = roster.filter((e) => e.shift === shift);
    const people = staff
      .filter(
        (s) =>
          onShift.some((e) => e.staffId === s.id) ||
          formLeaves.some((f) => f.staffId === s.id && f.shifts.includes(shift)) ||
          (employedDuring(s) && s.allowedShifts.includes(shift)),
      )
      .sort((a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role] || sheetOrder.get(a.id)! - sheetOrder.get(b.id)!);

    const rows: GridRow[] = people.map((s) => {
      const isMe = s.id === viewer.staffId;
      const cells: GridCell[] = dates.map(() => ({ kind: 'off' }));
      for (const l of leaves) {
        if (l.staffId !== s.id) continue;
        const i = dateIndex.get(l.date)!;
        cells[i] = { kind: 'leave', leaveType: shownKind(l.type, viewer.isAdmin || isMe) };
      }
      for (const u of unavailable) {
        if (u.staffId === s.id && u.shift === shift) cells[dateIndex.get(u.date)!] = { kind: 'unavailable' };
      }
      for (const f of formLeaves) {
        if (f.staffId !== s.id || !f.shifts.includes(shift)) continue;
        const i = dateIndex.get(f.date)!;
        if (cells[i].kind !== 'leave') cells[i] = { kind: 'leave', leaveType: shownKind(f.kind, viewer.isAdmin || isMe) };
      }
      // Work comes last: whoever is on the shift after all is shown working.
      for (const e of onShift) {
        if (e.staffId !== s.id) continue;
        if (!isRegular(e)) {
          cells[dateIndex.get(e.date)!] = { kind: 'on', makeup: true };
          continue;
        }
        const manual =
          viewer.isAdmin && e.source === 'manual' && e.modifiedAt
            ? { at: e.modifiedAt, originalName: e.originalStaffId ? (nameOf.get(e.originalStaffId) ?? e.originalStaffId) : null }
            : undefined;
        cells[dateIndex.get(e.date)!] = manual ? { kind: 'on', manual } : { kind: 'on' };
      }
      return { staffId: s.id, name: s.name, shortName: s.shortName, role: s.role, isMe, cells };
    });

    const roleOf = new Map(staff.map((s) => [s.id, s.role]));
    const counts = dates.map(() => ({ pharmacist: 0, assistant: 0 }));
    for (const e of onShift.filter(isRegular)) {
      const role = roleOf.get(e.staffId);
      if (role) counts[dateIndex.get(e.date)!][role]++;
    }
    const mins = requirements
      ? dates.map((d) => {
          const sp = specials.get(d);
          return {
            pharmacist: needOn(requirements, sp, d, shift, 'pharmacist').min,
            assistant: needOn(requirements, sp, d, shift, 'assistant').min,
          };
        })
      : null;
    const maxs = requirements ? dates.map((d) => capsOn(requirements, specials.get(d), d, shift, totalCaps)) : null;
    const fallback = range('', shift);
    const used = new Set(people.map((p) => range(p.timeGroup, shift)));
    const times = used.size ? [...used].sort((a, b) => Number(b === fallback) - Number(a === fallback)) : [fallback];
    return { shift, rows, counts: unpublished ? [] : counts, mins, maxs, times };
  });

  const listed = new Set(shifts.flatMap((s) => s.rows.map((r) => r.staffId)));
  const rules = loadRules(deps.repo);
  const stats = unpublished ? { weeks: [], rows: [] } : computePeriodStats({
    dates,
    people: staff
      .filter((s) => listed.has(s.id))
      .sort((a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role] || sheetOrder.get(a.id)! - sheetOrder.get(b.id)!)
      .map((s) => ({ staffId: s.id, name: s.name, role: s.role, isMe: s.id === viewer.staffId })),
    roster: roster.filter(isRegular),
    leaves,
    specials,
    paidHolidays: paid,
    targetDaysPerWeek: rules.num('每週上班目標'),
    maxDaysPerWeek: rules.num('每週上班上限'),
    minDaysPerWeek: weekMinDays(rules),
    periodDays: periodWorkDays(rules, dayCount),
    periodDeductDesignated: periodDeductsDesignated(rules),
  });

  return {
    period: trim(summary(period)),
    periods: periods.map(trim),
    dates: dates.map((date) => {
      const sp = specials.get(date);
      return {
        date,
        weekday: weekdayIndex(date),
        isToday: date === today,
        special: sp ? { kind: sp.kind, note: sp.note } : null,
        ...(paid.has(date) ? { paidHoliday: paid.get(date) } : {}),
        ...(unpublished && (!cut || date >= cut.leave) ? { full: roleFullOn(rules, staff, periodLeaves, date, sp) } : {}),
      };
    }),
    shifts,
    stats,
    ...(unpublished ? { unpublished } : {}),
  };
}
