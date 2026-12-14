import { BLOCKING_LEAVE_STATUSES, isRostered, type AnnualQuota, type IsoDate, type LeaveRequest, type Period, type Role, type Staff } from '../domain/types';
import { allocateAnnualLeave } from '../scheduler/annualLeave';
import type { SchedulerInput } from '../scheduler/types';
import type { Viewer } from './auth';
import { AppError } from './errors';
import type { Deps } from './ports';
import { defaultAnnualRemaining, loadRules } from './rules';

// 剩餘年假天數 (預排休): per period and person, how many 年假 days the person still has. The 主管 lowers it for
// people who already used some in the previous roster (default: Rules 預設剩餘年假天數 = 2, a missing row = the
// default, an explicit 0 = no auto placement). At 自動排班 the system deducts the 年假 days already entered by hand
// in the period (the ones a person or the 店長 / 主管 put on the 預排休 grid or the leave calendar):
//     to place = max(0, remaining − manual 年假)
// and places only that many on the days with the most spare people (src/scheduler/annualLeave.ts), as
// LeaveRequests rows with 來源 = 自動分配年假. A re-run drops the old auto rows and places them again; manual
// rows are never touched. More manual 年假 than remaining = an over-use warning (nothing is removed).

const DAY_MS = 86_400_000;
const isoSeconds = (ms: number) => new Date(ms).toISOString().slice(0, 19) + 'Z';
const ACTIVE = BLOCKING_LEAVE_STATUSES;

/** One person's 年假 account for a period, as the 預排休 page shows it. */
export interface AnnualAccount {
  /** 剩餘年假天數 (stored, or the default when there is no row). */
  remaining: number;
  /** True when the number is the default (no row yet). */
  isDefault: boolean;
  /** 年假 days entered by a person (not auto-placed), any blocking status. */
  manual: number;
  /** 年假 days the system placed. */
  auto: number;
  /** Still to be placed by the next 自動排班: max(0, remaining − manual). */
  toPlace: number;
  /** manual > remaining. */
  over: boolean;
}

export const toPlaceOf = (remaining: number, manual: number): number => Math.max(0, remaining - manual);

/** The accounts of every rostered person in `staff` for one period. */
export function annualAccounts(deps: Deps, periodId: string, startDate: IsoDate, endDate: IsoDate, staff: Staff[]): Map<string, AnnualAccount> {
  const fallback = defaultAnnualRemaining(loadRules(deps.repo));
  const rows = new Map(deps.repo.listAnnualQuota(periodId).map((q) => [q.staffId, q.days]));
  const leaves = deps.repo
    .listLeaves(startDate, endDate)
    .filter((l) => l.periodId === periodId && l.type === 'annual' && ACTIVE.includes(l.status));
  const out = new Map<string, AnnualAccount>();
  for (const s of staff) {
    if (!isRostered(s)) continue;
    const mine = leaves.filter((l) => l.staffId === s.id);
    const manual = mine.filter((l) => !l.auto).length;
    const remaining = rows.get(s.id) ?? fallback;
    out.set(s.id, { remaining, isDefault: !rows.has(s.id), manual, auto: mine.length - manual, toPlace: toPlaceOf(remaining, manual), over: manual > remaining });
  }
  return out;
}

export interface SetAnnualRemainingInput {
  periodId: string;
  staffId?: string;
  /** Whole number >= 0; blank = back to the default (the row is removed). */
  days?: string;
}

/** Sets (or, with blank days, resets) one person's 剩餘年假天數 for a period. 主管 only (checked by the caller). */
export function setAnnualRemaining(deps: Deps, viewer: Viewer, period: Pick<Period, 'id' | 'startDate' | 'endDate'>, input: SetAnnualRemainingInput): AnnualQuota | null {
  const raw = (input.days ?? '').trim();
  let days: number | null = null;
  if (raw !== '') {
    days = Number(raw);
    if (!/^\d+$/.test(raw) || !Number.isInteger(days) || days > Math.round((Date.parse(period.endDate) - Date.parse(period.startDate)) / DAY_MS) + 1) {
      throw new AppError('INVALID_INPUT', '剩餘年假天數要是 0 以上的整數，且不超過這一期的天數');
    }
  }
  return deps.repo.runExclusive(() => {
    const person = deps.repo.listStaff().find((s) => s.id === input.staffId);
    if (!person) throw new AppError('NOT_FOUND', '名單上沒有這個人');
    if (!isRostered(person)) throw new AppError('FORBIDDEN', `${person.name} 不參與排班（Staff 分頁「參與排班」= 否），不用設定年假`);
    const published = deps.repo.listPeriods().find((p) => p.id === period.id)?.status === 'published';
    if (published) throw new AppError('ALREADY', '這一期已發佈，剩餘年假天數不能再改');
    const rows = deps.repo.listAnnualQuota(period.id);
    const before = rows.find((q) => q.staffId === person.id)?.days;
    const next = rows.filter((q) => q.staffId !== person.id);
    const row: AnnualQuota | null = days === null ? null : { periodId: period.id, staffId: person.id, days };
    if (row) next.push(row);
    deps.repo.replacePeriodAnnualQuota(period.id, next);
    deps.repo.appendAudits([
      {
        at: isoSeconds(deps.clock.now()),
        actor: viewer.email,
        action: '預排休：剩餘年假天數',
        target: `${person.id} ${period.id}`,
        detail: `${before === undefined ? '預設' : before} → ${row ? row.days : '預設'}`,
      },
    ]);
    return row;
  });
}

export interface AnnualWarning {
  staffId: string;
  name: string;
  /** 剩餘年假天數. */
  remaining: number;
  /** 年假 days entered by hand. */
  manual: number;
  /** Days the system could place (this run). */
  placed: number;
  /** Days that had to be placed (max(0, remaining − manual)). */
  wanted: number;
  /** 'short' = fewer valid days than needed; 'over' = more manual 年假 than remaining. */
  kind: 'short' | 'over';
}

/**
 * Runs the placement for `input` (whose leaves must NOT contain the old auto rows) and returns the rows to
 * add plus the warnings. Pure with respect to the repository except for reading the accounts.
 */
export function planAutoAnnual(
  deps: Deps,
  period: Period,
  input: SchedulerInput,
  /** The daily 休假上限 of a role on a date (Rules; leave.ts `dailyCap`). */
  dailyCap: (role: Role, date: IsoDate) => number,
): { rows: LeaveRequest[]; warnings: AnnualWarning[] } {
  const accounts = annualAccounts(deps, period.id, period.startDate, period.endDate, input.staff);
  const toPlace = new Map([...accounts].map(([id, a]) => [id, a.toPlace]));
  const result = allocateAnnualLeave(input, toPlace, dailyCap);
  const now = deps.clock.now();
  const rows: LeaveRequest[] = result.placements.map((p) => ({
    id: `${period.id}-${p.staffId}-${p.date}-auto-${now}`,
    periodId: period.id,
    staffId: p.staffId,
    date: p.date,
    type: 'annual',
    status: 'approved',
    submittedAt: isoSeconds(now),
    cancelledAt: null,
    auto: true,
  }));
  const name = (id: string) => input.staff.find((s) => s.id === id)?.name ?? id;
  const warnings: AnnualWarning[] = [];
  for (const [id, a] of accounts) {
    if (a.over) warnings.push({ staffId: id, name: name(id), remaining: a.remaining, manual: a.manual, placed: 0, wanted: 0, kind: 'over' });
  }
  for (const f of result.shortfalls) {
    const a = accounts.get(f.staffId)!;
    warnings.push({ staffId: f.staffId, name: name(f.staffId), remaining: a.remaining, manual: a.manual, placed: f.placed, wanted: f.wanted, kind: 'short' });
  }
  return { rows, warnings };
}

/** Text of one warning (期別 / 人員 / 缺幾天), for the draft panel and the audit log. */
export function annualWarningText(periodId: string, w: AnnualWarning): string {
  return w.kind === 'over'
    ? `${periodId} ${w.name} 已手動排 ${w.manual} 天年假，超過剩餘 ${w.remaining} 天`
    : `${periodId} ${w.name} 年假缺 ${w.wanted - w.placed} 天（要排 ${w.wanted} 天，只找到 ${w.placed} 天人夠的日子）`;
}
