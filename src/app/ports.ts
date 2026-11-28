import type { IsoDate, Period, RosterEntry, Staff } from '../domain/types';

/** The only way the application touches stored data. */
export interface Repository {
  listStaff(): Staff[];
  listPeriods(): Period[];
  /** Roster entries with from <= date <= to (inclusive). */
  listRoster(from: IsoDate, to: IsoDate): RosterEntry[];
}

export interface Clock {
  /** Today's date in the pharmacy's timezone (Asia/Taipei). */
  today(): IsoDate;
}

export interface Deps {
  repo: Repository;
  clock: Clock;
}
