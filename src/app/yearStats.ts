import { paidHolidayNames } from './paidHolidays';
import { cutoffsFor } from './visibility';
import { isRegular, isRostered, type IsoDate, type LeaveStatus, type LeaveType, type Role, type Staff } from '../domain/types';
import { countsAsWeekend } from '../scheduler/days';
import type { Viewer } from './auth';
import { AppError } from './errors';
import {
  attendanceTotals,
  LEAVE_STAT_KINDS,
  LEAVE_STAT_LABEL,
  leaveTotals,
  sickTotals,
  type AttendanceTotals,
  type LeaveAmount,
  type LeavePaySummary,
  type LeaveStatKind,
  type SickTotals,
} from './formStats';
import { getAnnualSection, type AnnualSection } from './annualLeave';
import type { Deps } from './ports';
import { managedPeriod } from './rosterAdmin';
import { loadRules } from './rules';

export interface YearRow {
  staffId: string;
  name: string;
  role: Role;
  isMe: boolean;
  /** Days worked on 國定假日, 計薪假日 included (display only). */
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

/** One person's leave in the range: 休假登記 in effect plus 主管-approved 請假單 (plan §10 point 22). */
export interface LeaveStatRow {
  staffId: string;
  name: string;
  role: Role;
  isMe: boolean;
  byKind: Record<LeaveStatKind, LeaveAmount>;
  /** 補休已用時數. */
  compTimeHours: number;
  /** 病假, apart from everything else; the under-10 mark is for the whole year. */
  sick: SickTotals;
  /** 工資給付 and 全勤: the 主管 only (null for the 店長 and colleagues). */
  pay: LeavePaySummary | null;
}

/** One person's approved 出勤異常 in the range (plan §10 point 27). */
export interface AttendanceStatRow extends AttendanceTotals {
  staffId: string;
  name: string;
  role: Role;
  isMe: boolean;
}

export interface YearStats {
  year: number;
  /** 1–12 when one month is shown, null for the whole year. */
  month: number | null;
  /** The viewer is the 主管: pay / 全勤 columns are filled and leave / attendance CSVs offered. */
  owner: boolean;
  /** Years the viewer may open (those with a published roster, plus this year), ascending. */
  years: number[];
  /** Last date of the year covered by a published roster, or null if none yet. */
  through: IsoDate | null;
  /**
   * Colleagues: only their own row (empty for someone not on the roster).
   * Manager: everyone, ranked by holiday days, then overtime days, then total days.
   */
  rows: YearRow[];
  /** Same people as rows, in Staff-sheet order (pharmacists first). */
  leave: LeaveStatRow[];
  attendance: AttendanceStatRow[];
  /** 年假 section of the 請假 tab (the period being scheduled; colleagues: own row only). */
  annual: AnnualSection;
}

const ROLE_ORDER: Record<Role, number> = { pharmacist: 0, assistant: 1 };
/** Leave that is in effect, as on the published roster. */
const IN_EFFECT: readonly LeaveStatus[] = ['active', 'approved'];

/**
 * Calendar-year totals for the year-end review (plan §5): holiday days,
 * overtime days, weekend days and total days, plus leave days by kind,
 * counted from published periods only. A period that spans New Year is split by date.
 */
export function getYearStats(deps: Deps, viewer: Viewer, input: { year?: string; month?: string } = {}): YearStats {
  const thisYear = Number(deps.clock.today().slice(0, 4));
  const year = input.year ? Number(input.year) : thisYear;
  if (!Number.isInteger(year) || year < 2000 || year > 2100) throw new AppError('INVALID_INPUT', '年份格式不正確');
  const month = input.month ? Number(input.month) : null;
  if (month !== null && (!Number.isInteger(month) || month < 1 || month > 12)) throw new AppError('INVALID_INPUT', '月份格式不正確');

  const cut = cutoffsFor(deps, viewer); // colleagues: nothing dated before the Rules cutoffs
  const published = deps.repo.listPeriods().filter((p) => p.status === 'published' && (!cut || p.endDate >= cut.roster));
  const years = new Set<number>([thisYear]);
  for (const p of published) {
    for (let y = Number(p.startDate.slice(0, 4)); y <= Number(p.endDate.slice(0, 4)); y++) years.add(y);
  }

  const pad = (n: number) => String(n).padStart(2, '0');
  const from = month ? `${year}-${pad(month)}-01` : `${year}-01-01`;
  const to = month ? `${year}-${pad(month)}-${pad(new Date(Date.UTC(year, month, 0)).getUTCDate())}` : `${year}-12-31`;
  const publishedIds = new Set(published.map((p) => p.id));
  const roster = deps.repo.listRoster(from, to).filter((e) => publishedIds.has(e.periodId) && isRegular(e) && (!cut || e.date >= cut.roster));
  const specials = new Map(deps.repo.listSpecialDays(from, to).map((d) => [d.date, d]));
  const paid = paidHolidayNames(deps.repo, from, to, specials);
  /** Per person, one 休假登記 type per date. */
  const leaveDays = new Map<string, Map<IsoDate, LeaveType>>();
  for (const l of deps.repo.listLeaves(from, to)) {
    if (!publishedIds.has(l.periodId) || !IN_EFFECT.includes(l.status) || (cut && l.date < cut.leave)) continue;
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
    ? staff.filter((s) => isRostered(s) && (workedBy.has(s.id) || employedDuring(s)))
    : staff.filter((s) => s.id === viewer.staffId);

  const rows = listed.map((s): YearRow => {
    const worked = [...(workedBy.get(s.id) ?? [])];
    const leaves = [...(leaveDays.get(s.id)?.values() ?? [])];
    return {
      staffId: s.id,
      name: s.name,
      role: s.role,
      isMe: s.id === viewer.staffId,
      holidayDays: worked.filter((d) => specials.get(d)?.kind === 'holiday' || paid.has(d)).length,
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

  const yearFrom = `${year}-01-01`;
  const yearTo = `${year}-12-31`;
  const hoursPerDay = loadRules(deps.repo).num('請假一天（小時）') || 8;
  const leaveForms = deps.repo.listLeaveForms(yearFrom, yearTo).filter((f) => !cut || f.date >= cut.forms);
  // 補時數 may sit on another day than the form's: look a little past the year.
  const attendanceForms = deps.repo.listAttendance(`${year - 1}-11-01`, `${year + 1}-02-28`).filter((f) => !cut || f.date >= cut.forms);
  const people = [...listed].sort((a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role] || sheetOrder.get(a.id)! - sheetOrder.get(b.id)!);
  const who = (s: Staff) => ({ staffId: s.id, name: s.name, role: s.role, isMe: s.id === viewer.staffId });
  const leave = people.map((s): LeaveStatRow => {
    const mine = leaveForms.filter((f) => f.staffId === s.id);
    const registered = [...(leaveDays.get(s.id)?.entries() ?? [])].map(([date, type]) => ({ date, type }));
    const t = leaveTotals(registered, mine, from, to, hoursPerDay);
    return {
      ...who(s),
      byKind: t.byKind,
      compTimeHours: t.compTimeHours,
      sick: sickTotals(mine, from, to, year, hoursPerDay),
      pay: viewer.isOwner ? t.pay : null,
    };
  });
  const attendance = people.map((s): AttendanceStatRow => ({
    ...who(s),
    ...attendanceTotals(
      attendanceForms.filter((f) => f.staffId === s.id),
      from,
      to,
    ),
  }));

  const through = roster.reduce<IsoDate | null>((max, e) => (max === null || e.date > max ? e.date : max), null);
  return { year, month, owner: viewer.isOwner, years: [...years].sort((a, b) => a - b), through, rows, leave, attendance, annual: getAnnualSection(deps, viewer, managedPeriod(deps, undefined)) };
}

const ROLE_LABEL: Record<Role, string> = { pharmacist: '藥師', assistant: '助理' };

/** UTF-8 with a BOM so Excel reads the Chinese. */
function toCsv(lines: (string | number)[][]): string {
  const cell = (v: string | number) => {
    const s = String(v);
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return '\uFEFF' + lines.map((l) => l.map(cell).join(',')).join('\r\n') + '\r\n';
}

/** The manager's download: one row per person. */
export function yearStatsCsv(stats: YearStats): string {
  return toCsv([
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
  ]);
}

/** The 主管's leave download: days and hours per kind, 補休 hours, 病假 apart, then pay and 全勤. */
export function leaveStatsCsv(stats: YearStats): string {
  const head = [
    '姓名',
    '職務',
    ...LEAVE_STAT_KINDS.flatMap((k) => [`${LEAVE_STAT_LABEL[k]}（天）`, `${LEAVE_STAT_LABEL[k]}（時）`]),
    '補休已用（時）',
    '病假（天）',
    '病假（時）',
    '年度病假（天）',
    '年度病假未滿10日',
    ...(stats.owner ? ['工資折半（天）', '工資不給（天）', '扣全勤（天）'] : []),
  ];
  return toCsv([
    head,
    ...stats.leave.map((r) => [
      r.name,
      ROLE_LABEL[r.role],
      ...LEAVE_STAT_KINDS.flatMap((k) => [r.byKind[k].days, r.byKind[k].hours]),
      r.compTimeHours,
      r.sick.range.days,
      r.sick.range.hours,
      r.sick.yearDays,
      r.sick.underTen ? '是' : '否',
      ...(r.pay ? [r.pay.halfPayDays, r.pay.noPayDays, r.pay.deductDays] : []),
    ]),
  ]);
}

/** The 主管's 出勤異常 download. */
export function attendanceStatsCsv(stats: YearStats): string {
  return toCsv([
    ['姓名', '職務', '遲到次數', '遲到分鐘', '早退次數', '早退分鐘', '補時數分鐘', '淨缺少分鐘'],
    ...stats.attendance.map((r) => [
      r.name,
      ROLE_LABEL[r.role],
      r.lateCount,
      r.lateMinutes,
      r.earlyCount,
      r.earlyMinutes,
      r.makeupMinutes,
      r.netMissingMinutes,
    ]),
  ]);
}
