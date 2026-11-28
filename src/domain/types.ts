/** Calendar date in Asia/Taipei, formatted YYYY-MM-DD. */
export type IsoDate = string;

export type Role = 'pharmacist' | 'assistant';
export type ShiftCode = 'early' | 'late';
export const SHIFT_CODES: readonly ShiftCode[] = ['early', 'late'];

export interface Staff {
  id: string;
  name: string;
  /** One-character alias used in the 6-week grid. */
  shortName: string;
  role: Role;
  /** Shifts this person may work (hard rule). */
  allowedShifts: ShiftCode[];
  email: string;
  startDate: IsoDate | null;
  endDate: IsoDate | null;
}

export type PeriodStatus = 'notOpen' | 'registering' | 'scheduling' | 'published';

export interface Period {
  id: string;
  startDate: IsoDate;
  endDate: IsoDate;
  status: PeriodStatus;
}

export type RosterSource = 'auto' | 'manual' | 'import';

export interface RosterEntry {
  periodId: string;
  date: IsoDate;
  shift: ShiftCode;
  staffId: string;
  source: RosterSource;
}
