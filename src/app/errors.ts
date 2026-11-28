export type ErrorCode = 'INVALID_DATE' | 'UNKNOWN_ACTION' | 'INTERNAL';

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
