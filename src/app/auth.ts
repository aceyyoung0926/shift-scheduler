import type { Staff } from '../domain/types';
import { AppError } from './errors';
import type { Deps } from './ports';

export const SESSION_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Rules-tab key holding the manager's Google email. */
export const ADMIN_EMAIL_RULE = '主管 email';

/** Who is calling, resolved from a valid session. */
export interface Viewer {
  email: string;
  /** Null for the manager, who is not on the roster. */
  staffId: string | null;
  name: string;
  isAdmin: boolean;
}

export interface LoginResult {
  token: string;
  /** Expiry, epoch milliseconds. */
  expiresAt: number;
  viewer: Viewer;
}

/**
 * Resolves an email against the allowlist: the manager email from the Rules
 * tab, or an active row in the Staff tab. Throws NOT_ON_LIST otherwise.
 */
function resolveViewer(deps: Deps, email: string): Viewer {
  const normalized = email.trim().toLowerCase();
  const adminEmail = (deps.repo.getRules()[ADMIN_EMAIL_RULE] ?? '').trim().toLowerCase();
  if (adminEmail && normalized === adminEmail) {
    return { email: normalized, staffId: null, name: '主管', isAdmin: true };
  }

  const today = deps.clock.today();
  const isActive = (s: Staff) => !s.endDate || today <= s.endDate;
  const staff = deps.repo.listStaff().find((s) => s.email && s.email.toLowerCase() === normalized);
  if (!staff || !isActive(staff)) throw new AppError('NOT_ON_LIST', '你不在名單上，請找主管');
  return { email: normalized, staffId: staff.id, name: staff.name, isAdmin: false };
}

/** Exchanges a Google ID token for a 30-day session token. */
export function login(deps: Deps, idToken: string | undefined): LoginResult {
  if (!idToken) throw new AppError('INVALID_ID_TOKEN', 'Missing ID token');
  let identity: { email: string; emailVerified: boolean };
  try {
    identity = deps.identity.verify(idToken);
  } catch {
    throw new AppError('INVALID_ID_TOKEN', 'Google 登入驗證失敗，請再試一次');
  }
  if (!identity.emailVerified) throw new AppError('INVALID_ID_TOKEN', 'Google 帳號 email 未驗證');

  const viewer = resolveViewer(deps, identity.email);
  const expiresAt = deps.clock.now() + SESSION_DAYS * DAY_MS;
  const token = deps.tokens.issue({ sub: viewer.email, exp: expiresAt });
  return { token, expiresAt, viewer };
}

/**
 * Resolves a session token to the current viewer. The allowlist is checked on
 * every call, so removing someone or setting their end date takes effect at once.
 */
export function authenticate(deps: Deps, token: string | undefined): Viewer {
  const claims = token ? deps.tokens.read(token) : null;
  if (!claims || claims.exp <= deps.clock.now()) {
    throw new AppError('UNAUTHENTICATED', '請重新登入');
  }
  return resolveViewer(deps, claims.sub);
}

export function requireAdmin(viewer: Viewer): void {
  if (!viewer.isAdmin) throw new AppError('FORBIDDEN', '只有主管可以執行這個動作');
}
