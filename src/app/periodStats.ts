import { weekdayIndex } from '../domain/dates';
import type { IsoDate, LeaveRequest, Role, RosterEntry, SpecialDay } from '../domain/types';
import { countsAsWeekend } from '../scheduler/days';
import { chuyiHolidayDays, holidaysInWeek } from '../scheduler/state';

/** Colour of one week's day count: red = below target, orange = at the week limit. */
export type WeekMark = 'low' | 'high' | null;

export interface WeekStat {
  weekStart: IsoDate;
  /** Days worked that week, overtime days included. */
  days: number;
  /** The week's target: the rule's target less 特休／年假 days and less the overtime days (國定假日: 初一／初二) that week. */
  target: number;
  mark: WeekMark;
}

/** Colour of the regular-days total against the 每期上班天數 target: low = fewer, high = more. */
export type TotalMark = 'low' | 'high' | null;

/** Whole-day leave in the period by kind (指定休假 / 特休 / 年假), effective entries only. */
export interface LeaveCounts {
  designated: number;
  special: number;
  annual: number;
}

export interface StaffStats {
  staffId: string;
  name: string;
  role: Role;
  isMe: boolean;
  weeks: WeekStat[];
  /** Days worked in the period, overtime days included. */
  totalDays: number;
  /** Regular (non-overtime-day) days worked: what the per-period target counts. */
  regularDays: number;
  /** 每期上班天數 less all of this person's leave days (指定休假＋特休＋年假) and, when the period has 初一／初二, those 2 days; null when the rule is not given. */
  targetDays: number | null;
  /** Red when regularDays is below the target, orange when above (overtime days never count). */
  totalMark: TotalMark;
  /** Leave days in the period by kind: 預排休 (designated), 特休, 年假; the three stats columns, never overlapping. */
  leaveByKind: LeaveCounts;
  earlyShifts: number;
  /** Saturdays and Sundays worked; holidays and overtime days do not count (plan §3.6). */
  weekendDays: number;
  holidayDays: number;
  overtimeDays: number;
}

export interface PeriodStats {
  weeks: IsoDate[];
  rows: StaffStats[];
}

export interface StatsInput {
  dates: IsoDate[];
  /** People to list, in display order. */
  people: { staffId: string; name: string; role: Role; isMe: boolean }[];
  roster: RosterEntry[];
  /** Leave in effect (active / approved); only 特休／年假 lower a week's target. */
  leaves: LeaveRequest[];
  specials: Map<IsoDate, SpecialDay>;
  /** 計薪假日 (dates without a scheduling kind): counted in 國定假日上班 only, ordinary days for everything else. */
  paidHolidays?: ReadonlyMap<IsoDate, unknown>;
  targetDaysPerWeek: number;
  maxDaysPerWeek: number;
  /** 每週上班下限: a week below target − (targetDaysPerWeek − this) is red; absent = below the target. */
  minDaysPerWeek?: number;
  /** 每期上班天數 for this period (scaled); absent = no per-period target. */
  periodDays?: number;
  /** Do 指定休假 days lower the target too? Absent = yes; false = only 特休／年假 (Rules 每期上班天數：扣指定休假). */
  periodDeductDesignated?: boolean;
}

const EFFECTIVE = ['active', 'approved'];

/**
 * Per-period fairness table (plan §5), the same for every viewer: per person
 * the days worked each week (Mon–Sun), total days, early shifts, weekend days,
 * holiday days and overtime days. A week is marked low when the days worked on
 * regular (non-overtime) days fall short of the target, which 特休／年假 lower,
 * and high when the days reach the week limit. 每週 days are flexible (below the band is red); the hard rule is the
 * regular-days total against 每期上班天數 less 特休／年假, shown with the leave-day count.
 */
export function computePeriodStats(input: StatsInput): PeriodStats {
  const { dates, specials } = input;
  const weeks: IsoDate[] = [];
  const weekOf = new Map<IsoDate, number>();
  dates.forEach((d, i) => {
    if (i === 0 || weekdayIndex(d) === 0) weeks.push(d);
    weekOf.set(d, weeks.length - 1);
  });
  const isOvertime = (d: IsoDate) => specials.get(d)?.kind === 'overtime';
  // Overtime days (初一 / 初二) inside the period come off everybody's 每期上班天數 once (same rule as the scheduler).
  const holidayDeduction = chuyiHolidayDays([...specials.values()], new Set(dates));

  const rows = input.people.map((p): StaffStats => {
    const entries = input.roster.filter((e) => e.staffId === p.staffId && weekOf.has(e.date));
    const workDays = new Set(entries.map((e) => e.date));
    const mine = input.leaves.filter((l) => l.staffId === p.staffId && EFFECTIVE.includes(l.status));
    const paidLeave = new Set(
      mine.filter((l) => (l.type === 'special' || l.type === 'annual') && !isOvertime(l.date)).map((l) => l.date),
    );
    const offDays = new Set(mine.filter((l) => !isOvertime(l.date) && (input.periodDeductDesignated !== false || l.type !== 'designated')).map((l) => l.date));
    const leaveByKind: LeaveCounts = { designated: 0, special: 0, annual: 0 };
    for (const l of new Map(mine.map((x) => [x.date, x])).values()) leaveByKind[l.type]++;

    const weekStats = weeks.map((weekStart, w): WeekStat => {
      const inWeek = dates.filter((d) => weekOf.get(d) === w);
      const days = inWeek.filter((d) => workDays.has(d)).length;
      const regular = inWeek.filter((d) => workDays.has(d) && !isOvertime(d)).length;
      const holidays = holidaysInWeek(specials, weekStart);
      const target = Math.max(0, input.targetDaysPerWeek - holidays - inWeek.filter((d) => paidLeave.has(d)).length);
      const slack = input.minDaysPerWeek === undefined ? 0 : Math.max(0, input.targetDaysPerWeek - input.minDaysPerWeek);
      // A week with overtime days has a hard ceiling of 每週上班目標 − those days on regular days (orange above it).
      const overHoliday = holidays > 0 && regular > Math.max(0, input.targetDaysPerWeek - holidays);
      const mark: WeekMark = days >= input.maxDaysPerWeek || overHoliday ? 'high' : regular < Math.max(0, target - slack) ? 'low' : null;
      return { weekStart, days, target, mark };
    });

    const worked = [...workDays];
    const regularDays = worked.filter((d) => !isOvertime(d)).length;
    const targetDays = input.periodDays === undefined ? null : Math.max(0, input.periodDays - offDays.size - holidayDeduction);
    return {
      ...p,
      weeks: weekStats,
      totalDays: worked.length,
      regularDays,
      targetDays,
      totalMark: targetDays === null || regularDays === targetDays ? null : regularDays < targetDays ? 'low' : 'high',
      leaveByKind,
      earlyShifts: entries.filter((e) => e.shift === 'early').length,
      weekendDays: worked.filter((d) => countsAsWeekend(specials.get(d), d)).length,
      holidayDays: worked.filter((d) => specials.get(d)?.kind === 'holiday' || input.paidHolidays?.has(d)).length,
      overtimeDays: worked.filter(isOvertime).length,
    };
  });

  return { weeks, rows };
}
