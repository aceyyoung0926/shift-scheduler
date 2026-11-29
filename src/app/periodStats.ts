import { weekdayIndex } from '../domain/dates';
import type { IsoDate, LeaveRequest, Role, RosterEntry, SpecialDay } from '../domain/types';
import { countsAsWeekend } from '../scheduler/days';

/** Colour of one week's day count: red = below target, orange = at the week limit. */
export type WeekMark = 'low' | 'high' | null;

export interface WeekStat {
  weekStart: IsoDate;
  /** Days worked that week, overtime days included. */
  days: number;
  /** The week's target: the rule's target less 特休／年假 days that week. */
  target: number;
  mark: WeekMark;
}

export interface StaffStats {
  staffId: string;
  name: string;
  role: Role;
  isMe: boolean;
  weeks: WeekStat[];
  /** Days worked in the period, overtime days included. */
  totalDays: number;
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
  targetDaysPerWeek: number;
  maxDaysPerWeek: number;
}

/**
 * Per-period fairness table (plan §5), the same for every viewer: per person
 * the days worked each week (Mon–Sun), total days, early shifts, weekend days,
 * holiday days and overtime days. A week is marked low when the days worked on
 * regular (non-overtime) days fall short of the target, which 特休／年假 lower,
 * and high when the days reach the week limit.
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

  const rows = input.people.map((p): StaffStats => {
    const entries = input.roster.filter((e) => e.staffId === p.staffId && weekOf.has(e.date));
    const workDays = new Set(entries.map((e) => e.date));
    const paidLeave = new Set(
      input.leaves
        .filter((l) => l.staffId === p.staffId && (l.type === 'special' || l.type === 'annual') && !isOvertime(l.date))
        .map((l) => l.date),
    );

    const weekStats = weeks.map((weekStart, w): WeekStat => {
      const inWeek = dates.filter((d) => weekOf.get(d) === w);
      const days = inWeek.filter((d) => workDays.has(d)).length;
      const regular = inWeek.filter((d) => workDays.has(d) && !isOvertime(d)).length;
      const target = Math.max(0, input.targetDaysPerWeek - inWeek.filter((d) => paidLeave.has(d)).length);
      const mark: WeekMark = days >= input.maxDaysPerWeek ? 'high' : regular < target ? 'low' : null;
      return { weekStart, days, target, mark };
    });

    const worked = [...workDays];
    return {
      ...p,
      weeks: weekStats,
      totalDays: worked.length,
      earlyShifts: entries.filter((e) => e.shift === 'early').length,
      weekendDays: worked.filter((d) => countsAsWeekend(specials.get(d), d)).length,
      holidayDays: worked.filter((d) => specials.get(d)?.kind === 'holiday').length,
      overtimeDays: worked.filter(isOvertime).length,
    };
  });

  return { weeks, rows };
}
