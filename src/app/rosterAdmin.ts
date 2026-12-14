import { addDays, isIsoDate } from '../domain/dates';
import { isRegular, isRostered, type IsoDate, type LeaveRequest, type Period, type PeriodStatus, type Role, type RosterEntry, type ShiftCode } from '../domain/types';
import type { ImproveOptions } from '../scheduler/improve';
import { reviewRoster } from '../scheduler/review';
import { checkRoster } from '../scheduler/checker';
import { schedule } from '../scheduler/schedule';
import type { Flag, Gap, SchedulerInput, Score, Violation } from '../scheduler/types';
import type { Viewer } from './auth';
import { annualWarningText, planAutoAnnual, type AnnualWarning } from './annualLeave';
import { AppError } from './errors';
import { buildPeriodGrid, summary, type PeriodGrid } from './getPeriodGrid';
import { dailyCap, managedWindow, windowsAround, type RegistrationWindow } from './leave';
import { deliver, isDryRun, publishNotices } from './notify';
import { activeOvertime } from './overtime';
import type { AuditEntry, Deps } from './ports';
import { loadRequirements } from './requirements';
import { lateShiftCap, loadRules, periodWorkDays, weekMinDays } from './rules';

// The manager's roster flow: auto-schedule → preview → manual edits → publish.
// A period's draft is simply its Roster rows while the period is not
// published; colleagues only ever read published periods. After publishing,
// the manager edits the same rows directly (same audit trail and warnings).

/** Scheduler budget per run: well inside Apps Script's 6-minute limit, short enough to wait for on a phone. */
export const AUTO_TIME_LIMIT_MS = 60_000;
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
  /** 自動排班 only: 年假 that could not be placed in full, or manual 年假 over the person's remaining days. */
  annualWarnings?: AnnualWarning[];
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
      periodDays: periodWorkDays(rules, dayCount(period)),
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

/** The slots the rules apply to: 補班 days are extra and never checked or counted. */
const regularRoster = (deps: Deps, p: Period): RosterEntry[] => periodRoster(deps, p).filter(isRegular);

function draftOf(deps: Deps, viewer: Viewer, t: Target): DraftView {
  const input = buildSchedulerInput(deps, t.period);
  const review = reviewRoster(input, regularRoster(deps, t.period));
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
  };
}

/** The manager's preview of a period (default: the one being registered for or scheduled). */
export function getDraft(deps: Deps, viewer: Viewer, periodId?: string): DraftView {
  return draftOf(deps, viewer, target(deps, periodId));
}

/**
 * Runs the scheduler and saves the result as the period's draft, replacing
 * any earlier draft (manual edits included). Refused once published. Each run
 * uses a fresh seed, so running again can give a different roster.
 */
export function autoSchedule(deps: Deps, viewer: Viewer, periodId?: string, options: Partial<ImproveOptions> = {}): DraftView {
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
  // 年假 placed by an earlier run is recomputed, never carried over; the owner's own entries stay as they are.
  input.leaves = input.leaves.filter((l) => !isAutoAnnual(l));
  const annual = planAutoAnnual(deps, t.period, input, (role, date) => dailyCap(loadRules(deps.repo), role, date));
  input.leaves.push(...annual.rows);
  const result = schedule(input, { timeLimitMs: AUTO_TIME_LIMIT_MS, ...options });

  deps.repo.runExclusive(() => {
    const fresh = deps.repo.listPeriods().find((p) => p.id === t.period.id);
    if (fresh?.status === 'published') throw new AppError('ALREADY', '這一期剛剛已發佈');
    if (!fresh) deps.repo.savePeriod(t.period);
    const annualRows = replaceAutoAnnual(deps, t.period, annual.rows);
    // 補班 days are the 店長's own additions for 預存時數: a re-run keeps them.
    const makeup = periodRoster(deps, t.period).filter((e) => !isRegular(e));
    deps.repo.replacePeriodRoster(t.period.id, [
      ...hiddenRoster(deps, t.period),
      ...result.assignments.map((a) => ({ periodId: t.period.id, ...a, source: 'auto' as const })),
      ...makeup,
    ]);
    const missing = result.gaps.reduce((n, g) => n + g.missing, 0);
    deps.repo.appendAudits([
      {
        at: isoSeconds(deps.clock.now()),
        actor: viewer.email,
        action: '自動排班',
        target: t.period.id,
        detail: `${result.assignments.length} 班，缺 ${missing} 人次，seed ${seed}，${Math.round((deps.clock.now() - startedAt) / 100) / 10} 秒${annualRows ? `，自動年假 ${annualRows} 天` : ''}`,
      },
      ...annual.warnings.map((w) => ({ at: isoSeconds(deps.clock.now()), actor: viewer.email, action: '自動排年假警告', target: w.staffId, detail: annualWarningText(t.period.id, w) })),
    ]);
  });
  return { ...getDraft(deps, viewer, t.period.id), annualWarnings: annual.warnings };
}

const isAutoAnnual = (l: LeaveRequest): boolean => !!l.auto && (l.status === 'active' || l.status === 'approved' || l.status === 'pending');

/**
 * Swaps the period's auto-placed 年假 rows for `rows` (inside the write lock): the old ones are removed, a day
 * the person meanwhile filled by hand is skipped. Returns how many rows were written.
 */
function replaceAutoAnnual(deps: Deps, period: Period, rows: LeaveRequest[]): number {
  const all = deps.repo.listLeaves(period.startDate, period.endDate).filter((l) => l.periodId === period.id);
  if (!all.some(isAutoAnnual) && !rows.length) return 0;
  const kept = all.filter((l) => !isAutoAnnual(l));
  const taken = new Set(kept.filter((l) => l.status !== 'cancelled' && l.status !== 'rejected').map((l) => `${l.staffId}/${l.date}`));
  const fresh = rows.filter((r) => !taken.has(`${r.staffId}/${r.date}`));
  deps.repo.replacePeriodLeaves(period.id, [...kept, ...fresh]);
  return fresh.length;
}

// A per-period count finding is told apart by its message (it carries the counts), so a further change warns again.
const violationKey = (v: Violation) => `${v.rule}/${v.date}/${v.staffId}/${v.shift ?? ''}${v.rule === 'periodDaysUnder' || v.rule === 'weekDaysUnder' ? `/${v.message}` : ''}`;

/**
 * One manual change to a slot: replace `from` with `to`, add `to`, or remove
 * `from`. Rule breaks are reported as warnings but saved anyway. The slot is
 * marked manual with the time and the person who was there before the first
 * change; every change goes to the audit log.
 */
export function editRoster(deps: Deps, viewer: Viewer, req: EditInput): EditResult {
  const t = target(deps, req.periodId || undefined);
  if (!t.exists) throw new AppError('NOT_FOUND', '這一期還沒有班表，請先自動排班或匯入');
  const { period } = t;
  const date = req.date ?? '';
  if (!isIsoDate(date) || date < period.startDate || date > period.endDate) {
    throw new AppError('INVALID_DATE', `日期不在這一期內：${date}`);
  }
  if (req.shift !== 'early' && req.shift !== 'late') throw new AppError('INVALID_INPUT', '班別要是 early 或 late');
  const shift: ShiftCode = req.shift;
  const from = req.from || undefined;
  const to = req.to || undefined;
  if (!from && !to) throw new AppError('INVALID_INPUT', '請選擇要換下或排上的人');
  if (from === to) throw new AppError('INVALID_INPUT', '換上的人和原本的人相同');
  const makeup = req.makeup === 'yes';
  if (makeup && (from || !to)) throw new AppError('INVALID_INPUT', '補班只能排上一個人');

  const warnings = deps.repo.runExclusive(() => {
    const staff = deps.repo.listStaff();
    const nameOf = (id: string) => staff.find((s) => s.id === id)?.name ?? id;
    if (to && !staff.some((s) => s.id === to)) throw new AppError('NOT_FOUND', `名單上沒有這個人：${to}`);
    if (to && !isRostered(staff.find((s) => s.id === to)!)) throw new AppError('FORBIDDEN', `${nameOf(to)} 不參與排班（Staff 分頁「參與排班」= 否），不能排進班表`);
    if (makeup && !staff.find((s) => s.id === to)?.timeBank) {
      throw new AppError('INVALID_INPUT', `${nameOf(to!)} 沒有啟用預存時數，不能排補班`);
    }

    const roster = periodRoster(deps, period);
    const onSlot = (id: string) => (e: RosterEntry) => e.date === date && e.shift === shift && e.staffId === id;
    const leaving = from ? roster.find(onSlot(from)) : undefined;
    if (from && !leaving) throw new AppError('NOT_FOUND', `${nameOf(from)} 已經不在這一班了，請重新整理`);
    if (to && roster.some(onSlot(to))) throw new AppError('ALREADY', `${nameOf(to)} 已經在這一班了`);
    if (leaving && to && !isRegular(leaving)) throw new AppError('INVALID_INPUT', '補班不能換人，請先移除再排上');

    const at = isoSeconds(deps.clock.now());
    const next = roster.filter((e) => e !== leaving);
    if (to && makeup) {
      next.push({ periodId: period.id, date, shift, staffId: to, source: 'makeup', modifiedAt: at, originalStaffId: null });
    } else if (to) {
      // Keep the person from before the first manual change, not an intermediate one.
      const original = leaving ? (leaving.source === 'manual' && leaving.modifiedAt ? leaving.originalStaffId ?? null : leaving.staffId) : null;
      next.push({ periodId: period.id, date, shift, staffId: to, source: 'manual', modifiedAt: at, originalStaffId: original });
    }

    const input = buildSchedulerInput(deps, period);
    const before = new Set(checkRoster(input, roster.filter(isRegular)).map(violationKey));
    const warnings = checkRoster(input, next.filter(isRegular)).filter((v) => !before.has(violationKey(v)));

    deps.repo.replacePeriodRoster(period.id, [...hiddenRoster(deps, period), ...next]);
    const wasMakeup = !!leaving && !isRegular(leaving);
    const what =
      from && to ? `${nameOf(from)} → ${nameOf(to)}` : to ? `排上${makeup ? '補班' : ''} ${nameOf(to)}` : `移除${wasMakeup ? '補班' : ''} ${nameOf(from!)}`;
    const audit: AuditEntry = {
      at,
      actor: viewer.email,
      action: period.status === 'published' ? '修改已發佈班表' : '手動調整',
      target: `${period.id} ${date} ${SHIFT_NAME[shift]}`,
      detail: warnings.length ? `${what}（警告：${warnings.map((w) => w.message).join('；')}）` : what,
    };
    deps.repo.appendAudits([audit]);
    return warnings;
  });
  return { warnings, draft: draftOf(deps, viewer, t) };
}

/**
 * Makes the draft the roster colleagues see and emails everyone working in
 * the period (dry run unless 寄送 Email 通知 = 是; never twice per person).
 * Gaps and warnings do not block publishing.
 */
export function publishRoster(deps: Deps, viewer: Viewer, periodId?: string): PublishResult {
  const { mailer, appUrl } = deps;
  if (!mailer || !appUrl) throw new AppError('INTERNAL', 'Mailer is not configured');
  const t = target(deps, periodId);
  return deps.repo.runExclusive(() => {
    const period = deps.repo.listPeriods().find((p) => p.id === t.period.id);
    if (!period) throw new AppError('NOT_FOUND', '這一期還沒有班表，請先自動排班');
    if (period.status === 'published') throw new AppError('ALREADY', '這一期已經發佈過了');
    if (!periodRoster(deps, period).length) throw new AppError('INVALID_INPUT', '這一期還沒有排任何班');

    const publishedAt = isoSeconds(deps.clock.now());
    const published: Period = { ...period, status: 'published', publishedAt };
    deps.repo.savePeriod(published);
    const dryRun = isDryRun(deps);
    const mail = deliver(deps, mailer, publishNotices(deps, published, appUrl), dryRun);
    deps.repo.appendAudits([
      {
        at: publishedAt,
        actor: viewer.email,
        action: '發佈班表',
        target: period.id,
        detail: `${dryRun ? '試跑，未寄信' : `寄出 ${mail.sent.length} 封`}${mail.deferred.length ? `，${mail.deferred.length} 封延後` : ''}`,
      },
    ]);
    return { publishedAt, dryRun, ...mail };
  });
}
