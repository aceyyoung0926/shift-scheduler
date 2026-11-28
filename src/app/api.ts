import { AppError, type ErrorCode } from './errors';
import { getWeekRoster } from './getWeekRoster';
import type { Deps } from './ports';

export type ApiResponse<T = unknown> =
  | { ok: true; data: T }
  | { ok: false; error: { code: ErrorCode; message: string } };

type Params = Record<string, string | undefined>;

const actions: Record<string, (deps: Deps, p: Params) => unknown> = {
  weekRoster: (deps, p) => getWeekRoster(deps, { week: p.week || undefined, me: p.me || undefined }),
};

/** Single entry point that doGet/doPost (and the offline demo) dispatch to. */
export function handleRequest(deps: Deps, action: string | undefined, params: Params): ApiResponse {
  try {
    const run = action ? actions[action] : undefined;
    if (!run) throw new AppError('UNKNOWN_ACTION', `Unknown action: ${action ?? '(none)'}`);
    return { ok: true, data: run(deps, params) };
  } catch (err) {
    if (err instanceof AppError) return { ok: false, error: { code: err.code, message: err.message } };
    return { ok: false, error: { code: 'INTERNAL', message: 'Internal error' } };
  }
}
