import type { IsoDate, Period, RosterEntry, Staff } from '../domain/types';

/** The only way the application touches stored data. */
export interface Repository {
  listStaff(): Staff[];
  listPeriods(): Period[];
  /** Roster entries with from <= date <= to (inclusive). */
  listRoster(from: IsoDate, to: IsoDate): RosterEntry[];
  /** Rules tab as name -> value (raw text). */
  getRules(): Record<string, string>;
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
