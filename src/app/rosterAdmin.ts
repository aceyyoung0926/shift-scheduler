import { addDays, isIsoDate } from '../domain/dates';
import { currentWeekNotes, explainWeekDeviations, type WeekNote } from '../scheduler/weekNotes';
import { isRegular, isRostered, type IsoDate, type Period, type PeriodStatus, type Role, type RosterEntry, type RosterWeekNote, type ShiftCode, type Staff } from '../domain/types';
import type { ImproveOptions } from '../scheduler/improve';
import { reviewRoster } from '../scheduler/review';
import { checkRoster, newViolations, violationKey } from '../scheduler/checker';
import { scheduleBestOf } from '../scheduler/schedule';
import type { Flag, Gap, SchedulerInput, Score, Violation } from '../scheduler/types';
import { accountEmails, type Viewer } from './auth';
import { titleNames } from './titleNames';
import { AppError } from './errors';
import { buildPeriodGrid, summary, type GridCell, type PeriodGrid } from './getPeriodGrid';
import { managedWindow, windowsAround, type RegistrationWindow } from './leave';
import { deliver, isDryRun, publishNotices } from './notify';
import { activeOvertime } from './overtime';
import type { AuditEntry, Deps } from './ports';
import { loadRequirements } from './requirements';
import { SNAPSHOT_KEEP, SNAPSHOT_MAX_CHARS, encodeSnapshot } from './rosterSnapshot';
import { PUBLISH_ACTION, autoPublishedSince, rolesNotPlannedSince } from './rosterAudit';
import { autoPublishOn, lateShiftCap, loadRules, periodDeductsDesignated, showWeekNotes, periodWorkDays, weekendShiftCaps, weekMinDays } from './rules';

// The manager's roster flow: auto-schedule → preview → manual edits → publish.
// A period's draft is simply its Roster rows while the period is not
// published; colleagues only ever read published periods. After publishing,
// the manager edits the same rows directly (same audit trail and warnings).

/** Scheduler budget per run: well inside Apps Script's 6-minute limit, short enough to wait for on a phone. */
export const AUTO_TIME_LIMIT_MS = 60_000;
/** Seeds a 藥師排班 / 助理排班 run tries (best score kept). */
const SCOPE_TRIES = 4;
/** Days of the previous roster fed to the scheduler (week and streak limits look back up to 6). */
const HISTORY_DAYS = 14;

const DAY_MS = 86_400_000;
const isoSeconds = (ms: number) => new Date(ms).toISOString().slice(0, 19) + 'Z';
const SHIFT_NAME: Record<ShiftCode, string> = { early: '早班', late: '晚班' };

export interface DraftStaff {
  id: string;
  name: string;
  role: Role;
  allowedShifts: ShiftCode[];
  /** 預存時數 enabled: the 店長 may add 補班 days for this person. */
  timeBank: boolean;
}

export interface DraftView {
  period: Period;
  /** False until the period has a Periods row (nothing scheduled yet). */
  exists: boolean;
  /** Registration state of the period and its due publish time. */
  window: Pick<RegistrationWindow, 'state' | 'closesAt' | 'publishesAt'>;
  /** Periods the manager can switch to (previous, current, next…). */
  periods: { id: string; startDate: IsoDate; endDate: IsoDate }[];
  grid: PeriodGrid;
  gaps: Gap[];
  flags: Flag[];
  violations: Violation[];
  score: Score;
  /** Leave still waiting for a decision: the scheduler does not treat it as leave. */
  pendingLeaves: number;
  staff: DraftStaff[];
  /**
   * Everything the checker needs (emails removed), so the page can re-run the review, the statistics and the
   * headcounts on its own staged (not yet saved) changes without asking the server.
   */
  checkInput: SchedulerInput;
  /**
   * 每人每週天數偏離目標的說明 (主管／店長 only, like the whole draft): one line per person-week off its target, the
   * reason the last 自動排班 stored (RosterNotes tab), or 「手動調整」 for a deviation a hand change made later.
   */
  weekNotes: (WeekNote & { name: string })[];
  /** The RosterNotes rows as stored (the page recomputes `weekNotes` from them on staged changes). */
  savedWeekNotes: RosterWeekNote[];
  /** Rules 顯示偏離說明 = 是: the page, print and images show `weekNotes` (default 否 = hidden; owner 2026-12-21). */
  showWeekNotes: boolean;
  /** What 「退回上一個版本」 would go back to (null: nothing to go back to, or the period is published). */
  undo: UndoInfo | null;
  /** 預定公佈 by itself (absent from an older server). */
  autoPublish?: AutoPublishState;
  /** People who would be emailed if this were published now (0 = 寄送 Email 通知 is off, or nobody to tell). Absent from an older server. */
  publishMails?: number;
  /** 自動排班 only: 年假 that could not be placed in full, or manual 年假 over the person's remaining days. */
}

export interface AutoPublishState {
  /** Rules 到時自動公佈. */
  on: boolean;
  /** The system published it once and the status was put back by hand: it does not do so again. */
  done: boolean;
  /** 登記 has closed and these roles were not planned again since (drafts with a roster only). */
  notReplanned: Role[];
}

/** The newest snapshot of a draft: 退回 puts back the draft as it was right before `action` at `at`. */
export interface UndoInfo {
  /** ISO 8601 (with milliseconds): also names the snapshot, so a 退回 never takes a newer one by surprise. */
  at: string;
  /** 自動排班 / 重新自動排班 / 手動調整 / 拖曳後儲存. */
  action: string;
  /** Name of who did it (their email when not on the staff list). */
  by: string;
  /** Snapshots left, this one included (how many times 退回 can be pressed in a row). */
  count: number;
}

export interface EditInput {
  periodId?: string;
  date?: string;
  shift?: string;
  /** Who leaves the slot (omit to add someone). */
  from?: string;
  /** Who takes the slot (omit to remove someone). */
  to?: string;
  /** "yes": add `to` as 補班 (預存時數), not counted as a working day. */
  makeup?: string;
}

export interface EditResult {
  /** Hard-rule violations this edit introduced (saved anyway). */
  warnings: Violation[];
  draft: DraftView;
}

export interface PublishResult {
  publishedAt: string;
  dryRun: boolean;
  /** One line per email sent (or that would be, in a dry run). */
  sent: string[];
  deferred: string[];
}

interface Target {
  period: Period;
  exists: boolean;
  window: RegistrationWindow;
}

function target(deps: Deps, periodId: string | undefined): Target {
  const window = managedWindow(deps, periodId);
  const existing = deps.repo.listPeriods().find((p) => p.id === window.periodId);
  const status: PeriodStatus = window.state === 'before' ? 'notOpen' : window.state === 'open' ? 'registering' : 'scheduling';
  return {
    period: existing ?? { id: window.periodId, startDate: window.startDate, endDate: window.endDate, status },
    exists: !!existing,
    window,
  };
}

/** The period the 主管's pages work on (default: the one being registered for / scheduled), as stored or as it would be created. */
export function managedPeriod(deps: Deps, periodId: string | undefined): Period {
  return target(deps, periodId).period;
}

const dayCount = (p: Period) => Math.round((Date.parse(p.endDate) - Date.parse(p.startDate)) / DAY_MS) + 1;

/** Everything the scheduler and the checker need about one period, read from the store. */
export function buildSchedulerInput(deps: Deps, period: Period, seed = 1): SchedulerInput {
  const rules = loadRules(deps.repo);
  const { startDate, endDate } = period;
  // 參與排班 = 否 accounts never reach the scheduler: not as staff, nor through their leave, history or sign-ups.
  const staff = deps.repo
    .listStaff()
    .filter((s) => isRostered(s) && (!s.startDate || s.startDate <= endDate) && (!s.endDate || s.endDate >= startDate));
  const ids = new Set(staff.map((s) => s.id));
  return {
    startDate,
    days: dayCount(period),
    staff,
    requirements: loadRequirements(deps.repo),
    leaves: deps.repo.listLeaves(startDate, endDate).filter((l) => l.periodId === period.id && ids.has(l.staffId)),
    unavailability: deps.repo.listUnavailability(startDate, endDate).filter((u) => u.periodId === period.id && ids.has(u.staffId)),
    rules: {
      maxDaysPerWeek: rules.num('每週上班上限'),
      maxConsecutiveDays: rules.num('連續上班上限'),
      targetDaysPerWeek: rules.num('每週上班目標'),
      lateShiftCap: lateShiftCap(rules),
      weekendEarlyCap: weekendShiftCaps(rules).early,
      weekendLateCap: weekendShiftCaps(rules).late,
      periodDays: periodWorkDays(rules, dayCount(period)),
      periodDeductDesignated: periodDeductsDesignated(rules),
      minDaysPerWeek: weekMinDays(rules),
    },
    history: deps.repo
      .listRoster(addDays(startDate, -HISTORY_DAYS), addDays(startDate, -1))
      .filter((e) => isRegular(e) && ids.has(e.staffId))
      .map((e) => ({ date: e.date, shift: e.shift, staffId: e.staffId })),
    seed,
    specialDays: deps.repo.listSpecialDays(startDate, endDate),
    overtime: activeOvertime(deps, { periodId: period.id, startDate, endDate }).filter((o) => ids.has(o.staffId)).map((o) => ({
      date: o.date,
      shift: o.shift,
      staffId: o.staffId,
    })),
  };
}

const periodRows = (deps: Deps, p: Period): RosterEntry[] =>
  deps.repo.listRoster(p.startDate, p.endDate).filter((e) => e.periodId === p.id);

const unrosteredIds = (deps: Deps): Set<string> => new Set(deps.repo.listStaff().filter((s) => !isRostered(s)).map((s) => s.id));

/** Roster rows of people who take part in the roster; rows of 參與排班 = 否 accounts are hidden, not deleted. */
const periodRoster = (deps: Deps, p: Period): RosterEntry[] => {
  const out = unrosteredIds(deps);
  return periodRows(deps, p).filter((e) => !out.has(e.staffId));
};

/** Rows of hidden accounts: a rewrite of the period's roster carries them along untouched. */
const hiddenRoster = (deps: Deps, p: Period): RosterEntry[] => {
  const out = unrosteredIds(deps);
  return periodRows(deps, p).filter((e) => out.has(e.staffId));
};

/** Audit action of a one-role run, and the role names it uses. */
const SCOPE_ACTION: Record<Role, string> = { pharmacist: '藥師排班', assistant: '助理排班' };
const SCOPE_LABEL: Record<Role, string> = { pharmacist: '藥師', assistant: '助理' };

/** A regular cell the 主管／店長 set by hand (換人 / 排上 / drag-and-drop): a re-run of 自動排班 keeps it. */
const isManual = (e: RosterEntry): boolean => isRegular(e) && e.source === 'manual';

/** The slots the rules apply to: 補班 days are extra and never checked or counted. */
export const regularRoster = (deps: Deps, p: Period): RosterEntry[] => periodRoster(deps, p).filter(isRegular);

function draftOf(deps: Deps, viewer: Viewer, t: Target): DraftView {
  const input = buildSchedulerInput(deps, t.period);
  const review = reviewRoster(input, regularRoster(deps, t.period));
  const saved = deps.repo.listRosterNotes(t.period.id);
  const periods = windowsAround(deps, loadRules(deps.repo)).map((w) => ({ id: w.periodId, startDate: w.startDate, endDate: w.endDate }));
  return {
    period: t.period,
    exists: t.exists,
    window: { state: t.window.state, closesAt: t.window.closesAt, publishesAt: t.window.publishesAt },
    periods,
    grid: buildPeriodGrid(deps, viewer, t.period, periods.length ? periods : [summary(t.period)]),
    ...review,
    pendingLeaves: input.leaves.filter((l) => l.status === 'pending').length,
    staff: input.staff.map((s) => ({ id: s.id, name: s.name, role: s.role, allowedShifts: s.allowedShifts, timeBank: !!s.timeBank })),
    checkInput: { ...input, staff: input.staff.map((s) => ({ ...s, email: '' })) },
    weekNotes: currentWeekNotes(input, regularRoster(deps, t.period), saved),
    savedWeekNotes: saved,
    showWeekNotes: showWeekNotes(loadRules(deps.repo)),
    undo: undoInfo(deps, t.period),
    autoPublish: autoPublishState(deps, t.period, t.window),
    publishMails: publishMailCount(deps, t.period),
  };
}

/** How many emails 發佈 would really send now: what the button's text says. Reads only; the setting itself is not touched. */
function publishMailCount(deps: Deps, period: Period): number {
  if (period.status === 'published' || isDryRun(deps)) return 0;
  const sent = new Set(deps.repo.listNoticeKeys());
  return publishNotices(deps, period, deps.appUrl ?? '').filter((o) => o.keys.some((k) => !sent.has(k))).length;
}

/** What the 主管's pages say about 自動公佈 and 截止後重新排班. The AuditLog is read only between 截止 and publishing. */
export function autoPublishState(deps: Deps, period: Period, w: Pick<RegistrationWindow, 'state' | 'closesAt' | 'publishesAt'>): AutoPublishState {
  const on = autoPublishOn(loadRules(deps.repo));
  if (w.state !== 'closed' || period.status === 'published') return { on, done: false, notReplanned: [] };
  const audits = deps.repo.listAuditsOf([period.id]);
  return {
    on,
    done: autoPublishedSince(audits, w.publishesAt),
    notReplanned: regularRoster(deps, period).length ? rolesNotPlannedSince(audits, w.closesAt) : [],
  };
}

/** The newest snapshot of the period as the page shows it; null once published or when there is none. */
export function undoInfo(deps: Deps, period: Period): UndoInfo | null {
  if (period.status === 'published') return null;
  const list = deps.repo.listRosterSnapshots(period.id);
  const last = list[list.length - 1];
  if (!last) return null;
  const email = last.actor.trim().toLowerCase();
  const accounts = accountEmails(deps.repo.getRules());
  const names = titleNames(deps.repo);
  const by =
    email && email === accounts.owner
      ? names.owner || '主管'
      : email && email === accounts.manager
        ? names.manager || '店長'
        : (deps.repo.listStaff().find((s) => s.email && s.email.toLowerCase() === email)?.name ?? last.actor);
  return { at: last.at, action: last.action, by, count: list.length };
}

/**
 * Before a change to an unpublished draft: keeps a copy of it (roster rows of rostered staff + RosterNotes) in
 * RosterSnapshots, the newest SNAPSHOT_KEEP per period. Call inside the write lock. A published period gets none
 * (退回 is for drafts only).
 */
function snapshotDraft(deps: Deps, viewer: Viewer, period: Period, action: string): void {
  if (period.status === 'published') return;
  const roster = periodRoster(deps, period);
  const notes = deps.repo.listRosterNotes(period.id);
  if (encodeSnapshot(roster, notes).length > SNAPSHOT_MAX_CHARS) {
    // Never blocks the change itself; 退回 then skips this step (its confirm names the older time and action).
    console.warn(`roster snapshot of ${period.id} too large, not kept`);
    return;
  }
  let at = new Date(deps.clock.now()).toISOString();
  // Two changes within the same millisecond would share a name: keep each one distinct and in order.
  const prev = deps.repo.listRosterSnapshots(period.id).map((x) => x.at);
  while (prev.some((p) => p >= at)) at = new Date(Date.parse(at) + 1).toISOString();
  deps.repo.addRosterSnapshot({ periodId: period.id, at, action, actor: viewer.email, roster, notes }, SNAPSHOT_KEEP);
}

/** The manager's preview of a period (default: the one being registered for or scheduled). */
export function getDraft(deps: Deps, viewer: Viewer, periodId?: string): DraftView {
  return draftOf(deps, viewer, target(deps, periodId));
}

/**
 * Runs the scheduler and saves the result as the period's draft, replacing
 * the system's own cells of any earlier draft; hand-set cells (來源 = 手動) and 補班 are kept as they are
 * (owner 2026-12-21). Refused once published. Each run
 * uses a fresh seed, so running again can give a different roster.
 *
 * `scope` = 藥師排班 / 助理排班 (owner 2026-12-21): only that role's cells are planned again; every cell of the other
 * role (any 來源) and its 偏離說明 stay exactly as they are and count toward the shift caps and each person's limits.
 */
export function autoSchedule(
  deps: Deps,
  viewer: Viewer,
  periodId?: string,
  options: Partial<ImproveOptions> = {},
  scope?: Role,
): DraftView {
  const t = target(deps, periodId);
  if (t.period.status === 'published') throw new AppError('ALREADY', '這一期已發佈，不能重新自動排班；請直接手動調整');

  // The search runs outside the write lock, so leave registration is never
  // blocked for its duration; the preview re-checks against fresh data.
  const seed = (deps.clock.now() % 2_147_483_647) || 1;
  const startedAt = deps.clock.now();
  const input = buildSchedulerInput(deps, t.period, seed);
  // A 補班 day stays a 補班 day: the scheduler leaves that person off both shifts.
  for (const e of periodRoster(deps, t.period).filter((x) => !isRegular(x))) {
    for (const shift of ['early', 'late'] as const) input.unavailability.push({ periodId: t.period.id, staffId: e.staffId, date: e.date, shift });
  }
  // Hand-set cells (來源 = 手動: 換人 / 排上 / drag-and-drop) stay; only the system's own cells are planned again.
  const roleOf = new Map(input.staff.map((x) => [x.id, x.role]));
  const outOfScope = (staffId: string) => !!scope && roleOf.get(staffId) !== scope;
  const fixed = periodRoster(deps, t.period).filter(isManual).filter((e) => !outOfScope(e.staffId)).map((e) => ({ date: e.date, shift: e.shift, staffId: e.staffId }));
  // The other role's regular cells, whatever their 來源, are kept in place for a one-role run.
  const other = periodRoster(deps, t.period).filter((e) => isRegular(e) && outOfScope(e.staffId)).map((e) => ({ date: e.date, shift: e.shift, staffId: e.staffId }));
  input.fixed = [...fixed, ...other];
  input.scope = scope;
  // A one-role run is small: keep the best of a few seeds within the same time budget.
  const result = scheduleBestOf(input, scope ? SCOPE_TRIES : 1, { timeLimitMs: AUTO_TIME_LIMIT_MS, ...options });
  const notes = explainWeekDeviations(input, result.assignments);

  deps.repo.runExclusive(() => {
    const fresh = deps.repo.listPeriods().find((p) => p.id === t.period.id);
    if (fresh?.status === 'published') throw new AppError('ALREADY', '這一期剛剛已發佈');
    snapshotDraft(deps, viewer, fresh ?? t.period, scope ? SCOPE_ACTION[scope] : periodRoster(deps, t.period).length ? '重新自動排班' : '自動排班');
    if (!fresh) deps.repo.savePeriod(t.period);
    // 補班 days are the 店長's own additions for 預存時數, and hand-set cells are the 主管／店長's choices: a re-run
    // keeps both as they are (with their 修改時間 / 原人員); only the rest is written as 自動.
    const current = periodRoster(deps, t.period);
    const makeup = current.filter((e) => !isRegular(e));
    // A one-role run keeps every regular row of the other role as it is (來源, 修改時間, 原人員).
    const manual = current.filter((e) => isManual(e) || (isRegular(e) && outOfScope(e.staffId)));
    const kept = new Set(manual.map((e) => `${e.date}/${e.shift}/${e.staffId}`));
    deps.repo.replacePeriodRoster(t.period.id, [
      ...hiddenRoster(deps, t.period),
      ...result.assignments
        .filter((a) => !kept.has(`${a.date}/${a.shift}/${a.staffId}`))
        .map((a) => ({ periodId: t.period.id, ...a, source: 'auto' as const })),
      ...manual,
      ...makeup,
    ]);
    const keptNotes = scope ? deps.repo.listRosterNotes(t.period.id).filter((n) => outOfScope(n.staffId)) : [];
    deps.repo.replaceRosterNotes(t.period.id, [
      ...keptNotes,
      ...notes.filter((n) => !outOfScope(n.staffId)).map((n) => ({ periodId: t.period.id, staffId: n.staffId, weekStart: n.weekStart, days: n.days, target: n.target, reason: n.reason })),
    ]);
    const missing = result.gaps.reduce((n, g) => n + g.missing, 0);
    deps.repo.appendAudits([
      {
        at: isoSeconds(deps.clock.now()),
        actor: viewer.email,
        action: scope ? SCOPE_ACTION[scope] : '自動排班',
        target: t.period.id,
        detail: `${result.assignments.length} 班（保留手動 ${fixed.length} 格${scope ? `、${SCOPE_LABEL[scope === 'pharmacist' ? 'assistant' : 'pharmacist']} ${other.length} 格不動` : ''}），缺 ${missing} 人次，seed ${result.seed}，${Math.round((deps.clock.now() - startedAt) / 100) / 10} 秒`,
      },
    ]);
  });
  return getDraft(deps, viewer, t.period.id);
}


/** The authoritative cell of one person on one slot after a write (the client takes the 來源 marks from here). */
export interface ChangedCell {
  shift: ShiftCode;
  staffId: string;
  date: string;
  cell: GridCell;
}

interface SlotOp {
  date: string;
  shift: ShiftCode;
  from?: string;
  to?: string;
  makeup: boolean;
}

/** Validates one slot change against `roster` and returns the roster after it (shared by 換人 / 移除 / 排上 and by a move). */
function applySlotOp(period: Period, staff: Staff[], roster: RosterEntry[], op: SlotOp, at: string): { next: RosterEntry[]; what: string } {
  const { date, shift, from, to, makeup } = op;
  const nameOf = (id: string) => staff.find((s) => s.id === id)?.name ?? id;
  if (to && !staff.some((s) => s.id === to)) throw new AppError('NOT_FOUND', `名單上沒有這個人：${to}`);
  if (to && !isRostered(staff.find((s) => s.id === to)!)) throw new AppError('FORBIDDEN', `${nameOf(to)} 不參與排班（Staff 分頁「參與排班」= 否），不能排進班表`);
  if (makeup && !staff.find((s) => s.id === to)?.timeBank) {
    throw new AppError('INVALID_INPUT', `${nameOf(to!)} 沒有啟用預存時數，不能排補班`);
  }

  const onSlot = (id: string) => (e: RosterEntry) => e.date === date && e.shift === shift && e.staffId === id;
  const leaving = from ? roster.find(onSlot(from)) : undefined;
  if (from && !leaving) throw new AppError('NOT_FOUND', `${nameOf(from)} 已經不在這一班了，請重新整理`);
  if (to && roster.some(onSlot(to))) throw new AppError('ALREADY', `${nameOf(to)} 已經在這一班了`);
  if (leaving && to && !isRegular(leaving)) throw new AppError('INVALID_INPUT', '補班不能換人，請先移除再排上');

  const next = roster.filter((e) => e !== leaving);
  if (to && makeup) {
    next.push({ periodId: period.id, date, shift, staffId: to, source: 'makeup', modifiedAt: at, originalStaffId: null });
  } else if (to) {
    // Keep the person from before the first manual change, not an intermediate one.
    const original = leaving ? (leaving.source === 'manual' && leaving.modifiedAt ? leaving.originalStaffId ?? null : leaving.staffId) : null;
    next.push({ periodId: period.id, date, shift, staffId: to, source: 'manual', modifiedAt: at, originalStaffId: original });
  }
  const wasMakeup = !!leaving && !isRegular(leaving);
  const what =
    from && to ? `${nameOf(from)} → ${nameOf(to)}` : to ? `排上${makeup ? '補班' : ''} ${nameOf(to)}` : `移除${wasMakeup ? '補班' : ''} ${nameOf(from!)}`;
  return { next, what };
}

const cellOf = (e: RosterEntry | undefined, nameOf: (id: string) => string, viewer: Viewer): GridCell => {
  if (!e) return { kind: 'off' };
  if (!isRegular(e)) return { kind: 'on', makeup: true };
  return viewer.isAdmin && e.source === 'manual' && e.modifiedAt
    ? { kind: 'on', manual: { at: e.modifiedAt, originalName: e.originalStaffId ? nameOf(e.originalStaffId) : null } }
    : { kind: 'on' };
};

const checkDay = (period: Period, date: string): string => {
  if (!isIsoDate(date) || date < period.startDate || date > period.endDate) throw new AppError('INVALID_DATE', `日期不在這一期內：${date}`);
  return date;
};
const checkShift = (shift: string | undefined): ShiftCode => {
  if (shift !== 'early' && shift !== 'late') throw new AppError('INVALID_INPUT', '班別要是 early 或 late');
  return shift;
};
const requireExisting = (t: Target) => {
  if (!t.exists) throw new AppError('NOT_FOUND', '這一期還沒有班表，請先自動排班或匯入');
};

/**
 * One manual change to a slot: replace `from` with `to`, add `to`, or remove
 * `from`. Rule breaks are reported as warnings but saved anyway. The slot is
 * marked manual with the time and the person who was there before the first
 * change; every change goes to the audit log.
 */
export function editRoster(deps: Deps, viewer: Viewer, req: EditInput): EditResult {
  const { t, warnings } = editCore(deps, viewer, req);
  return { warnings, draft: draftOf(deps, viewer, t) };
}

export interface LiteEditResult {
  warnings: Violation[];
  /** The touched cells; the client recomputes counts, statistics and the review itself. */
  cells: ChangedCell[];
  /** 「退回上一個版本」 after this edit. */
  undo: UndoInfo | null;
}

/** `editRoster` without rebuilding and sending the whole draft (the page patches its own copy). */
export function editRosterLite(deps: Deps, viewer: Viewer, req: EditInput): LiteEditResult {
  const { t, warnings, cells } = editCore(deps, viewer, req);
  return { warnings, cells, undo: undoInfo(deps, t.period) };
}

function editCore(deps: Deps, viewer: Viewer, req: EditInput): { t: Target; warnings: Violation[]; cells: ChangedCell[] } {
  const t = target(deps, req.periodId || undefined);
  requireExisting(t);
  const { period } = t;
  const date = checkDay(period, req.date ?? '');
  const shift = checkShift(req.shift);
  const from = req.from || undefined;
  const to = req.to || undefined;
  if (!from && !to) throw new AppError('INVALID_INPUT', '請選擇要換下或排上的人');
  if (from === to) throw new AppError('INVALID_INPUT', '換上的人和原本的人相同');
  const makeup = req.makeup === 'yes';
  if (makeup && (from || !to)) throw new AppError('INVALID_INPUT', '補班只能排上一個人');

  const { warnings, cells } = deps.repo.runExclusive(() => {
    const staff = deps.repo.listStaff();
    const roster = periodRoster(deps, period);
    const at = isoSeconds(deps.clock.now());
    const { next, what } = applySlotOp(period, staff, roster, { date, shift, from, to, makeup }, at);

    const input = buildSchedulerInput(deps, period);
    const before = new Set(checkRoster(input, roster.filter(isRegular)).map(violationKey));
    const warnings = checkRoster(input, next.filter(isRegular)).filter((v) => !before.has(violationKey(v)));

    snapshotDraft(deps, viewer, period, '手動調整');
    deps.repo.replacePeriodRoster(period.id, [...hiddenRoster(deps, period), ...next]);
    const audit: AuditEntry = {
      at,
      actor: viewer.email,
      action: period.status === 'published' ? '修改已發佈班表' : '手動調整',
      target: `${period.id} ${date} ${SHIFT_NAME[shift]}`,
      detail: warnings.length ? `${what}（警告：${warnings.map((w) => w.message).join('；')}）` : what,
    };
    deps.repo.appendAudits([audit]);
    const nameOf = (id: string) => staff.find((x) => x.id === id)?.name ?? id;
    const cells = [from, to].flatMap((id) =>
      id ? [{ shift, staffId: id, date, cell: cellOf(next.find((e) => e.staffId === id && e.date === date && e.shift === shift), nameOf, viewer) }] : [],
    );
    return { warnings, cells };
  });
  return { t, warnings, cells };
}

// ---- applyRosterChanges: a staged batch (drag-and-drop moves) in ONE request ----

/** One step of a batch: the same shape as a manual edit of one slot (remove = `from` only, add = `to` only). */
export interface ChangeOp {
  date: string;
  shift: string;
  from?: string;
  to?: string;
}

export interface ChangesInput {
  periodId?: string;
  ops: ChangeOp[];
}

export interface ChangesResult {
  /** Hard-rule violations the whole batch introduced compared with before it (saved anyway). */
  warnings: Violation[];
  cells: ChangedCell[];
  /** 「退回上一個版本」 after this batch. */
  undo: UndoInfo | null;
}

const MAX_OPS = 200;

/**
 * Applies a list of slot changes (what drag-and-drop moves stage on the
 * client: a move = remove at A + add at B) as ONE request: every step is
 * validated in order against the result of the steps before it, and only if
 * all pass is the roster written once, under one lock, with one audit entry
 * listing the steps. Any failing step ("第 N 項…") writes nothing. Same checks
 * and 來源 marks as `editRoster`; warnings are what the batch as a whole
 * introduced (never blocking). Only the touched cells come back.
 */
export function applyRosterChanges(deps: Deps, viewer: Viewer, req: ChangesInput): ChangesResult {
  const t = target(deps, req.periodId || undefined);
  requireExisting(t);
  const { period } = t;
  if (!Array.isArray(req.ops) || !req.ops.length) throw new AppError('INVALID_INPUT', '沒有要儲存的變更');
  if (req.ops.length > MAX_OPS) throw new AppError('INVALID_INPUT', `一次最多 ${MAX_OPS} 項變更`);
  const ops = req.ops.map((o, i) => {
    const step = `第 ${i + 1} 項`;
    try {
      const from = o.from || undefined;
      const to = o.to || undefined;
      if (!from && !to) throw new AppError('INVALID_INPUT', '請選擇要換下或排上的人');
      if (from === to) throw new AppError('INVALID_INPUT', '換上的人和原本的人相同');
      return { date: checkDay(period, o.date ?? ''), shift: checkShift(o.shift), from, to, makeup: false };
    } catch (err) {
      throw err instanceof AppError ? new AppError(err.code, `${step}：${err.message}`) : err;
    }
  });

  return deps.repo.runExclusive(() => {
    const staff = deps.repo.listStaff();
    const nameOf = (id: string) => staff.find((s) => s.id === id)?.name ?? id;
    const roster = periodRoster(deps, period);
    const at = isoSeconds(deps.clock.now());
    let next = roster;
    const lines: string[] = [];
    ops.forEach((op, i) => {
      try {
        const leaving = op.from ? next.find((e) => e.date === op.date && e.shift === op.shift && e.staffId === op.from) : undefined;
        if (leaving && !isRegular(leaving)) throw new AppError('INVALID_INPUT', '補班不能用拖曳調整，請用班表上的編輯');
        const r = applySlotOp(period, staff, next, op, at);
        next = r.next;
        lines.push(`${op.date} ${SHIFT_NAME[op.shift]} ${r.what}`);
      } catch (err) {
        throw err instanceof AppError ? new AppError(err.code, `第 ${i + 1} 項（${op.date} ${SHIFT_NAME[op.shift]}）：${err.message}`) : err;
      }
    });

    const input = buildSchedulerInput(deps, period);
    const warnings = newViolations(checkRoster(input, roster.filter(isRegular)), checkRoster(input, next.filter(isRegular)));

    snapshotDraft(deps, viewer, period, '拖曳後儲存');
    deps.repo.replacePeriodRoster(period.id, [...hiddenRoster(deps, period), ...next]);
    const detail = `${ops.length} 項：${lines.join('；')}`;
    deps.repo.appendAudits([
      {
        at,
        actor: viewer.email,
        action: period.status === 'published' ? '修改已發佈班表' : '手動調整',
        target: `${period.id} 批次調整`,
        detail: warnings.length ? `${detail}（警告：${warnings.map((w) => w.message).join('；')}）` : detail,
      },
    ]);

    const touched = new Map<string, { shift: ShiftCode; staffId: string; date: string }>();
    for (const o of ops) for (const id of [o.from, o.to]) if (id) touched.set(`${o.shift}|${id}|${o.date}`, { shift: o.shift, staffId: id, date: o.date });
    const cells = [...touched.values()].map((k) => ({
      ...k,
      cell: cellOf(next.find((e) => e.staffId === k.staffId && e.date === k.date && e.shift === k.shift), nameOf, viewer),
    }));
    return { warnings, cells, undo: undoInfo(deps, period) };
  });
}

export interface ClearManualInput {
  periodId?: string;
  /** One cell (all three given) = 取消手排 of that cell; none = 移除手排 of every hand-set cell of the period. */
  date?: string;
  shift?: string;
  staffId?: string;
}

/**
 * 移除手排 / 取消手排 (owner 2026-12-21): takes the 手動 mark off hand-set cells of a draft. The shift and the person
 * stay; 來源 goes back to 自動 (修改時間 / 原人員 cleared), so the next 藥師排班 / 助理排班 may plan those cells again.
 * Nothing is removed and nobody is put back. 主管 only (like 重排); drafts only, because a published period can no
 * longer be re-planned and 退回 is for drafts. Snapshot first (退回上一個版本 undoes it), one audit line.
 */
export function clearManualMarks(deps: Deps, viewer: Viewer, req: ClearManualInput): DraftView {
  const t = target(deps, req.periodId || undefined);
  requireExisting(t);
  const one = !!(req.date || req.shift || req.staffId);
  const cell = one
    ? { date: checkDay(t.period, req.date ?? ''), shift: checkShift(req.shift), staffId: req.staffId ?? '' }
    : null;
  if (cell && !cell.staffId) throw new AppError('INVALID_INPUT', '請指定要取消手排的格子');
  deps.repo.runExclusive(() => {
    const fresh = deps.repo.listPeriods().find((p) => p.id === t.period.id) ?? t.period;
    if (fresh.status === 'published') throw new AppError('ALREADY', '這一期已發佈，不能再重排，手排標記也不用移除');
    const roster = periodRoster(deps, fresh);
    const hit = (e: RosterEntry) =>
      isManual(e) && (!cell || (e.date === cell.date && e.shift === cell.shift && e.staffId === cell.staffId));
    const targets = roster.filter(hit);
    if (!targets.length) throw new AppError('NOT_FOUND', cell ? '這一格不是手排的格子（可能剛剛已取消），請重新整理' : '這一期沒有手排的格子');
    const action = cell ? '取消手排' : '移除手排';
    snapshotDraft(deps, viewer, fresh, action);
    deps.repo.replacePeriodRoster(fresh.id, [
      ...hiddenRoster(deps, fresh),
      ...roster.map((e) => (hit(e) ? { ...e, source: 'auto' as const, modifiedAt: null, originalStaffId: null } : e)),
    ]);
    const staff = deps.repo.listStaff();
    const nameOf = (id: string) => staff.find((s) => s.id === id)?.name ?? id;
    const list = targets.map((e) => `${e.date} ${SHIFT_NAME[e.shift]} ${nameOf(e.staffId)}`);
    deps.repo.appendAudits([
      {
        at: isoSeconds(deps.clock.now()),
        actor: viewer.email,
        action,
        target: cell ? `${fresh.id} ${cell.date} ${SHIFT_NAME[cell.shift]}` : fresh.id,
        detail: cell ? `${nameOf(cell.staffId)}：手動 → 自動（班和人不變）` : `${targets.length} 格：手動 → 自動（班和人不變）：${list.join('；')}`,
      },
    ]);
  });
  return getDraft(deps, viewer, t.period.id);
}

export interface RestoreInput {
  periodId?: string;
  /** The snapshot the page offered (UndoInfo.at): refused when a newer change came in meanwhile. */
  at?: string;
}

/**
 * 「退回上一個版本」: puts the period's draft (roster rows of rostered staff and RosterNotes) back as it was in its
 * newest snapshot, i.e. right before the last 自動排班 / 手動調整 / 拖曳後儲存, and removes that snapshot, so the next
 * 退回 goes one step further back. Drafts only; nothing to go back to = refused.
 */
export function restoreRosterSnapshot(deps: Deps, viewer: Viewer, req: RestoreInput): DraftView {
  const t = target(deps, req.periodId || undefined);
  if (t.period.status === 'published') throw new AppError('ALREADY', '這一期已發佈，不能退回');
  deps.repo.runExclusive(() => {
    const fresh = deps.repo.listPeriods().find((p) => p.id === t.period.id);
    if (fresh?.status === 'published') throw new AppError('ALREADY', '這一期剛剛已發佈，不能退回');
    const list = deps.repo.listRosterSnapshots(t.period.id);
    const last = list[list.length - 1];
    if (!fresh || !last) throw new AppError('NOT_FOUND', '沒有可以退回的版本');
    if (req.at && req.at !== last.at) throw new AppError('ALREADY', '班表剛剛又有變更，請重新整理後再退回');
    const hidden = unrosteredIds(deps);
    deps.repo.replacePeriodRoster(t.period.id, [
      ...hiddenRoster(deps, t.period),
      ...last.roster.filter((e) => !hidden.has(e.staffId)).map((e) => ({ ...e, periodId: t.period.id })),
    ]);
    deps.repo.replaceRosterNotes(t.period.id, last.notes.map((n) => ({ ...n, periodId: t.period.id })));
    deps.repo.removeRosterSnapshots(t.period.id, last.at);
    deps.repo.appendAudits([
      {
        at: isoSeconds(deps.clock.now()),
        actor: viewer.email,
        action: '退回上一個版本',
        target: t.period.id,
        detail: `退回到 ${last.at}「${last.action}」之前（${last.roster.length} 格）`,
      },
    ]);
  });
  return getDraft(deps, viewer, t.period.id);
}

/**
 * Makes the draft the roster colleagues see and emails everyone working in
 * the period (dry run unless 寄送 Email 通知 = 是; never twice per person).
 * Gaps and warnings do not block publishing.
 */
export function publishRoster(deps: Deps, viewer: Viewer, periodId?: string): PublishResult {
  const t = target(deps, periodId);
  return deps.repo.runExclusive(() => publishLocked(deps, viewer.email, t.period.id));
}

/** The publishing itself, for the 主管's button and the automatic one alike. Call inside runExclusive. `note` leads the audit detail. */
export function publishLocked(deps: Deps, actor: string, periodId: string, note = ''): PublishResult {
  const { mailer, appUrl } = deps;
  if (!mailer || !appUrl) throw new AppError('INTERNAL', 'Mailer is not configured');
  const period = deps.repo.listPeriods().find((p) => p.id === periodId);
  if (!period) throw new AppError('NOT_FOUND', '這一期還沒有班表，請先自動排班');
  if (period.status === 'published') throw new AppError('ALREADY', '這一期已經發佈過了');
  if (!periodRoster(deps, period).length) throw new AppError('INVALID_INPUT', '這一期還沒有排任何班');

  const publishedAt = isoSeconds(deps.clock.now());
  const published: Period = { ...period, status: 'published', publishedAt };
  deps.repo.savePeriod(published);
  // 退回 is for drafts only: a published period's snapshots are of no use any more (keeps the tab small).
  deps.repo.removeRosterSnapshots(period.id);
  const dryRun = isDryRun(deps);
  const mail = deliver(deps, mailer, publishNotices(deps, published, appUrl), dryRun);
  deps.repo.appendAudits([
    {
      at: publishedAt,
      actor,
      action: PUBLISH_ACTION,
      target: period.id,
      detail: `${note}${dryRun ? '試跑，未寄信' : `寄出 ${mail.sent.length} 封`}${mail.deferred.length ? `，${mail.deferred.length} 封延後` : ''}`,
    },
  ]);
  return { publishedAt, dryRun, ...mail };
}
