import { addDays, datesFrom, isIsoDate, mondayOf, weekdayIndex } from '../domain/dates';
import { isRegular, isRostered, type IsoDate, type Period, type Role, type ShiftCode, type Staff } from '../domain/types';
import { managedWindow } from './leave';
import { publishDueText } from './notify';
import { AppError } from './errors';
import type { Deps } from './ports';

export interface RosterPerson {
  id: string;
  name: string;
  role: Role;
  isMe: boolean;
  /** 補班 (預存時數): there, but an extra day. */
  makeup?: true;
}

export interface DayRoster {
  date: IsoDate;
  /** 0 = Monday … 6 = Sunday. */
  weekday: number;
  isToday: boolean;
  /** Before the colleagues' cutoff: nobody is listed. */
  hidden?: true;
  early: RosterPerson[];
  late: RosterPerson[];
}

export interface MyWeek {
  staffId: string;
  name: string;
  shifts: { date: IsoDate; weekday: number; shift: ShiftCode; makeup?: true }[];
  /** Number of distinct days worked this week (補班 not counted). */
  days: number;
}

export interface WeekRoster {
  weekStart: IsoDate;
  weekEnd: IsoDate;
  today: IsoDate;
  days: DayRoster[];
  me: MyWeek | null;
  /** Set when part of the week belongs to a period not published yet. */
  notice: string | null;
}

export interface GetWeekRosterInput {
  /** Any date inside the wanted week; defaults to today. */
  week?: IsoDate;
  /** Staff id of the viewer, used for highlighting and the summary. */
  me?: string;
  /** Colleagues: days before this date show nobody (Rules 員工可見班表起日); the manager passes nothing. */
  visibleFrom?: IsoDate;
}

const ROLE_ORDER: Record<Role, number> = { pharmacist: 0, assistant: 1 };

/**
 * Everyone's roster for one Monday–Sunday week, as shown on the portrait home
 * screen: per day, early and late lists with pharmacists first. Only published
 * periods are visible.
 */
export function getWeekRoster(deps: Deps, input: GetWeekRosterInput = {}): WeekRoster {
  const today = deps.clock.today();
  const anchor = input.week ?? today;
  if (!isIsoDate(anchor)) throw new AppError('INVALID_DATE', `Not a date: ${anchor}`);

  const weekStart = mondayOf(anchor);
  const weekEnd = addDays(weekStart, 6);

  const staff = deps.repo.listStaff().filter(isRostered);
  const staffById = new Map(staff.map((s) => [s.id, s]));
  const staffOrder = new Map(staff.map((s, i) => [s.id, i]));
  const periods = deps.repo.listPeriods();
  const published = new Set(periods.filter((p) => p.status === 'published').map((p) => p.id));
  const entries = deps.repo
    .listRoster(weekStart, weekEnd)
    .filter((e) => published.has(e.periodId) && staffById.has(e.staffId) && (!input.visibleFrom || e.date >= input.visibleFrom));

  const meStaff = input.me ? staffById.get(input.me) : undefined;

  const byRoleThenSheetOrder = (a: Staff, b: Staff) =>
    ROLE_ORDER[a.role] - ROLE_ORDER[b.role] || staffOrder.get(a.id)! - staffOrder.get(b.id)!;

  const peopleOn = (date: IsoDate, shift: ShiftCode): RosterPerson[] => {
    const on = entries.filter((e) => e.date === date && e.shift === shift);
    const makeup = new Set(on.filter((e) => !isRegular(e)).map((e) => e.staffId));
    const ids = new Set(on.map((e) => e.staffId));
    return [...ids]
      .map((id) => staffById.get(id)!)
      .sort(byRoleThenSheetOrder)
      .map((s) => ({ id: s.id, name: s.name, role: s.role, isMe: s.id === meStaff?.id, ...(makeup.has(s.id) ? { makeup: true as const } : {}) }));
  };

  const days: DayRoster[] = datesFrom(weekStart, 7).map((date) => ({
    date,
    weekday: weekdayIndex(date),
    isToday: date === today,
    ...(input.visibleFrom && date < input.visibleFrom ? { hidden: true as const } : {}),
    early: peopleOn(date, 'early'),
    late: peopleOn(date, 'late'),
  }));

  let me: MyWeek | null = null;
  if (meStaff) {
    const shifts = days.flatMap((d) =>
      (['early', 'late'] as const)
        .filter((shift) => d[shift].some((p) => p.isMe))
        .map((shift) => {
          const makeup = d[shift].find((p) => p.isMe)?.makeup;
          return { date: d.date, weekday: d.weekday, shift, ...(makeup ? { makeup } : {}) };
        }),
    );
    me = {
      staffId: meStaff.id,
      name: meStaff.name,
      shifts,
      days: new Set(shifts.filter((s) => !s.makeup).map((s) => s.date)).size,
    };
  }

  return { weekStart, weekEnd, today, days, me, notice: confirmingNotice(deps, periods, weekStart, weekEnd) };
}

const md = (date: IsoDate) => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;

/** "1/11 起的班表確認中，預計 12/28（一）12:00 公佈" when the week reaches into an unpublished period. */
function confirmingNotice(deps: Deps, periods: Period[], weekStart: IsoDate, weekEnd: IsoDate): string | null {
  const covered = (date: IsoDate) =>
    periods.some((p) => p.status === 'published' && p.startDate <= date && date <= p.endDate);
  if (datesFrom(weekStart, 7).every(covered)) return null;
  const draft = periods
    .filter((p) => p.status !== 'published' && p.startDate <= weekEnd && weekStart <= p.endDate)
    .sort((a, b) => a.startDate.localeCompare(b.startDate))[0];
  if (!draft) return null;
  let due = '';
  try {
    due = `，${publishDueText(deps, managedWindow(deps, draft.id))}`;
  } catch {
    // period outside the cycle around today: no due time to show
  }
  return `${md(draft.startDate)} 起的班表確認中${due}`;
}
