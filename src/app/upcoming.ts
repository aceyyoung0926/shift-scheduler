import type { IsoDate, LeaveRequest, LeaveStatus, Period, PeriodStatus } from '../domain/types';
import { windowsAround, type RegistrationWindow } from './leave';
import { publishDueText, when } from './notify';
import type { Deps } from './ports';
import { loadRules } from './rules';

// What colleagues see of a period whose roster is not out: the ordinary calendar with the registered leave.
// NOTHING here (or in the callers' unpublished branch) may read the roster of such a period or depend on it:
// a draft must not be sent, nor be deducible from who is listed, a count, a status or a machine-placed 年假.

/** Attached to an answer that holds days without a published roster. */
export interface UnpublishedInfo {
  /** 「班表尚未公佈，預計 12/29（二）13:00 公佈」. */
  text: string;
  /** Epoch ms the roster is due (null = not known yet): from then on the app looks for it by itself. */
  publishesAt: number | null;
}

/** Leave in effect, as on the published roster. */
const SHOWN: readonly LeaveStatus[] = ['active', 'approved'];

/**
 * Leave a colleague may see before the roster is out: entered by a person and in effect. 年假 placed by 補排年假
 * (`auto`) belongs to the draft: its days are chosen from the draft's head counts.
 */
export const isRegisteredLeave = (l: LeaveRequest): boolean => SHOWN.includes(l.status) && !l.auto;

/**
 * The periods a colleague can turn to: the stored ones plus the coming ones of the fixed cycle (up to 3 after
 * the current one) that have no row in the Periods tab yet. Computed only; nothing is written.
 * A period that ended without ever being published is left out.
 */
export function calendarPeriods(deps: Deps): Period[] {
  const stored = deps.repo.listPeriods();
  if (!stored.length) return [];
  const today = deps.clock.today();
  const first = stored.map((p) => p.startDate).sort()[0];
  const coming = windowsAround(deps, loadRules(deps.repo))
    .filter((w) => w.startDate >= first && !stored.some((p) => p.startDate <= w.endDate && w.startDate <= p.endDate))
    .map((w): Period => ({ id: w.periodId, startDate: w.startDate, endDate: w.endDate, status: 'notOpen' }));
  return [...stored, ...coming]
    .filter((p) => p.status === 'published' || p.endDate >= today)
    .sort((a, b) => a.startDate.localeCompare(b.startDate));
}

/** The registration timetable of a period, by its first day. */
const windowOf = (deps: Deps, startDate: IsoDate): RegistrationWindow | undefined =>
  windowsAround(deps, loadRules(deps.repo)).find((w) => w.startDate === startDate);

/** Status told to colleagues, from the timetable alone: the stored one moves when somebody drafts early. */
export function publicStatus(deps: Deps, period: Period): PeriodStatus {
  if (period.status === 'published') return 'published';
  const state = windowOf(deps, period.startDate)?.state;
  return state === 'before' ? 'notOpen' : state === 'open' ? 'registering' : 'scheduling';
}

/** `period` undefined = days no known period covers yet. */
export function unpublishedInfo(deps: Deps, period: Period | undefined): UnpublishedInfo {
  const w = period && windowOf(deps, period.startDate);
  if (!w) return { text: '班表尚未公佈', publishesAt: null };
  const due = publishDueText(deps, w);
  const text = due.startsWith('尚未公佈') ? `班表${due}` : `班表尚未公佈，${due}`;
  return { text: w.state === 'before' ? `${text}（休假登記 ${when(w.opensAt)} 開放）` : text, publishesAt: w.publishesAt };
}
