import { authenticate, login, requireAdmin, type Viewer } from './auth';
import { AppError, type ErrorCode } from './errors';
import { getPeriodGrid } from './getPeriodGrid';
import { getWeekRoster } from './getWeekRoster';
import { importPeriod, type ImportPayload } from './importPeriod';
import { cancelLeave, cancelLeaves, getDayRegistrations, getRegistration, registerLeave, registerLeaves } from './leave';
import type { Deps } from './ports';

export type ApiResponse<T = unknown> =
  | { ok: true; data: T }
  | { ok: false; error: { code: ErrorCode; message: string } };

/** A request as sent by the PWA: action name, session token, and parameters. */
export interface ApiRequest {
  action?: string;
  token?: string;
  [param: string]: string | undefined;
}

type Handler = (deps: Deps, viewer: Viewer, req: ApiRequest) => unknown;

/** Actions any signed-in person may call. */
const staffActions: Record<string, Handler> = {
  me: (_deps, viewer) => viewer,
  weekRoster: (deps, viewer, req) =>
    getWeekRoster(deps, { week: req.week || undefined, me: viewer.staffId ?? undefined }),
  periodGrid: (deps, viewer, req) => getPeriodGrid(deps, viewer, { periodId: req.periodId || undefined }),
  registration: (deps, viewer) => getRegistration(deps, viewer),
  dayRegistrations: (deps, viewer, req) => getDayRegistrations(deps, viewer, req.date),
  registerLeave: (deps, viewer, req) => registerLeave(deps, viewer, req.date),
  // dates: comma-separated YYYY-MM-DD list.
  registerLeaves: (deps, viewer, req) =>
    registerLeaves(deps, viewer, (req.dates ?? '').split(',').map((d) => d.trim()).filter(Boolean)),
  cancelLeave: (deps, viewer, req) => cancelLeave(deps, viewer, req.leaveId),
  // leaveIds: comma-separated leave ids.
  cancelLeaves: (deps, viewer, req) =>
    cancelLeaves(deps, viewer, (req.leaveIds ?? '').split(',').map((d) => d.trim()).filter(Boolean)),
};

/** Actions only the manager may call. */
const adminActions: Record<string, Handler> = {
  // Full staff list including emails: manager only.
  adminListStaff: (deps) => deps.repo.listStaff(),
  // payload: JSON-encoded ImportPayload; dryRun: "false" to write, anything else previews.
  adminImportPeriod: (deps, _viewer, req) =>
    importPeriod(deps, parsePayload<ImportPayload>(req.payload), req.dryRun !== 'false'),
};

function parsePayload<T>(raw: string | undefined): T {
  try {
    const value = JSON.parse(raw ?? '');
    if (value && typeof value === 'object') return value as T;
  } catch {
    // fall through
  }
  throw new AppError('INVALID_INPUT', 'payload 不是有效的 JSON');
}

/** Single entry point that doPost (and the offline demo) dispatch to. */
export function handleRequest(deps: Deps, req: ApiRequest): ApiResponse {
  try {
    const { action } = req;
    if (action === 'login') return { ok: true, data: login(deps, req.idToken) };

    const staffHandler = action ? staffActions[action] : undefined;
    const adminHandler = action ? adminActions[action] : undefined;
    if (!staffHandler && !adminHandler) {
      throw new AppError('UNKNOWN_ACTION', `Unknown action: ${action ?? '(none)'}`);
    }

    const viewer = authenticate(deps, req.token);
    if (adminHandler) {
      requireAdmin(viewer);
      return { ok: true, data: adminHandler(deps, viewer, req) };
    }
    return { ok: true, data: staffHandler!(deps, viewer, req) };
  } catch (err) {
    if (err instanceof AppError) return { ok: false, error: { code: err.code, message: err.message } };
    return { ok: false, error: { code: 'INTERNAL', message: 'Internal error' } };
  }
}
