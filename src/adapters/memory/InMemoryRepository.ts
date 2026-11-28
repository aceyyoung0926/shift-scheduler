import type { Clock, Repository } from '../../app/ports';
import type { IsoDate, Period, RosterEntry, Staff } from '../../domain/types';

export interface MemoryData {
  staff: Staff[];
  periods: Period[];
  roster: RosterEntry[];
}

/** Repository backed by plain arrays: used by tests and the offline demo. */
export class InMemoryRepository implements Repository {
  constructor(private readonly data: MemoryData) {}

  listStaff(): Staff[] {
    return [...this.data.staff];
  }

  listPeriods(): Period[] {
    return [...this.data.periods];
  }

  listRoster(from: IsoDate, to: IsoDate): RosterEntry[] {
    return this.data.roster.filter((e) => e.date >= from && e.date <= to);
  }
}

export class FixedClock implements Clock {
  constructor(private date: IsoDate) {}
  today(): IsoDate {
    return this.date;
  }
  set(date: IsoDate): void {
    this.date = date;
  }
}
