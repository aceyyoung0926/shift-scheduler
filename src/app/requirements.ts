import type { Role, ShiftCode } from '../domain/types';
import { baseNeedOn, WEEKDAY_NAMES } from '../scheduler/days';
import type { DayRequirement, DayType, Requirements, RequirementDay, WeekdayName } from '../scheduler/types';
import type { Repository, RequirementRow } from './ports';

// Headcounts per day × shift × role live in the Requirements tab (日別 / 班別 / 職務 / 最少 / 理想).
// 日別 is 週一 … 週日 (one row set per day of the week, owner 2026-12-21) or the older 平日, which
// still covers any Monday–Friday slot without its own row. These defaults are used for any slot the
// tab does not have; setupSheets writes them into an empty tab.

const DAY = (early: [number, number, number, number], late: [number, number, number, number]): DayRequirement => ({
  early: { pharmacist: { min: early[0], ideal: early[1] }, assistant: { min: early[2], ideal: early[3] } },
  late: { pharmacist: { min: late[0], ideal: late[1] }, assistant: { min: late[2], ideal: late[3] } },
});

/**
 * The owner's numbers (2026-12-21), total people Monday → Sunday, one pharmacist on every shift:
 * early min 4,4,4,4,4,3,3 / ideal 5,4,4,4,4,4,3; late min 3 every day / ideal 4,3,3,3,3,3,3.
 * `weekday` = Tuesday–Friday; Monday has its own early / late ideal.
 */
export const DEFAULT_REQUIREMENTS: Requirements = {
  weekday: DAY([1, 1, 3, 3], [1, 1, 2, 2]),
  saturday: DAY([1, 1, 2, 3], [1, 1, 2, 2]),
  sunday: DAY([1, 1, 2, 2], [1, 1, 2, 2]),
  days: { monday: DAY([1, 1, 3, 4], [1, 1, 2, 3]) },
};

/** 日別 of the seven rows sets, Monday first (週六 / 週日 are the day types). */
export const WEEK_DAYS: readonly (WeekdayName | 'saturday' | 'sunday')[] = [...WEEKDAY_NAMES, 'saturday', 'sunday'];
const SHIFTS: readonly ShiftCode[] = ['early', 'late'];
const ROLES: readonly Role[] = ['pharmacist', 'assistant'];

/** Any date that falls on the given day of the week (2027-01-11 is a Monday). */
const SAMPLE_DATE: Record<(typeof WEEK_DAYS)[number], string> = {
  monday: '2027-01-11', tuesday: '2027-01-12', wednesday: '2027-01-13', thursday: '2027-01-14',
  friday: '2027-01-15', saturday: '2027-01-16', sunday: '2027-01-17',
};

/** Every slot of the week (週一 … 週日 × 班別 × 職務) with its effective headcount, in the order setupSheets writes them. */
export function weekRequirementRows(requirements: Requirements = DEFAULT_REQUIREMENTS): RequirementRow[] {
  return WEEK_DAYS.flatMap((dayType) =>
    SHIFTS.flatMap((shift) => ROLES.map((role) => ({ dayType, shift, role, ...baseNeedOn(requirements, SAMPLE_DATE[dayType], shift, role) }))),
  );
}

/** Every row of the defaults, in the order setupSheets writes them (seven days, no 平日). */
export function defaultRequirementRows(): RequirementRow[] {
  return weekRequirementRows(DEFAULT_REQUIREMENTS);
}

/**
 * Rows setupSheets appends to an existing tab so that each of the seven days has its own rows: one per
 * missing 週一…週日 × 班別 × 職務 slot, holding the value that slot has today (from 平日 / 週六 / 週日 or the
 * defaults), so appending changes no headcount. `present` = the slots the tab already names (valid or not).
 */
export function missingWeekRows(
  current: Requirements,
  present: readonly Pick<RequirementRow, 'dayType' | 'shift' | 'role'>[],
): RequirementRow[] {
  const has = new Set(present.map((r) => `${r.dayType}|${r.shift}|${r.role}`));
  return weekRequirementRows(current).filter((r) => !has.has(`${r.dayType}|${r.shift}|${r.role}`));
}

function isWeekdayName(d: RequirementDay): d is WeekdayName {
  return (WEEKDAY_NAMES as readonly string[]).includes(d);
}

/**
 * Requirements tab merged over the defaults; a bad row (ideal below min) keeps min as ideal. A 週一…週五 row
 * wins over 平日 for its day whatever the row order; within one 日別 the later row wins.
 */
export function loadRequirements(repo: Repository): Requirements {
  const out = JSON.parse(JSON.stringify(DEFAULT_REQUIREMENTS)) as Requirements;
  const rows = repo.listRequirements();
  // A sheet written before the per-day rows has only 平日: its numbers then cover every Monday–Friday,
  // so the defaults' own Monday must not shadow them. Default per-day slots stay only where 平日 is silent.
  for (const r of rows) {
    if (r.dayType !== 'weekday') continue;
    for (const name of WEEKDAY_NAMES) delete out.days?.[name]?.[r.shift]?.[r.role];
  }
  for (const r of rows) {
    const min = Math.max(0, Math.round(r.min));
    const need = { min, ideal: Math.max(min, Math.round(r.ideal)) };
    if (isWeekdayName(r.dayType)) {
      const days = (out.days ??= {});
      const day = (days[r.dayType] ??= {});
      (day[r.shift] ??= {})[r.role] = need;
    } else {
      out[r.dayType as DayType][r.shift][r.role] = need;
    }
  }
  return out;
}
