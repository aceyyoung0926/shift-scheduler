import { addDays, datesFrom, isIsoDate, mondayOf, weekdayIndex } from '../domain/dates';
import { isRegular, isRostered, type IsoDate, type LeaveType, type Period, type Role, type ShiftCode, type SpecialDayKind, type Staff } from '../domain/types';
import { managedWindow } from './leave';
import { publishDueText } from './notify';
import { AppError } from './errors';
import type { Deps } from './ports';
import { calendarPeriods, isRegisteredLeave, roleFullOn, unpublishedInfo, type RoleFull, type UnpublishedInfo } from './upcoming';
import { loadRules } from './rules';

export interface RosterPerson {
  id: string;
  name: string;
  role: Role;
  isMe: boolean;
  /** 補班 (預存時數): there, but an extra day. */
  makeup?: true;
}

/** A day whose roster is not published: the registered leave, never anything of the draft. */
export interface UnpublishedDay {
  special: { kind: SpecialDayKind; note: string } | null;
  /** Whole-day leave in effect. `leaveType` only for the viewer's own; null = 休 without the kind. */
  leave: (RosterPerson & { leaveType: LeaveType | null })[];
  /** People marked 不排 for one shift (休早班 / 休晚班), by the shift NOT worked; not those on leave that day. */
  shiftOff: Record<ShiftCode, RosterPerson[]>;
  /** From the leave cutoff on, in a known period: no leave place left (absent from an older server). */
  full?: RoleFull;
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
  /** Colleagues, when asked for: the roster of this day is not out (early / late are then empty). */
  unpublished?: UnpublishedDay;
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
  /** Set together with `days[].unpublished`. */
  unpublished?: UnpublishedInfo;
}

export interface GetWeekRosterInput {
  /** Any date inside the wanted week; defaults to today. */
  week?: IsoDate;
  /** Staff id of the viewer, used for highlighting and the summary. */
  me?: string;
  /** Colleagues: days before this date show nobody (Rules 員工可見班表起日); the manager passes nothing. */
  visibleFrom?: IsoDate;
  /**
   * Colleagues on an app that can show it: also describe the days whose roster is not published (calendar +
   * registered leave), the leave from this date on (Rules 員工可見請假起日).
   */
  leaveFrom?: IsoDate;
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

  if (input.leaveFrom !== undefined) {
    const open = unpublishedDays(deps, days, { from: input.leaveFrom, staff: [...staff].sort(byRoleThenSheetOrder), me: meStaff?.id });
    if (open) return { weekStart, weekEnd, today, days: open.days, me, notice: open.notice, unpublished: open.info };
  }
  return { weekStart, weekEnd, today, days, me, notice: confirmingNotice(deps, periods, weekStart, weekEnd) };
}

/** The week with its unpublished days described, or null when there are none. Never looks at the roster. */
function unpublishedDays(
  deps: Deps,
  days: DayRoster[],
  who: { from: IsoDate; staff: Staff[]; me: string | undefined },
): { days: DayRoster[]; notice: string; info: UnpublishedInfo } | null {
  const periods = calendarPeriods(deps);
  if (!periods.length) return null;
  const today = deps.clock.today();
  const covering = (date: IsoDate) => periods.find((p) => p.startDate <= date && date <= p.endDate);
  const isOpen = (d: DayRoster) => !d.hidden && (covering(d.date)?.status ?? (d.date > today ? 'notOpen' : 'published')) !== 'published';
  const first = days.find(isOpen);
  if (!first) return null;

  const [from, to] = [days[0].date, days[days.length - 1].date];
  const allLeaves = deps.repo.listLeaves(from, to);
  const leaves = allLeaves.filter((l) => isRegisteredLeave(l) && l.date >= who.from);
  const rules = loadRules(deps.repo);
  const marks = deps.repo.listUnavailability(from, to).filter((u) => u.date >= who.from);
  const specials = new Map(deps.repo.listSpecialDays(from, to).map((d) => [d.date, d]));
  const person = (s: Staff): RosterPerson => ({ id: s.id, name: s.name, role: s.role, isMe: s.id === who.me });

  const describe = (date: IsoDate): UnpublishedDay => {
    const periodId = covering(date)?.id;
    const sp = specials.get(date);
    const onLeave = new Map(leaves.filter((l) => l.date === date && l.periodId === periodId).map((l) => [l.staffId, l.type]));
    const off = (shift: ShiftCode) =>
      who.staff
        .filter((s) => !onLeave.has(s.id) && marks.some((u) => u.date === date && u.periodId === periodId && u.shift === shift && u.staffId === s.id))
        .map(person);
    return {
      special: sp ? { kind: sp.kind, note: sp.note } : null,
      leave: who.staff.filter((s) => onLeave.has(s.id)).map((s) => ({ ...person(s), leaveType: s.id === who.me ? onLeave.get(s.id)! : null })),
      shiftOff: { early: off('early'), late: off('late') },
      ...(periodId && date >= who.from ? { full: roleFullOn(rules, who.staff, allLeaves.filter((l) => l.periodId === periodId), date, sp) } : {}),
    };
  };

  const period = covering(first.date);
  const info = unpublishedInfo(deps, period);
  return {
    days: days.map((d) => (isOpen(d) ? { ...d, unpublished: describe(d.date) } : d)),
    notice: period ? `${md(period.startDate)} 起的${info.text}` : info.text,
    info,
  };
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
