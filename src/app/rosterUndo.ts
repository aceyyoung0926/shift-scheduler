import { isRegular, isRostered, type AnnualFillRecord, type IsoDate, type LeaveRequest, type Period, type RosterEntry } from '../domain/types';
import { accountEmails, type Viewer } from './auth';
import { AppError } from './errors';
import type { Deps } from './ports';
import { SNAPSHOT_KEEP, SNAPSHOT_MAX_CHARS, encodeSnapshot } from './rosterSnapshot';
import { titleNames } from './titleNames';

// The versions 「退回上一個版本」 goes back to: taking one before a change, and what going back would do. 補排年假 is a
// version like any other change, but it also writes 年假 registrations: its snapshot lists them (`fill`), so 退回 can
// take exactly those back and nothing a person registered, or changed, themselves.

/** A 年假 of a 補排 that 退回 leaves alone, and why. */
export interface KeptAnnual {
  name: string;
  date: IsoDate;
  why: string;
}

/** What 退回 does to the 年假 of the 補排年假 it goes back over. */
export interface AnnualUndo {
  /** 年假 registrations it cancels. */
  days: number;
  /** Changed since the 補排: these stay as they are, registration and that person's roster of the day. */
  kept: KeptAnnual[];
}

/** The newest snapshot of a draft: 退回 puts back the draft as it was right before `action` at `at`. */
export interface UndoInfo {
  /** ISO 8601 (with milliseconds): also names the snapshot, so a 退回 never takes a newer one by surprise. */
  at: string;
  /** 自動排班 / 重新自動排班 / 手動調整 / 拖曳後儲存 / 補排年假. */
  action: string;
  /** Name of who did it (their email when not on the staff list). */
  by: string;
  /** Snapshots left, this one included (how many times 退回 can be pressed in a row). */
  count: number;
  /** Only when that change was a 補排年假. */
  annual?: AnnualUndo;
}

const unrosteredIds = (deps: Deps): Set<string> => new Set(deps.repo.listStaff().filter((s) => !isRostered(s)).map((s) => s.id));

const periodRows = (deps: Deps, p: Period): RosterEntry[] => deps.repo.listRoster(p.startDate, p.endDate).filter((e) => e.periodId === p.id);

/** Roster rows of people who take part in the roster; rows of 參與排班 = 否 accounts are hidden, not deleted. */
export const periodRoster = (deps: Deps, p: Period): RosterEntry[] => {
  const out = unrosteredIds(deps);
  return periodRows(deps, p).filter((e) => !out.has(e.staffId));
};

/** Rows of hidden accounts: a rewrite of the period's roster carries them along untouched. */
export const hiddenRoster = (deps: Deps, p: Period): RosterEntry[] => {
  const out = unrosteredIds(deps);
  return periodRows(deps, p).filter((e) => out.has(e.staffId));
};

/**
 * Before a change to an unpublished draft: keeps a copy of it (roster rows of rostered staff + RosterNotes) in
 * RosterSnapshots, the newest SNAPSHOT_KEEP per period. Call inside the write lock. A published period gets none
 * (退回 is for drafts only).
 */
export function snapshotDraft(deps: Deps, viewer: Viewer, period: Period, action: string, fill?: AnnualFillRecord): void {
  if (period.status === 'published') return;
  const roster = periodRoster(deps, period);
  const notes = deps.repo.listRosterNotes(period.id);
  if (encodeSnapshot(roster, notes, fill).length > SNAPSHOT_MAX_CHARS) {
    // Without its own version, 退回 would undo an older change and leave the 年假 standing.
    if (fill) throw new AppError('INVALID_INPUT', '這份草稿的資料太多，沒辦法先存版本，所以沒有補排年假');
    // Never blocks the change itself; 退回 then skips this step (its confirm names the older time and action).
    console.warn(`roster snapshot of ${period.id} too large, not kept`);
    return;
  }
  let at = new Date(deps.clock.now()).toISOString();
  // Two changes within the same millisecond would share a name: keep each one distinct and in order.
  const prev = deps.repo.listRosterSnapshots(period.id).map((x) => x.at);
  while (prev.some((p) => p >= at)) at = new Date(Date.parse(at) + 1).toISOString();
  deps.repo.addRosterSnapshot({ periodId: period.id, at, action, actor: viewer.email, roster, notes, ...(fill ? { fill } : {}) }, SNAPSHOT_KEEP);
}

const LEAVE_NAME = { designated: '指定休假', special: '特休', annual: '年假' } as const;
const ACTIVE: LeaveRequest['status'][] = ['active', 'pending', 'approved'];
const cellKey = (x: { staffId: string; date: IsoDate }) => `${x.staffId}/${x.date}`;

/** Sorts the 年假 of a 補排 into those still exactly as written (`undo`) and those changed since (`kept`). */
function sortFill(deps: Deps, period: Period, fill: AnnualFillRecord): { undo: LeaveRequest[]; kept: (KeptAnnual & { staffId: string })[] } {
  const all = deps.repo.listLeaves(period.startDate, period.endDate).filter((l) => l.periodId === period.id);
  const staff = new Map(deps.repo.listStaff().map((s) => [s.id, s.name]));
  const undo: LeaveRequest[] = [];
  const kept: (KeptAnnual & { staffId: string })[] = [];
  for (const x of fill.leaves) {
    const row = all.find((l) => l.id === x.id);
    const other = all.find((l) => l.id !== x.id && l.staffId === x.staffId && l.date === x.date && ACTIVE.includes(l.status));
    if (row && !other && row.status === 'approved' && row.type === 'annual' && row.auto && row.staffId === x.staffId && row.date === x.date) undo.push(row);
    // Never written (the 補排 broke off halfway): only the roster has to go back.
    else if (!row && !other) continue;
    else {
      const why = other ? `已改登記${LEAVE_NAME[other.type]}` : row!.status === 'cancelled' ? '年假已取消' : '登記已改過';
      kept.push({ staffId: x.staffId, name: staff.get(x.staffId) ?? x.staffId, date: x.date, why });
    }
  }
  return { undo, kept };
}

const plain = (k: KeptAnnual): KeptAnnual => ({ name: k.name, date: k.date, why: k.why });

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
  const info: UndoInfo = { at: last.at, action: last.action, by, count: list.length };
  if (!last.fill) return info;
  const { undo, kept } = sortFill(deps, period, last.fill);
  return { ...info, annual: { days: undo.length, kept: kept.map(plain) } };
}

/**
 * Puts the draft of `period` back to its newest snapshot (which must be the one taken at `at`, when given) and removes
 * that snapshot. Call inside the write lock. For a 補排年假 its 年假 are cancelled and the 休早班 / 休晚班 marks they
 * replaced put back; whatever was changed since stays, with that person's roster of the day as it is now.
 */
export function restoreNewest(deps: Deps, viewer: Viewer, period: Period, at?: string): AnnualUndo | undefined {
  const list = deps.repo.listRosterSnapshots(period.id);
  const last = list[list.length - 1];
  if (!last) throw new AppError('NOT_FOUND', '沒有可以退回的版本');
  if (at && at !== last.at) throw new AppError('ALREADY', '班表剛剛又有變更，請重新整理後再退回');
  const sorted = last.fill ? sortFill(deps, period, last.fill) : null;
  const keep = new Set(sorted?.kept.map(cellKey));
  const hidden = unrosteredIds(deps);
  const now = new Date(deps.clock.now()).toISOString().slice(0, 19) + 'Z';

  // The snapshot goes last: a restore that broke off can simply be pressed again.
  deps.repo.replacePeriodRoster(period.id, [
    ...hiddenRoster(deps, period),
    ...last.roster.filter((e) => !hidden.has(e.staffId) && !(isRegular(e) && keep.has(cellKey(e)))).map((e) => ({ ...e, periodId: period.id })),
    ...(keep.size ? periodRoster(deps, period).filter((e) => isRegular(e) && keep.has(cellKey(e))) : []),
  ]);
  deps.repo.replaceRosterNotes(period.id, last.notes.map((n) => ({ ...n, periodId: period.id })));
  if (sorted && last.fill) {
    if (sorted.undo.length) deps.repo.updateLeaves(sorted.undo.map((l) => ({ ...l, status: 'cancelled' as const, cancelledAt: now })));
    const gone = new Set(sorted.undo.map(cellKey));
    const there = new Set(deps.repo.listUnavailability(period.startDate, period.endDate).filter((u) => u.periodId === period.id).map(cellKey));
    const marks = last.fill.marks.filter((m) => gone.has(cellKey(m)) && !there.has(cellKey(m)));
    if (marks.length) deps.repo.addUnavailability(marks.map((m) => ({ ...m, periodId: period.id })));
  }
  deps.repo.removeRosterSnapshots(period.id, last.at);
  const kept = sorted?.kept ?? [];
  const annual = sorted
    ? `；取消這次補排的年假 ${sorted.undo.length} 天${kept.length ? `；補排後改過、沒有動：${kept.map((k) => `${k.name} ${k.date}（${k.why}）`).join('、')}` : ''}`
    : '';
  deps.repo.appendAudits([
    {
      at: now,
      actor: viewer.email,
      action: '退回上一個版本',
      target: period.id,
      detail: `退回到 ${last.at}「${last.action}」之前（${last.roster.length} 格）${annual}`,
    },
    ...(sorted?.undo ?? []).map((l) => ({ at: now, actor: viewer.email, action: '補排年假：退回', target: `${l.staffId} ${l.date}`, detail: l.id })),
  ]);
  return sorted ? { days: sorted.undo.length, kept: kept.map(plain) } : undefined;
}
