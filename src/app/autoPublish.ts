import type { Period } from '../domain/types';
import { autoPublishCheck, type AutoPublishCheck } from '../scheduler/autoPublishCheck';
import { windowsAround, type RegistrationWindow } from './leave';
import { when } from './notify';
import type { Deps } from './ports';
import { BLOCKED_ACTION, SYSTEM_ACTOR, autoPublishedSince } from './rosterAudit';
import { buildSchedulerInput, publishLocked, regularRoster } from './rosterAdmin';
import { autoPublishOn, loadRules } from './rules';

// 預定公佈 publishes by itself (owner 2026-12-24, replacing "the 主管 always presses 發佈"). The time-driven triggers
// call `publishDueRosters`; it may run any number of times, early, late or twice at once.

export interface AutoPublishReport {
  published: string[];
  /** Due but stopped by the safety check. */
  blocked: { periodId: string; reasons: string[] }[];
}

/** The safety check on a period's saved roster. */
export const checkForAutoPublish = (deps: Deps, period: Period): AutoPublishCheck =>
  autoPublishCheck(buildSchedulerInput(deps, period), regularRoster(deps, period));

/** Unpublished, registration closed, 預定公佈 reached, and the period itself has not begun. */
function dueWindows(deps: Deps): RegistrationWindow[] {
  const rules = loadRules(deps.repo);
  if (!autoPublishOn(rules)) return [];
  const published = new Set(deps.repo.listPeriods().filter((p) => p.status === 'published').map((p) => p.id));
  const now = deps.clock.now();
  const today = deps.clock.today();
  return windowsAround(deps, rules).filter((w) => w.state === 'closed' && now >= w.publishesAt && today < w.startDate && !published.has(w.periodId));
}

/**
 * Publishes every roster whose time has come, exactly as the 主管's 發佈 does. A roster the safety check stops stays
 * a draft (one AuditLog row per different reason) and is tried again on the next run, so a repaired one goes out by
 * itself. Everything is decided again inside the write lock: a manual 發佈 or a second trigger a moment earlier wins.
 */
export function publishDueRosters(deps: Deps): AutoPublishReport {
  const report: AutoPublishReport = { published: [], blocked: [] };
  for (const { periodId } of dueWindows(deps)) {
    // Already stopped for the same reason: nothing to write, so do not take the lock from people using the app.
    const seen = stoppedAsBefore(deps, periodId);
    if (seen) {
      report.blocked.push({ periodId, reasons: seen });
      continue;
    }
    deps.repo.runExclusive(() => {
      const w = dueWindows(deps).find((x) => x.periodId === periodId);
      if (!w) return;
      const audits = deps.repo.listAuditsOf([periodId]);
      if (autoPublishedSince(audits, w.publishesAt)) return;
      const period = periodOf(deps, w);
      const { reasons } = checkForAutoPublish(deps, period);
      if (!reasons.length) {
        publishLocked(deps, SYSTEM_ACTOR, periodId, `系統自動公佈（預定 ${when(w.publishesAt)}）；`);
        report.published.push(periodId);
        return;
      }
      report.blocked.push({ periodId, reasons });
      const detail = reasons.join('；');
      if (lastStop(deps, periodId) === detail) return;
      deps.repo.appendAudits([
        { at: new Date(deps.clock.now()).toISOString().slice(0, 19) + 'Z', actor: SYSTEM_ACTOR, action: BLOCKED_ACTION, target: periodId, detail },
      ]);
    });
  }
  return report;
}

const periodOf = (deps: Deps, w: RegistrationWindow): Period =>
  deps.repo.listPeriods().find((p) => p.id === w.periodId) ?? { id: w.periodId, startDate: w.startDate, endDate: w.endDate, status: 'scheduling' };

const lastStop = (deps: Deps, periodId: string): string | undefined =>
  deps.repo.listAuditsOf([periodId]).filter((a) => a.action === BLOCKED_ACTION).pop()?.detail;

function stoppedAsBefore(deps: Deps, periodId: string): string[] | null {
  const before = lastStop(deps, periodId);
  const w = before === undefined ? undefined : dueWindows(deps).find((x) => x.periodId === periodId);
  if (!w) return null;
  const { reasons } = checkForAutoPublish(deps, periodOf(deps, w));
  return reasons.length && reasons.join('；') === before ? reasons : null;
}

// ---- Close to the minute: the 10-minute trigger notes the coming due time, the every-minute one acts on it ----

/** One remembered instant (a Script Property in Apps Script), so the every-minute trigger needs no Sheet read. */
export interface DueNote {
  get(): string | null;
  set(value: string): void;
  clear(): void;
}

/** Longer than the 10 minutes between two runs, so at least one run before the due time notes it. */
const NOTE_AHEAD_MS = 25 * 60_000;

/** Called by the 10-minute trigger: notes the next 預定公佈 when it is near, forgets an old one. */
export function noteNextDue(deps: Deps, note: DueNote): void {
  const rules = loadRules(deps.repo);
  const now = deps.clock.now();
  const next = autoPublishOn(rules)
    ? windowsAround(deps, rules).map((w) => w.publishesAt).filter((t) => t > now && t <= now + NOTE_AHEAD_MS).sort((a, b) => a - b)[0]
    : undefined;
  if (next !== undefined) note.set(String(next));
  else if (note.get() !== null) note.clear();
}

/**
 * Called by the every-minute trigger. True once the noted time has come; the note is dropped only when `run`
 * succeeded, so a busy lock is tried again a minute later (the next 10-minute run drops it for good).
 */
export function runIfNoted(note: DueNote, now: number, run: () => void): boolean {
  const at = Number(note.get() ?? NaN);
  if (!(now >= at)) return false;
  run();
  note.clear();
  return true;
}
