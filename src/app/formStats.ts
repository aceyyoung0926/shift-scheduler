import type { AttendanceForm, IsoDate, LeaveForm, LeaveKind, LeaveType } from '../domain/types';

// Leave and attendance-exception totals for the year / month stats page
// (plan §10 points 21, 22, 27). Pure functions over the forms; who may see
// what is decided by the caller (yearStats.ts).

/** Every kind the leave table counts: 休假登記 kinds plus 請假單 kinds; 病假 is kept apart. */
export type LeaveStatKind = LeaveType | Exclude<LeaveKind, 'sick'>;

/** Column order: 休假登記 first (特休 shared with 請假單), then the 請假單 kinds. */
export const LEAVE_STAT_KINDS: readonly LeaveStatKind[] = [
  'designated',
  'special',
  'annual',
  'business',
  'official',
  'personal',
  'bereavement',
  'marriage',
  'maternity',
  'compTime',
  'familyCare',
  'menstrual',
  'occupational',
  'prenatal',
  'paternity',
  'pregnancyRest',
  'other',
];

export const LEAVE_STAT_LABEL: Record<LeaveStatKind, string> = {
  designated: '指定休假',
  special: '特休',
  annual: '年假',
  business: '公差',
  official: '公假',
  personal: '事假',
  bereavement: '喪假',
  marriage: '婚假',
  maternity: '產假',
  compTime: '補休',
  familyCare: '家庭照顧假',
  menstrual: '生理假',
  occupational: '公傷病假',
  prenatal: '產檢假',
  paternity: '陪產檢及陪產假',
  pregnancyRest: '安胎休養',
  other: '其他',
};

/** Whole days (whole shifts or 休假登記 days) and partial hours, kept apart. */
export interface LeaveAmount {
  days: number;
  hours: number;
}

/** Pay side of approved 請假單 in the range (病假 included), in days (partial hours ÷ Rules 請假一天（小時）). 主管 only. */
export interface LeavePaySummary {
  /** 工資折半. */
  halfPayDays: number;
  /** 工資不給. */
  noPayDays: number;
  /** 扣全勤. */
  deductDays: number;
}

export interface LeaveTotals {
  byKind: Record<LeaveStatKind, LeaveAmount>;
  /** 補休已用時數: whole days × Rules 請假一天（小時） + partial hours. */
  compTimeHours: number;
  pay: LeavePaySummary;
}

export interface SickTotals {
  /** In the range shown. */
  range: LeaveAmount;
  /** The whole calendar year, in days (partial hours ÷ hours per day). */
  yearDays: number;
  /** 年度未滿 10 日. */
  underTen: boolean;
}

export interface AttendanceTotals {
  lateCount: number;
  lateMinutes: number;
  earlyCount: number;
  earlyMinutes: number;
  makeupMinutes: number;
  /** 淨缺少分鐘 = max(0, 遲到 + 早退 − 補時數); counts are never offset. */
  netMissingMinutes: number;
}

/** 病假 threshold of plan §10 point 22. */
export const SICK_DAYS_LIMIT = 10;

const round3 = (n: number) => Math.round(n * 1000) / 1000;
const inRange = (d: IsoDate, from: IsoDate, to: IsoDate) => d >= from && d <= to;

/** 請假單 that count: approved by the 主管 (final). */
const counts = (f: LeaveForm) => f.status === 'approved';

/** One form's share inside [from, to]: whole days on the dates in range, or its partial hours if its day is. */
function share(f: LeaveForm, from: IsoDate, to: IsoDate): LeaveAmount {
  const dates = f.days.filter((d) => inRange(d.date, from, to)).length;
  if (dates === 0) return { days: 0, hours: 0 };
  return f.from ? { days: 0, hours: f.hours } : { days: dates, hours: 0 };
}

const asDays = (a: LeaveAmount, hoursPerDay: number) => a.days + a.hours / hoursPerDay;

/**
 * Leave in [from, to] for one person: 休假登記 days in effect (one per date)
 * plus approved 請假單 split by date. 病假 is left out (see sickTotals).
 */
export function leaveTotals(
  registered: readonly { date: IsoDate; type: LeaveType }[],
  forms: readonly LeaveForm[],
  from: IsoDate,
  to: IsoDate,
  hoursPerDay: number,
): LeaveTotals {
  const byKind = Object.fromEntries(LEAVE_STAT_KINDS.map((k) => [k, { days: 0, hours: 0 }])) as Record<LeaveStatKind, LeaveAmount>;
  for (const l of registered) if (inRange(l.date, from, to)) byKind[l.type].days += 1;
  const pay: LeavePaySummary = { halfPayDays: 0, noPayDays: 0, deductDays: 0 };
  for (const f of forms) {
    if (!counts(f)) continue;
    const a = share(f, from, to);
    // 病假 has its own table but still counts toward pay and 全勤.
    addPay(pay, f, a, hoursPerDay);
    if (f.kind === 'sick') continue;
    byKind[f.kind].days += a.days;
    byKind[f.kind].hours = round3(byKind[f.kind].hours + a.hours);
  }
  const comp = byKind.compTime;
  return {
    byKind,
    compTimeHours: round3(comp.days * hoursPerDay + comp.hours),
    pay: { halfPayDays: round3(pay.halfPayDays), noPayDays: round3(pay.noPayDays), deductDays: round3(pay.deductDays) },
  };
}

function addPay(pay: LeavePaySummary, f: LeaveForm, a: LeaveAmount, hoursPerDay: number): void {
  const days = asDays(a, hoursPerDay);
  if (f.pay === 'half') pay.halfPayDays += days;
  if (f.pay === 'none') pay.noPayDays += days;
  if (f.deductAttendance) pay.deductDays += days;
}

/** 病假 for one person: in [from, to], and over the whole year with the under-10-days mark. */
export function sickTotals(forms: readonly LeaveForm[], from: IsoDate, to: IsoDate, year: number, hoursPerDay: number): SickTotals {
  const range: LeaveAmount = { days: 0, hours: 0 };
  let yearDays = 0;
  for (const f of forms) {
    if (!counts(f) || f.kind !== 'sick') continue;
    const a = share(f, from, to);
    range.days += a.days;
    range.hours = round3(range.hours + a.hours);
    yearDays += asDays(share(f, `${year}-01-01`, `${year}-12-31`), hoursPerDay);
  }
  yearDays = round3(yearDays);
  return { range, yearDays, underTen: yearDays < SICK_DAYS_LIMIT };
}

/**
 * Approved 出勤異常 in [from, to] for one person. 遲到 / 早退 count on the
 * form's day, 補時數 on its own day (the form's day when not given).
 */
export function attendanceTotals(forms: readonly AttendanceForm[], from: IsoDate, to: IsoDate): AttendanceTotals {
  const t = { lateCount: 0, lateMinutes: 0, earlyCount: 0, earlyMinutes: 0, makeupMinutes: 0 };
  for (const f of forms) {
    if (f.status !== 'approved') continue;
    if (inRange(f.date, from, to)) {
      if (f.lateMinutes > 0) {
        t.lateCount += 1;
        t.lateMinutes += f.lateMinutes;
      }
      if (f.earlyMinutes > 0) {
        t.earlyCount += 1;
        t.earlyMinutes += f.earlyMinutes;
      }
    }
    if (f.makeupMinutes > 0 && inRange(f.makeupDate ?? f.date, from, to)) t.makeupMinutes += f.makeupMinutes;
  }
  return { ...t, netMissingMinutes: Math.max(0, t.lateMinutes + t.earlyMinutes - t.makeupMinutes) };
}
