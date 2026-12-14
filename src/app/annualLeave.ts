import { addDays } from '../domain/dates';
import { ANNUAL_PER_SEASON, inSeason, seasonOverlapping, type AnnualSeason } from '../domain/annualSeason';
import {
  BLOCKING_LEAVE_STATUSES,
  isRegular,
  isRostered,
  type IsoDate,
  type LeaveRequest,
  type Period,
  type Staff,
} from '../domain/types';
import { planAnnualFill } from '../scheduler/annualFill';
import { loadRequirements } from './requirements';
import type { Viewer } from './auth';
import { AppError } from './errors';
import type { Deps } from './ports';
import { annualSeasonWeeks, loadRules } from './rules';

// 年假 (owner decision 2026-12-14, replaces the #96 auto placement):
//  - 年假季 = 初一 − N1 weeks … 初一 + N2 weeks (Rules 年假季：初一前／後幾週, default 6 / 6; 初一 = the SpecialDays
//    row whose 說明 ends in 初一). Each person has 2 distributable 年假 days per season.
//  - 剩餘年假天數 of a person, seen from one period = 2 − the 年假 days (any blocking status: pre-scheduled,
//    pending or approved) the system holds in the season OUTSIDE that period, plus the 主管's adjustment (the
//    override). 已預排年假 = the person's 年假 days in the period AND the season. 待補 = max(0, 剩餘 − 已預排),
//    0 for 本季保留.
//  - Counting window (owner 2026-12-14): all 年假 counted above (已預排, 剩餘, 待補) comes from countStart(season) …
//    season end, i.e. whole periods: the period containing the season's first day counts from its first day. 補排
//    still only PLACES days inside the season ∩ the period.
//  - 自動排班 never places 年假; the 主管's 補排年假 button writes them into the draft (`fillAnnual`).

const isoSeconds = (ms: number) => new Date(ms).toISOString().slice(0, 19) + 'Z';
const ACTIVE = BLOCKING_LEAVE_STATUSES;
/** Largest 剩餘年假天數 the 主管 can type (a sanity bound, not a rule). */
const MAX_REMAINING = 31;

/** The 年假季 that overlaps the period, or null when the period lies outside every season. */
export function seasonFor(deps: Deps, period: Pick<Period, 'startDate' | 'endDate'>): AnnualSeason | null {
  const { before, after } = annualSeasonWeeks(loadRules(deps.repo));
  const specials = deps.repo.listSpecialDays(addDays(period.startDate, -7 * after), addDays(period.endDate, 7 * before));
  return seasonOverlapping(specials, before, after, period.startDate, period.endDate);
}

/**
 * First day of the 年假 counting window of a season (owner 2026-12-14): the START of the period that contains the
 * season's first day, so a period that overlaps the season start is counted whole (年假 taken before the season
 * proper but inside that period count). The window ends on the season's last day. No such period = the season start.
 */
export function countStart(deps: Deps, season: AnnualSeason): IsoDate {
  const p = deps.repo.listPeriods().find((x) => x.startDate <= season.startDate && x.endDate >= season.startDate);
  return p ? p.startDate : season.startDate;
}

/** One person's 年假 line for a period (the 年假 section of the stats page and the 補排年假 popup). */
export interface AnnualRow {
  staffId: string;
  name: string;
  /** 剩餘年假天數 (automatic value + the 主管's adjustment, never below 0). */
  remaining: number;
  /** True when the 主管 overwrote the automatic value. */
  overridden: boolean;
  /** 已預排年假: 年假 days of the period inside the season. */
  scheduled: number;
  /** 本季保留. */
  reserve: boolean;
  /** 待補天數: max(0, remaining − scheduled), 0 when 本季保留. */
  toFill: number;
}

export interface AnnualSection {
  periodId: string;
  startDate: IsoDate;
  endDate: IsoDate;
  /** Null: the period is outside every 年假季 (no rows). */
  season: { chuyi: IsoDate; startDate: IsoDate; endDate: IsoDate; countStartDate: IsoDate } | null;
  perSeason: number;
  /** The viewer may edit 剩餘 and 本季保留 (the 主管). */
  canEdit: boolean;
  /** The period is published (補排 not possible). */
  published: boolean;
  rows: AnnualRow[];
}

/** Pure part: the numbers of one person. */
export function annualNumbers(opts: { usedOutside: number; scheduled: number; adjust: number; reserve: boolean }): { remaining: number; toFill: number } {
  const remaining = Math.max(0, ANNUAL_PER_SEASON - opts.usedOutside + opts.adjust);
  return { remaining, toFill: opts.reserve ? 0 : Math.max(0, remaining - opts.scheduled) };
}

/** The rows of every rostered person in `staff` for one period (empty without a season). */
export function annualRows(deps: Deps, period: Pick<Period, 'id' | 'startDate' | 'endDate'>, staff: Staff[], season: AnnualSeason | null = seasonFor(deps, period)): AnnualRow[] {
  return annualDetail(deps, period, staff, season).map((d) => d.row);
}

/** `annualRows` plus the automatic value (without the 主管's adjustment), which `setAnnual` needs. */
function annualDetail(deps: Deps, period: Pick<Period, 'id' | 'startDate' | 'endDate'>, staff: Staff[], season: AnnualSeason | null): { row: AnnualRow; auto: number }[] {
  if (!season) return [];
  const settings = new Map(deps.repo.listAnnualQuota(season.key).map((q) => [q.staffId, q]));
  const annual = deps.repo
    .listLeaves(countStart(deps, season), season.endDate)
    .filter((l) => l.type === 'annual' && ACTIVE.includes(l.status));
  return staff
    .filter(isRostered)
    .map((s) => {
      const days = new Set(annual.filter((l) => l.staffId === s.id).map((l) => l.date));
      const inPeriod = [...days].filter((d) => d >= period.startDate && d <= period.endDate).length;
      const usedOutside = days.size - inPeriod;
      const q = settings.get(s.id);
      const adjust = q?.days ?? 0;
      const reserve = !!q?.reserve;
      const n = annualNumbers({ usedOutside, scheduled: inPeriod, adjust, reserve });
      const auto = annualNumbers({ usedOutside, scheduled: inPeriod, adjust: 0, reserve: false }).remaining;
      return { auto, row: { staffId: s.id, name: s.name, remaining: n.remaining, overridden: adjust !== 0, scheduled: inPeriod, reserve, toFill: n.toFill } };
    });
}

/** The 年假 section for one period; colleagues get only their own row. */
export function getAnnualSection(deps: Deps, viewer: Viewer, period: Period): AnnualSection {
  const season = seasonFor(deps, period);
  const staff = deps.repo.listStaff().filter((s) => viewer.isAdmin || s.id === viewer.staffId);
  return {
    periodId: period.id,
    startDate: period.startDate,
    endDate: period.endDate,
    season: season ? { chuyi: season.chuyi, startDate: season.startDate, endDate: season.endDate, countStartDate: countStart(deps, season) } : null,
    perSeason: ANNUAL_PER_SEASON,
    canEdit: viewer.isOwner,
    published: period.status === 'published',
    rows: annualRows(deps, period, staff, season),
  };
}

export interface SetAnnualInput {
  staffId?: string;
  /** New 剩餘年假天數 (whole number ≥ 0); blank = back to the automatic value; undefined = unchanged. */
  days?: string;
  /** 本季保留: 'yes' | 'no'; undefined = unchanged. */
  reserve?: string;
}

/** Sets one person's 剩餘 (override) and / or 本季保留 for the season of `period`. The caller checks the 主管. */
export function setAnnual(deps: Deps, viewer: Viewer, period: Period, input: SetAnnualInput): AnnualRow {
  const raw = input.days?.trim();
  let days: number | null | undefined;
  if (raw === undefined) days = undefined;
  else if (raw === '') days = null;
  else {
    days = Number(raw);
    if (!/^\d+$/.test(raw) || days > MAX_REMAINING) throw new AppError('INVALID_INPUT', `剩餘年假天數要是 0～${MAX_REMAINING} 的整數`);
  }
  if (input.reserve !== undefined && input.reserve !== 'yes' && input.reserve !== 'no') throw new AppError('INVALID_INPUT', '本季保留只能是 yes 或 no');
  return deps.repo.runExclusive(() => {
    const person = deps.repo.listStaff().find((s) => s.id === input.staffId);
    if (!person) throw new AppError('NOT_FOUND', '名單上沒有這個人');
    if (!isRostered(person)) throw new AppError('FORBIDDEN', `${person.name} 不參與排班（Staff 分頁「參與排班」= 否），不用設定年假`);
    const season = seasonFor(deps, period);
    if (!season) throw new AppError('INVALID_INPUT', '這一期不在年假季內（SpecialDays 沒有落在附近的初一）');
    const rows = deps.repo.listAnnualQuota(season.key);
    const old = rows.find((q) => q.staffId === person.id);
    const { row: before, auto: autoRemaining } = annualDetail(deps, period, [person], season)[0];
    let adjust = old?.days ?? 0;
    if (days === null) adjust = 0;
    else if (days !== undefined) adjust = days - autoRemaining;
    const reserve = input.reserve === undefined ? !!old?.reserve : input.reserve === 'yes';
    const next = rows.filter((q) => q.staffId !== person.id);
    if (adjust !== 0 || reserve) next.push({ season: season.key, staffId: person.id, days: adjust, reserve });
    deps.repo.replaceSeasonAnnualQuota(season.key, next);
    const after = annualRows(deps, period, [person], season)[0];
    deps.repo.appendAudits([
      {
        at: isoSeconds(deps.clock.now()),
        actor: viewer.email,
        action: '年假：設定',
        target: `${person.id} ${season.key}`,
        detail: `剩餘 ${before.remaining} → ${after.remaining}${before.reserve !== after.reserve ? `；本季保留 ${before.reserve ? '是' : '否'} → ${after.reserve ? '是' : '否'}` : ''}`,
      },
    ]);
    return after;
  });
}

// ---- 補排年假 ----

export interface AnnualFillPlan {
  periodId: string;
  /** Rows with 待補 / default 這期補幾天 for the popup (everyone rostered; toFill 0 = nothing to do). */
  rows: (AnnualRow & { suggested: number })[];
}

/** The default 「這期補幾天」: 1 when something is due, 0 for 本季保留 / nothing due; never above 待補. */
export const suggestedFill = (row: Pick<AnnualRow, 'toFill'>): number => (row.toFill >= 1 ? 1 : 0);

function draftPeriod(deps: Deps, period: Period): Period {
  const stored = deps.repo.listPeriods().find((p) => p.id === period.id);
  if (!stored) throw new AppError('NOT_FOUND', '這一期還沒有草稿，請先自動排班');
  if (stored.status === 'published') throw new AppError('ALREADY', '這一期已發佈，不能補排年假');
  if (!deps.repo.listRoster(stored.startDate, stored.endDate).some((e) => e.periodId === stored.id)) {
    throw new AppError('NOT_FOUND', '這一期還沒有草稿，請先自動排班');
  }
  return stored;
}

/** What the 補排年假 popup shows. Draft only. */
export function previewAnnualFill(deps: Deps, period: Period): AnnualFillPlan {
  const p = draftPeriod(deps, period);
  const season = seasonFor(deps, p);
  if (!season) throw new AppError('INVALID_INPUT', '這一期不在年假季內，沒有可補排的年假');
  const rows = annualRows(deps, p, deps.repo.listStaff(), season).map((r) => ({ ...r, suggested: suggestedFill(r) }));
  return { periodId: p.id, rows };
}

export interface AnnualFillResult {
  periodId: string;
  placed: { staffId: string; name: string; date: IsoDate }[];
  /** Asked for more days than had a valid day. */
  shortfalls: { staffId: string; name: string; wanted: number; placed: number }[];
}

/**
 * Writes 年假 into the draft: per person `fill[staffId]` days (0 ≤ n ≤ 待補), on the days with the most people
 * working (see `planAnnualFill`). Each day becomes a 年假 LeaveRequests row (approved, 來源 = 自動分配年假) and the
 * person's roster entry of that day is removed; nobody else changes. The caller checks the 主管.
 */
export function fillAnnual(deps: Deps, viewer: Viewer, period: Period, fill: Record<string, number>): AnnualFillResult {
  return deps.repo.runExclusive(() => {
    const p = draftPeriod(deps, period);
    const season = seasonFor(deps, p);
    if (!season) throw new AppError('INVALID_INPUT', '這一期不在年假季內，沒有可補排的年假');
    const staff = deps.repo.listStaff().filter((s) => isRostered(s) && (!s.startDate || s.startDate <= p.endDate) && (!s.endDate || s.endDate >= p.startDate));
    const rows = new Map(annualRows(deps, p, staff, season).map((r) => [r.staffId, r]));
    const wanted = new Map<string, number>();
    for (const [id, n] of Object.entries(fill)) {
      const row = rows.get(id);
      if (!row) throw new AppError('NOT_FOUND', '名單上沒有這個人（或不參與排班）');
      if (!Number.isInteger(n) || n < 0) throw new AppError('INVALID_INPUT', `${row.name} 的天數要是 0 以上的整數`);
      if (n > row.toFill) throw new AppError('INVALID_INPUT', row.reserve ? `${row.name} 本季保留，不補排年假` : `${row.name} 最多只能補 ${row.toFill} 天`);
      if (n > 0) wanted.set(id, n);
    }
    if (!wanted.size) return { periodId: p.id, placed: [], shortfalls: [] };

    const allRoster = deps.repo.listRoster(p.startDate, p.endDate).filter((e) => e.periodId === p.id);
    const leaves = deps.repo.listLeaves(p.startDate, p.endDate).filter((l) => ACTIVE.includes(l.status));
    const annualDays = new Map<string, IsoDate[]>();
    for (const l of leaves) if (l.type === 'annual') annualDays.set(l.staffId, [...(annualDays.get(l.staffId) ?? []), l.date]);
    const dates: IsoDate[] = [];
    for (let d = p.startDate; d <= p.endDate; d = addDays(d, 1)) if (inSeason(season, d)) dates.push(d);

    const plan = planAnnualFill({
      dates,
      staff,
      roster: allRoster,
      off: new Set(leaves.map((l) => `${l.staffId}/${l.date}`)),
      annualDays,
      specialDays: deps.repo.listSpecialDays(p.startDate, p.endDate),
      requirements: loadRequirements(deps.repo),
      wanted,
    });

    const now = deps.clock.now();
    const newLeaves: LeaveRequest[] = plan.placements.map((x) => ({
      id: `${p.id}-${x.staffId}-${x.date}-auto-${now}`,
      periodId: p.id,
      staffId: x.staffId,
      date: x.date,
      type: 'annual',
      status: 'approved',
      submittedAt: isoSeconds(now),
      cancelledAt: null,
      auto: true,
    }));
    const taken = new Set(plan.placements.map((x) => `${x.staffId}/${x.date}`));
    deps.repo.replacePeriodRoster(
      p.id,
      allRoster.filter((e) => !(isRegular(e) && taken.has(`${e.staffId}/${e.date}`))),
    );
    if (newLeaves.length) deps.repo.addLeaves(newLeaves);
    const name = (id: string) => rows.get(id)?.name ?? id;
    deps.repo.appendAudits(
      plan.placements.map((x) => ({
        at: isoSeconds(now),
        actor: viewer.email,
        action: '補排年假',
        target: `${x.staffId} ${x.date}`,
        detail: `${p.id} ${name(x.staffId)}`,
      })),
    );
    return {
      periodId: p.id,
      placed: plan.placements.map((x) => ({ ...x, name: name(x.staffId) })),
      shortfalls: plan.shortfalls.map((s) => ({ ...s, name: name(s.staffId) })),
    };
  });
}
