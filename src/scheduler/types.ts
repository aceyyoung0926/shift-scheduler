import type {
  IsoDate,
  LeaveRequest,
  Role,
  RosterEntry,
  ShiftCode,
  ShiftUnavailability,
  SpecialDay,
  Staff,
} from '../domain/types';

export type DayType = 'weekday' | 'saturday' | 'sunday';

/** Monday–Friday, each of which may have its own rows (週一…週五) that replace the 平日 ones (owner 2026-12-21). */
export type WeekdayName = 'monday' | 'tuesday' | 'wednesday' | 'thursday' | 'friday';

/** 日別 of one Requirements row: the old three day types, or one Monday–Friday name (週六 / 週日 are the day types). */
export type RequirementDay = DayType | WeekdayName;

export interface Headcount {
  min: number;
  ideal: number;
}

/** Headcount of one day by shift × role. */
export type DayRequirement = Record<ShiftCode, Record<Role, Headcount>>;

/**
 * Required headcount by day × shift × role (Requirements tab). `weekday` covers Monday–Friday; `days` holds a
 * slot of one Monday–Friday that has its own row and wins over `weekday` (absent = all five days alike).
 * Read a date's headcount with `baseNeedOn` (days.ts), never by indexing.
 */
export type Requirements = Record<DayType, DayRequirement> & {
  days?: Partial<Record<WeekdayName, Partial<Record<ShiftCode, Partial<Record<Role, Headcount>>>>>>;
};

export interface SchedulerRules {
  /** Max working days per Monday–Sunday week (hard). */
  maxDaysPerWeek: number;
  /** Max consecutive working days, across periods (hard). */
  maxConsecutiveDays: number;
  /** Target working days per week, before subtracting 特休/年假 (soft). */
  targetDaysPerWeek: number;
  /** Most people (藥師 + 助理, sign-ups included) on one late shift (hard in the scheduler, a violation when broken); absent = no ceiling. */
  lateShiftCap?: number;
  /** 週末早班人數上限: most people (sign-ups included) on a Saturday / Sunday early shift (hard); absent = none. */
  weekendEarlyCap?: number;
  /** 週末晚班人數上限: replaces `lateShiftCap` on a Saturday / Sunday late shift (hard); absent = `lateShiftCap` applies. */
  weekendLateCap?: number;
  /**
   * 每期上班天數 for this period (already scaled to its length): each person works exactly this many regular
   * (non-overtime-day) days less all their leave days (and 2 for 初一／初二). Hard: never more (the scheduler), and the checker reports
   * more or fewer. Absent = no per-period rule. 加班 days are on top and never count.
   */
  periodDays?: number;
  /** Do 指定休假 days lower the 每期上班天數 target too? Absent = yes (every leave day counts); false = only 特休／年假. */
  periodDeductDesignated?: boolean;
  /**
   * Fewest regular days in a week (soft, with the week limit as the top of the band): a week may run from
   * target − (targetDaysPerWeek − minDaysPerWeek) up to the limit; the period total is what is hard. Absent = no band.
   */
  minDaysPerWeek?: number;
}

export interface SchedulerInput {
  /** First day of the period (a Monday). */
  startDate: IsoDate;
  days: number;
  staff: Staff[];
  requirements: Requirements;
  /** Leave in this period; only effective statuses keep someone off. */
  leaves: LeaveRequest[];
  unavailability: ShiftUnavailability[];
  rules: SchedulerRules;
  /** Actual roster of the days just before the period (at least the last 6). */
  history: Pick<RosterEntry, 'date' | 'shift' | 'staffId'>[];
  /** Seed for tie-breaking; the same input and seed give the same roster. */
  seed?: number;
  /** Holidays, early-only days and overtime days in the period. */
  specialDays?: SpecialDay[];
  /** Active overtime sign-ups: the only people placed on overtime days. */
  overtime?: Assignment[];
  /**
   * Regular cells the 主管／店長 set by hand (Roster 來源 = 手動, drag-and-drop included): placed first and never
   * moved or removed; they count toward every per-person and per-shift number like any other day (owner 2026-12-21).
   */
  fixed?: Assignment[];
  /**
   * 藥師排班 / 助理排班 (owner 2026-12-21): only this role's people are planned; every cell of the other role is
   * passed in `fixed` and stays exactly where it is (it still counts toward the shift's total-people caps and
   * toward each person's week / streak / period numbers). Absent = both roles (the whole period at once).
   */
  scope?: Role;
}

export interface Assignment {
  date: IsoDate;
  shift: ShiftCode;
  staffId: string;
}

/** A shift that could not reach its minimum headcount for a role. */
export interface Gap {
  date: IsoDate;
  shift: ShiftCode;
  role: Role;
  missing: number;
}

/** A soft-rule compromise worth showing in the preview. */
export type Flag =
  | { kind: 'lateThenEarly'; date: IsoDate; staffId: string }
  /** Works a different number of days than the week's target. */
  | { kind: 'weekDays'; weekStart: IsoDate; staffId: string; days: number; target: number };

/**
 * Soft-rule score, compared in this order (lower is better): an earlier entry
 * always outweighs every later one.
 */
export interface Score {
  /** 0. Sum over people of |regular days worked − 每期上班天數 target|; ranks above the minimum headcount. */
  totalDeviation: number;
  /** 1. People missing below each shift's minimum. */
  missingTotal: number;
  /** 2. Person-weeks below the flexible weekly band (target − slack), in days short. */
  weekOutOfBand: number;
  /** 3. Sum over people and weeks of |days worked − target| (high cost: right after the headcount, owner 2026-12-21). */
  weekDeviation: number;
  /** 4. Late shift followed by an early shift the next day. */
  lateThenEarly: number;
  /** 4. People missing below each shift's ideal headcount. */
  idealShortfall: number;
  /** 5. Weekend-day spread within each role (sum of squared deviations ×100, rounded). */
  weekendSpread: number;
  /** 6. Early/late imbalance of people who can work both (sum of squared differences). */
  shiftBalance: number;
}

export const SCORE_ORDER: readonly (keyof Score)[] = [
  'totalDeviation',
  'missingTotal',
  'weekOutOfBand',
  // Owner 2026-12-21 (second call): 晚接早 stays soft but comes before the exact week, so a 4- or 6-day week
  // (inside the band, period total unchanged) is the price of avoiding a late shift followed by an early one.
  'lateThenEarly',
  // Every person works exactly the week's target (5, lowered by 特休／年假／國定假日) unless the minimum headcount,
  // a hard rule or 晚接早 needs a 4- or 6-day week; it outranks every comfort rule below.
  'weekDeviation',
  'idealShortfall',
  'weekendSpread',
  'shiftBalance',
];

export interface ScheduleResult {
  assignments: Assignment[];
  gaps: Gap[];
  flags: Flag[];
  score: Score;
}

export type HardRule =
  | 'unknownStaff'
  | 'notEmployed'
  | 'shiftNotAllowed'
  | 'onLeave'
  | 'shiftUnavailable'
  | 'twoShiftsInADay'
  | 'tooManyDaysInWeek'
  | 'tooManyConsecutiveDays'
  /** The late shift of an early-only day. */
  | 'shiftClosed'
  /** An overtime-day shift the person did not sign up for. */
  | 'notSignedUp'
  /** More people on one late shift than the 晚班人數上限 (a day-level finding: staffId is empty). */
  | 'lateOverCap'
  /** More people on a Saturday / Sunday shift than the 週末早／晚班人數上限 (day-level, staffId is empty). */
  | 'weekendOverCap'
  /** More regular days in a week with overtime days (國定假日) than 每週上班目標 less those days (reported on the day that goes over). */
  | 'holidayWeekOver'
  /** More regular days than the person's 每期上班天數 target (reported on the day that goes over). */
  | 'periodDaysOver'
  /** Fewer regular days than the target (a person-level finding: dated the last day of the period). */
  | 'periodDaysUnder'
  /** Fewer regular days in a week than the flexible lower bound (dated the last day of that week). */
  | 'weekDaysUnder'
  /**
   * More people of a role on a shift than a special day allows (國定假日 / 只開早班: the minimum and no more, the
   * scheduler's `need().cap`); a day-level finding (staffId empty). The late shift of an early-only day is
   * `shiftClosed` per person instead, and overtime days are sign-up only (`notSignedUp`).
   */
  | 'roleOverCap';

export interface Violation {
  rule: HardRule;
  date: IsoDate;
  staffId: string;
  shift?: ShiftCode;
  /** The role a day-level finding is about (roleOverCap); person-level findings take the person's role. */
  role?: Role;
  message: string;
}
