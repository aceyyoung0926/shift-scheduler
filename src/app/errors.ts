export type ErrorCode =
  | 'INVALID_DATE'
  | 'NOT_FOUND'
  /** Request data failed validation; message says what is wrong. */
  | 'INVALID_INPUT'
  | 'UNKNOWN_ACTION'
  /** The Google ID token could not be verified. */
  | 'INVALID_ID_TOKEN'
  /** No session, or it is forged or expired: sign in again. */
  | 'UNAUTHENTICATED'
  /** Signed in with Google, but not (or no longer) on the staff list. */
  | 'NOT_ON_LIST'
  /** Signed in, but this action needs the manager. */
  | 'FORBIDDEN'
  /** Outside the registration window. */
  | 'CLOSED'
  /** The daily leave cap for the role is reached. */
  | 'FULL'
  /** The same thing was already done (e.g. leave already registered that day). */
  | 'ALREADY'
  | 'INTERNAL';

/** An expected failure that is safe to show to the caller. */
export class AppError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'AppError';
  }
}
