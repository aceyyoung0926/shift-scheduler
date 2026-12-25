import { titleNames, type TitleNames } from './titleNames';
import type { Staff } from '../domain/types';
import { AppError } from './errors';
import type { Deps } from './ports';

export const SESSION_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Rules-tab key holding the 店長's (store manager's) Google email. */
export const MANAGER_EMAIL_RULE = '店長 email';
/**
 * Rules-tab key holding the 主管's (owner's) Google email. In v1 this same key
 * held the 店長's email: while no 店長 email row exists it still means the 店長.
 */
export const OWNER_EMAIL_RULE = '主管 email';

/** Who is calling, resolved from a valid session. */
export interface Viewer {
  email: string;
  /**
   * The viewer's own Staff row. The 店長 account gets the Rules 店長本人 row
   * (if set and active), so the 店長 can file their own leave and forms too.
   * Null for the 主管, who is not on the roster.
   */
  staffId: string | null;
  name: string;
  /** Can open the 店長's pages: the 店長, and the 主管 (view only). */
  isAdmin: boolean;
  /** The 主管: sees the 店長's pages but may not change anything there. */
  isOwner: boolean;
  /**
   * Set when the viewer may decide punch-clock phone approvals (手機核准): the
   * approver id sent as `decidedBy` (the 店長's Staff id, or Rules 主管打卡 id
   * for the 主管). Only for people listed in Rules 手機核准人.
   */
  approverId?: string;
  /** A colleague with 預存時數 enabled (set only when true). */
  timeBank?: true;
  /** Names the pages show instead of 店長 / 主管 (blank = keep the title). */
  titles?: TitleNames;
  /** Set only while the 主管 is acting as this person (模擬使用者): the real signed-in person's name. */
  actingAs?: { realName: string };
}

/** Rules key listing who may decide phone approvals (ids, comma separated). */
export const APPROVERS_RULE = '手機核准人（Staff id，逗號分隔）';
/** Rules key holding the 主管's approver id (the 主管 is not a Staff row). */
export const OWNER_APPROVER_RULE = '主管打卡 id';

/** `{ approverId }` when `id` is on the Rules approver list, else nothing. */
function approverOf(rules: Record<string, string>, id: string | undefined): { approverId?: string } {
  const who = (id ?? '').trim();
  const listed = (rules[APPROVERS_RULE] ?? '').split(/[,，、;\s]+/).map((s) => s.trim()).filter(Boolean);
  return who && listed.includes(who) ? { approverId: who } : {};
}

/** The 店長 and 主管 emails from the Rules tab, lower-cased ('' when unset). */
export function accountEmails(rules: Record<string, string>): { manager: string; owner: string } {
  const clean = (v: string | undefined) => (v ?? '').trim().toLowerCase();
  if (MANAGER_EMAIL_RULE in rules) return { manager: clean(rules[MANAGER_EMAIL_RULE]), owner: clean(rules[OWNER_EMAIL_RULE]) };
  // v1 Rules tab: the old row name still means the 店長, and there is no 主管 account yet.
  return { manager: clean(rules[OWNER_EMAIL_RULE]), owner: '' };
}

/**
 * Where manager-addressed notices go: the 店長 and the 主管 emails from the
 * Rules tab, lower-cased, blanks skipped, the same address only once.
 */
export function managerNoticeEmails(rules: Record<string, string>): string[] {
  const { manager, owner } = accountEmails(rules);
  return [...new Set([manager, owner].filter(Boolean))];
}

export interface LoginResult {
  token: string;
  /** Expiry, epoch milliseconds. */
  expiresAt: number;
  viewer: Viewer;
}

/**
 * Resolves an email against the allowlist: the 店長 or 主管 email from the
 * Rules tab, or an active row in the Staff tab. Throws NOT_ON_LIST otherwise.
 */
function resolveViewer(deps: Deps, email: string): Viewer {
  return { ...resolveAccount(deps, email), titles: titleNames(deps.repo) };
}

/** The Viewer of one Staff row (a colleague). */
export function viewerForStaff(staff: Staff): Omit<Viewer, 'titles'> {
  return {
    email: staff.email.trim().toLowerCase(),
    staffId: staff.id,
    name: staff.name,
    isAdmin: false,
    isOwner: false,
    ...(staff.timeBank ? { timeBank: true as const } : {}),
  };
}

/** The Viewer of the 店長 account (with the 店長本人 Staff row when set and active). */
export function managerViewer(deps: Deps): Omit<Viewer, 'titles'> | null {
  const rules = deps.repo.getRules();
  const { manager } = accountEmails(rules);
  if (!manager) return null;
  return resolveAccount(deps, manager);
}

function resolveAccount(deps: Deps, email: string): Omit<Viewer, 'titles'> {
  const normalized = email.trim().toLowerCase();
  const rules = deps.repo.getRules();
  const { manager, owner } = accountEmails(rules);
  const today = deps.clock.today();
  const isActive = (s: Staff) => !s.endDate || today <= s.endDate;
  if (manager && normalized === manager) {
    const selfId = (rules['店長本人（Staff id）'] ?? '').trim();
    const self = selfId ? deps.repo.listStaff().find((s) => s.id === selfId && isActive(s)) : undefined;
    return {
      email: normalized,
      staffId: self?.id ?? null,
      name: '店長',
      isAdmin: true,
      isOwner: false,
      ...approverOf(rules, self?.id),
      ...(self?.timeBank ? { timeBank: true as const } : {}),
    };
  }
  if (owner && normalized === owner) {
    return { email: normalized, staffId: null, name: '主管', isAdmin: true, isOwner: true, ...approverOf(rules, rules[OWNER_APPROVER_RULE]) };
  }

  const staff = deps.repo.listStaff().find((s) => s.email && s.email.toLowerCase() === normalized);
  if (!staff || !isActive(staff)) throw new AppError('NOT_ON_LIST', '你不在名單上，請找店長');
  return viewerForStaff(staff);
}

/** The titles-bearing viewer for an already-resolved account (used by 模擬使用者). */
export function withTitles(deps: Deps, account: Omit<Viewer, 'titles'>): Viewer {
  return { ...account, titles: titleNames(deps.repo) };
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

/** The 店長's pages, read only: the 店長 and the 主管. */
export function requireAdmin(viewer: Viewer): void {
  if (!viewer.isAdmin) throw new AppError('FORBIDDEN', '只有店長或主管可以執行這個動作');
}

/** Changes on the 店長's pages (manual roster edit, leave, 預存時數, 代填): the 店長 and the 主管. */
export function requireManager(viewer: Viewer): void {
  requireAdmin(viewer);
}

/** Auto-scheduling (also re-running it) and publishing a roster: the 主管 only; the 店長 is refused. */
export function requireScheduler(viewer: Viewer): void {
  requireAdmin(viewer);
  if (!viewer.isOwner) throw new AppError('FORBIDDEN', '自動排班與發佈班表只有主管可以執行');
}

/** The 主管's own pages (主管不在, 匯入班表, …): the 主管 only. */
export function requireOwner(viewer: Viewer): void {
  if (!viewer.isOwner) throw new AppError('FORBIDDEN', '只有主管可以執行這個動作');
}
