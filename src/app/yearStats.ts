import { isRegular, type IsoDate, type LeaveStatus, type LeaveType, type Role, type Staff } from '../domain/types';
import { countsAsWeekend } from '../scheduler/days';
import type { Viewer } from './auth';
import { AppError } from './errors';
import type { Deps } from './ports';

export interface YearRow {
  staffId: string;
  name: string;
  role: Role;
  isMe: boolean;
  /** Days worked on 國定假日. */
  holidayDays: number;
  /** Days worked on 加班日. */
  overtimeDays: number;
  /** Saturdays and Sundays worked; holidays and overtime days do not count (plan §3.6). */
  weekendDays: number;
  /** Days worked, overtime days included. */
  totalDays: number;
  /** Leave days in effect (active / approved) by kind: 特休, 年假, and every other kind (指定休假). */
  specialLeave: number;
  annualLeave: number;
  otherLeave: number;
}

export interface YearStats {
  year: number;
  /** Years the viewer may open (those with a published roster, plus this year), ascending. */
  years: number[];
  /** Last date of the year covered by a published roster, or null if none yet. */
  through: IsoDate | null;
  /**
   * Colleagues: only their own row (empty for someone not on the roster).
   * Manager: everyone, ranked by holiday days, then overtime days, then total days.
   */
  rows: YearRow[];
}

const ROLE_ORDER: Record<Role, number> = { pharmacist: 0, assistant: 1 };
/** Leave that is in effect, as on the published roster. */
const IN_EFFECT: readonly LeaveStatus[] = ['active', 'approved'];

/**
 * Calendar-year totals for the year-end review (plan §5): holiday days,
 * overtime days, weekend days and total days, plus leave days by kind,
 * counted from published periods only. A period that spans New Year is split by date.
 */
export function getYearStats(deps: Deps, viewer: Viewer, input: { year?: string } = {}): YearStats {
  const thisYear = Number(deps.clock.today().slice(0, 4));
  const year = input.year ? Number(input.year) : thisYear;
  if (!Number.isInteger(year) || year < 2000 || year > 2100) throw new AppError('INVALID_INPUT', '年份格式不正確');

  const published = deps.repo.listPeriods().filter((p) => p.status === 'published');
  const years = new Set<number>([thisYear]);
  for (const p of published) {
    for (let y = Number(p.startDate.slice(0, 4)); y <= Number(p.endDate.slice(0, 4)); y++) years.add(y);
  }

  const from = `${year}-01-01`;
  const to = `${year}-12-31`;
  const publishedIds = new Set(published.map((p) => p.id));
  const roster = deps.repo.listRoster(from, to).filter((e) => publishedIds.has(e.periodId) && isRegular(e));
  const specials = new Map(deps.repo.listSpecialDays(from, to).map((d) => [d.date, d]));
  const leaveDays = new Map<string, Map<IsoDate, LeaveType>>();
  for (const l of deps.repo.listLeaves(from, to)) {
    if (!publishedIds.has(l.periodId) || !IN_EFFECT.includes(l.status)) continue;
    if (!leaveDays.has(l.staffId)) leaveDays.set(l.staffId, new Map());
    leaveDays.get(l.staffId)!.set(l.date, l.type);
  }

  const staff = deps.repo.listStaff();
  const sheetOrder = new Map(staff.map((s, i) => [s.id, i]));
  const workedBy = new Map<string, Set<IsoDate>>();
  for (const e of roster) {
    if (!workedBy.has(e.staffId)) workedBy.set(e.staffId, new Set());
    workedBy.get(e.staffId)!.add(e.date);
  }
  const employedDuring = (s: Staff) => (!s.startDate || s.startDate <= to) && (!s.endDate || s.endDate >= from);

  const listed = viewer.isAdmin
    ? staff.filter((s) => workedBy.has(s.id) || employedDuring(s))
    : staff.filter((s) => s.id === viewer.staffId);

  const rows = listed.map((s): YearRow => {
    const worked = [...(workedBy.get(s.id) ?? [])];
    const leaves = [...(leaveDays.get(s.id)?.values() ?? [])];
    return {
      staffId: s.id,
      name: s.name,
      role: s.role,
      isMe: s.id === viewer.staffId,
      holidayDays: worked.filter((d) => specials.get(d)?.kind === 'holiday').length,
      overtimeDays: worked.filter((d) => specials.get(d)?.kind === 'overtime').length,
      weekendDays: worked.filter((d) => countsAsWeekend(specials.get(d), d)).length,
      totalDays: worked.length,
      specialLeave: leaves.filter((t) => t === 'special').length,
      annualLeave: leaves.filter((t) => t === 'annual').length,
      otherLeave: leaves.filter((t) => t !== 'special' && t !== 'annual').length,
    };
  });
  rows.sort(
    (a, b) =>
      b.holidayDays - a.holidayDays ||
      b.overtimeDays - a.overtimeDays ||
      b.totalDays - a.totalDays ||
      ROLE_ORDER[a.role] - ROLE_ORDER[b.role] ||
      sheetOrder.get(a.staffId)! - sheetOrder.get(b.staffId)!,
  );

  const through = roster.reduce<IsoDate | null>((max, e) => (max === null || e.date > max ? e.date : max), null);
  return { year, years: [...years].sort((a, b) => a - b), through, rows };
}

const ROLE_LABEL: Record<Role, string> = { pharmacist: '藥師', assistant: '助理' };

/** The manager's download: one row per person, UTF-8 with a BOM so Excel reads the Chinese. */
export function yearStatsCsv(stats: YearStats): string {
  const cell = (v: string | number) => {
    const s = String(v);
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [
    ['排名', '姓名', '職務', '國定假日上班', '加班天數', '週末天數', '總上班天數', '特休', '年假', '其他假別'],
    ...stats.rows.map((r, i) => [
      i + 1,
      r.name,
      ROLE_LABEL[r.role],
      r.holidayDays,
      r.overtimeDays,
      r.weekendDays,
      r.totalDays,
      r.specialLeave,
      r.annualLeave,
      r.otherLeave,
    ]),
  ];
  return '\uFEFF' + lines.map((l) => l.map(cell).join(',')).join('\r\n') + '\r\n';
}
