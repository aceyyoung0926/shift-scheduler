import type {
  IsoDate,
  LeaveRequest,
  Role,
  RosterEntry,
  ShiftCode,
  ShiftUnavailability,
  Staff,
} from '../domain/types';

export type DayType = 'weekday' | 'saturday' | 'sunday';

export interface Headcount {
  min: number;
  ideal: number;
}

/** Required headcount by day type × shift × role (Requirements tab). */
export type Requirements = Record<DayType, Record<ShiftCode, Record<Role, Headcount>>>;

export interface SchedulerRules {
  /** Max working days per Monday–Sunday week (hard). */
  maxDaysPerWeek: number;
  /** Max consecutive working days, across periods (hard). */
  maxConsecutiveDays: number;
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
export interface Flag {
  kind: 'lateThenEarly';
  date: IsoDate;
  staffId: string;
}

export interface ScheduleResult {
  assignments: Assignment[];
  gaps: Gap[];
  flags: Flag[];
  score: { missingTotal: number; lateThenEarly: number };
}

export type HardRule =
  | 'unknownStaff'
  | 'notEmployed'
  | 'shiftNotAllowed'
  | 'onLeave'
  | 'shiftUnavailable'
  | 'twoShiftsInADay'
  | 'tooManyDaysInWeek'
  | 'tooManyConsecutiveDays';

export interface Violation {
  rule: HardRule;
  date: IsoDate;
  staffId: string;
  shift?: ShiftCode;
  message: string;
}
