import type { IsoDate, LeaveRequest, Period, RosterEntry, ShiftUnavailability, Staff } from '../domain/types';

/** The only way the application touches stored data. */
export interface Repository {
  listStaff(): Staff[];
  listPeriods(): Period[];
  /** Roster entries with from <= date <= to (inclusive). */
  listRoster(from: IsoDate, to: IsoDate): RosterEntry[];
  /** Leave requests (any status) with from <= date <= to (inclusive). */
  listLeaves(from: IsoDate, to: IsoDate): LeaveRequest[];
  /** "Not this shift" constraints with from <= date <= to (inclusive). */
  listUnavailability(from: IsoDate, to: IsoDate): ShiftUnavailability[];
  /** Rules tab as name -> value (raw text). */
  getRules(): Record<string, string>;

  /** Inserts or replaces the period with the same id. */
  savePeriod(period: Period): void;
  /** Replaces every roster entry of the period with `entries`. */
  replacePeriodRoster(periodId: string, entries: RosterEntry[]): void;
  /** Replaces every leave request of the period with `leaves`. */
  replacePeriodLeaves(periodId: string, leaves: LeaveRequest[]): void;
  /** Replaces every "not this shift" constraint of the period. */
  replacePeriodUnavailability(periodId: string, items: ShiftUnavailability[]): void;
  addLeaves(leaves: LeaveRequest[]): void;
  /** Overwrites the leave requests with the same ids. */
  updateLeaves(leaves: LeaveRequest[]): void;
  appendAudits(entries: AuditEntry[]): void;
  /** Runs `fn` while holding the store-wide write lock. */
  runExclusive<T>(fn: () => T): T;
}

/** One row of the audit trail: who did what, when. */
export interface AuditEntry {
  /** ISO 8601 time. */
  at: string;
  /** Email of the person who acted. */
  actor: string;
  action: string;
  target: string;
  detail: string;
}

export interface Clock {
  /** Today's date in the pharmacy's timezone (Asia/Taipei). */
  today(): IsoDate;
  /** Current instant, epoch milliseconds. */
  now(): number;
}

/** Verifies a Google ID token and returns who it belongs to. Throws if invalid. */
export interface IdentityVerifier {
  verify(idToken: string): { email: string; emailVerified: boolean };
}

export interface SessionClaims {
  /** Lower-cased Google email. */
  sub: string;
  /** Expiry, epoch milliseconds. */
  exp: number;
}

/** Issues and reads tamper-proof session tokens. read() returns null if forged or malformed. */
export interface TokenService {
  issue(claims: SessionClaims): string;
  read(token: string): SessionClaims | null;
}

export interface Deps {
  repo: Repository;
  clock: Clock;
  identity: IdentityVerifier;
  tokens: TokenService;
}
