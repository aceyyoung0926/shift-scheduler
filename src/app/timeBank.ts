import { visibleTo } from './visibility';
import { isIsoDate } from '../domain/dates';
import {
  isRegular,
  type IsoDate,
  type Punch,
  type RosterEntry,
  type ShiftCode,
  type Staff,
  type TimeBankAdjustment,
} from '../domain/types';
import type { Viewer } from './auth';
import { shiftTimesFor } from './attendance';
import { AppError } from './errors';
import type { Deps, ShiftTime } from './ports';
import { loadRules } from './rules';

// 預存時數 (plan §10 points 31–38): a colleague with an agreed daily early
// leave banks time on 補班 days and has each early leave taken from it.
// The ledger is derived on every read from Punches + the published roster,
// so a corrected punch fixes the history; only the 店長's manual adjustments
// are stored. Late arrival is never taken from the account (出勤異常 instead).

export type LedgerKind = 'deposit' | 'deduct' | 'adjust' | 'missing';

export interface LedgerLine {
  date: IsoDate;
  kind: LedgerKind;
  /** Signed: + deposit / adjustment up, − early leave / adjustment down; 0 for a missing punch. */
  minutes: number;
  /** Readable detail, e.g. "早退：表定 16:00，下班打卡 15:30". */
  detail: string;
}

export interface TimeBankAccount {
  staffId: string;
  name: string;
  /** Minutes; negative = owed (欠). */
  balance: number;
  /** Balance below the reminder threshold. */
  low: boolean;
  /** Newest first. */
  lines: LedgerLine[];
}

export interface TimeBankView {
  /** False when the viewer's account is not enabled (no lines then). */
  enabled: boolean;
  account: TimeBankAccount | null;
  threshold: number;
  startDate: IsoDate;
}

export interface TimeBankAdminView {
  threshold: number;
  startDate: IsoDate;
  /** Every enabled person, in Staff tab order. */
  accounts: TimeBankAccount[];
  /** Everyone who may be enabled (for the 店長's information). */
  staff: { id: string; name: string; enabled: boolean }[];
}

export interface LedgerInput {
  staff: Staff[];
  /** Published roster entries from the start date on (regular and 補班). */
  roster: RosterEntry[];
  punches: Punch[];
  adjustments: TimeBankAdjustment[];
  shiftTimes: ShiftTime[];
  startDate: IsoDate;
  today: IsoDate;
  restMinutes: number;
  /** Rest is taken only when the day's hours exceed this many minutes. */
  restAfterMinutes: number;
  threshold: number;
}

const toMin = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
/** Minutes as shown in details (the plan counts to the minute). */
const mins = (n: number) => `${n} 分`;

/** One person's punches on a day merged: earliest clock-in, latest clock-out. */
function mergedPunch(punches: Punch[]): { clockIn: string | null; clockOut: string | null } | null {
  if (!punches.length) return null;
  const ins = punches.map((p) => p.clockIn).filter((t): t is string => !!t).sort();
  const outs = punches.map((p) => p.clockOut).filter((t): t is string => !!t).sort();
  return { clockIn: ins[0] ?? null, clockOut: outs[outs.length - 1] ?? null };
}

/**
 * Clock-out in minutes from the day's midnight. A late shift that ends after
 * midnight punches out "00:10": read it as the next day when it falls before
 * the clock-in (or, without a clock-in, before 05:00).
 */
function outMinutes(clockIn: string | null, clockOut: string): number {
  const out = toMin(clockOut);
  if (clockIn ? out < toMin(clockIn) : out < 5 * 60) return out + 1440;
  return out;
}

/** The ledger of one enabled person. Pure. */
export function accountOf(input: LedgerInput, person: Staff): TimeBankAccount {
  const times = shiftTimesFor(input.shiftTimes, person.timeGroup);
  const lines: LedgerLine[] = [];
  const inRange = (d: IsoDate) => d >= input.startDate && d <= input.today;

  const entriesByDate = new Map<IsoDate, RosterEntry[]>();
  for (const e of input.roster) {
    if (e.staffId !== person.id || !inRange(e.date)) continue;
    entriesByDate.set(e.date, [...(entriesByDate.get(e.date) ?? []), e]);
  }
  const punchesByDate = new Map<IsoDate, Punch[]>();
  for (const p of input.punches) {
    if (p.staffId !== person.id || !inRange(p.date)) continue;
    punchesByDate.set(p.date, [...(punchesByDate.get(p.date) ?? []), p]);
  }

  for (const [date, entries] of entriesByDate) {
    const punch = mergedPunch(punchesByDate.get(date) ?? []);
    const makeup = entries.filter((e) => !isRegular(e)).map((e) => e.shift);
    const regular = entries.filter(isRegular).map((e) => e.shift);
    // Today's punches may still be on their way: nothing is missing yet.
    const past = date < input.today;

    if (makeup.length) {
      // 補班 day: bank from max(clock-in, scheduled start) to clock-out.
      const start = makeup.map((s: ShiftCode) => times[s].start).sort()[0];
      if (!punch?.clockIn || !punch.clockOut) {
        if (past) lines.push({ date, kind: 'missing', minutes: 0, detail: `補班缺${!punch?.clockIn && !punch?.clockOut ? '打卡紀錄' : punch?.clockIn ? '下班打卡' : '上班打卡'}，請店長手動調整` });
        continue;
      }
      const from = Math.max(toMin(punch.clockIn), toMin(start));
      const worked = Math.max(0, outMinutes(punch.clockIn, punch.clockOut) - from);
      const rest = worked > input.restAfterMinutes ? Math.min(input.restMinutes, worked) : 0;
      const banked = worked - rest;
      lines.push({
        date,
        kind: 'deposit',
        minutes: banked,
        detail: `補班：表定 ${start} 上班，打卡 ${punch.clockIn}–${punch.clockOut}，工時 ${mins(worked)}${rest ? `，扣休息 ${mins(rest)}` : ''}`,
      });
      continue;
    }

    if (!regular.length || !punch) continue;
    const end = regular.map((s) => times[s].end).sort().reverse()[0];
    if (!punch.clockOut) {
      if (past) lines.push({ date, kind: 'missing', minutes: 0, detail: '缺下班打卡，請店長手動調整' });
      continue;
    }
    const early = toMin(end) - outMinutes(punch.clockIn, punch.clockOut);
    if (early > 0) {
      lines.push({ date, kind: 'deduct', minutes: -early, detail: `早退：表定 ${end} 下班，打卡 ${punch.clockOut}` });
    }
  }

  for (const a of input.adjustments) {
    if (a.staffId !== person.id) continue;
    lines.push({ date: a.date, kind: 'adjust', minutes: a.minutes, detail: `店長調整：${a.reason}` });
  }

  const order: Record<LedgerKind, number> = { adjust: 0, deposit: 1, deduct: 2, missing: 3 };
  lines.sort((a, b) => b.date.localeCompare(a.date) || order[a.kind] - order[b.kind]);
  const balance = lines.reduce((n, l) => n + l.minutes, 0);
  return { staffId: person.id, name: person.name, balance, low: balance < input.threshold, lines };
}

/** Everything the ledger needs, read from the store. */
function ledgerInput(deps: Deps): LedgerInput {
  const rules = loadRules(deps.repo);
  const today = deps.clock.today();
  const rawStart = rules.text('預存時數起算日').replace(/\//g, '-');
  const startDate = isIsoDate(rawStart) ? rawStart : '2027-01-01';
  const published = new Set(deps.repo.listPeriods().filter((p) => p.status === 'published').map((p) => p.id));
  const to = today < startDate ? startDate : today;
  return {
    staff: deps.repo.listStaff(),
    roster: deps.repo.listRoster(startDate, to).filter((e) => published.has(e.periodId)),
    punches: deps.repo.listPunches(startDate, to),
    adjustments: deps.repo.listTimeBankAdjustments(),
    shiftTimes: deps.repo.listShiftTimes(),
    startDate,
    today,
    restMinutes: rules.num('休息（分鐘）'),
    restAfterMinutes: rules.num('扣休息門檻（小時）') * 60,
    threshold: rules.num('預存時數提醒（分鐘）'),
  };
}

/** The signed-in colleague's own account. */
export function getMyTimeBank(deps: Deps, viewer: Viewer): TimeBankView {
  const input = ledgerInput(deps);
  const me = viewer.staffId ? input.staff.find((s) => s.id === viewer.staffId) : undefined;
  const enabled = !!me?.timeBank;
  // Colleagues: the balance is the whole ledger, but the lines are only listed from the Rules cutoffs on.
  const account = me && enabled ? accountOf(input, me) : null;
  if (account && !viewer.isAdmin) account.lines = account.lines.filter((l) => visibleTo(deps, viewer, l.date));
  return {
    enabled,
    account,
    threshold: input.threshold,
    startDate: input.startDate,
  };
}

/** Every enabled account: for the 店長 and the 主管. */
export function getTimeBankAdmin(deps: Deps): TimeBankAdminView {
  const input = ledgerInput(deps);
  const current = input.staff.filter((s) => !s.endDate || s.endDate >= input.today || s.timeBank);
  return {
    threshold: input.threshold,
    startDate: input.startDate,
    accounts: input.staff.filter((s) => s.timeBank).map((s) => accountOf(input, s)),
    staff: current.map((s) => ({ id: s.id, name: s.name, enabled: !!s.timeBank })),
  };
}

/** Enabled accounts below the reminder threshold (banners). */
export function lowAccounts(deps: Deps): TimeBankAccount[] {
  const input = ledgerInput(deps);
  return input.staff.filter((s) => s.timeBank).map((s) => accountOf(input, s)).filter((a) => a.low);
}

const isoSeconds = (ms: number) => new Date(ms).toISOString().slice(0, 19) + 'Z';

export interface AdjustInput {
  staffId?: string;
  /** Signed whole minutes, e.g. "90" or "-30". */
  minutes?: string;
  reason?: string;
  /** Defaults to today. */
  date?: string;
}

/**
 * 店長's manual change: add or take away N minutes with a reason (opening
 * balance carried over from paper, missed punches…). Recorded in the
 * TimeBankAdjustments tab and the AuditLog. May make the balance negative.
 */
export function adjustTimeBank(deps: Deps, viewer: Viewer, req: AdjustInput): TimeBankAdminView {
  const staffId = (req.staffId ?? '').trim();
  const rawMinutes = (req.minutes ?? '').trim();
  const minutes = Number(rawMinutes);
  const reason = (req.reason ?? '').trim();
  const date = (req.date ?? '').trim() || deps.clock.today();
  if (!/^[+-]?\d+$/.test(rawMinutes) || minutes === 0) throw new AppError('INVALID_INPUT', '請填增減的分鐘數（整數，扣除用負數，例 -30）');
  if (Math.abs(minutes) > 100_000) throw new AppError('INVALID_INPUT', '分鐘數太大');
  if (!reason) throw new AppError('INVALID_INPUT', '請填調整原因');
  if (!isIsoDate(date)) throw new AppError('INVALID_DATE', `日期格式不對：${date}`);

  deps.repo.runExclusive(() => {
    const person = deps.repo.listStaff().find((s) => s.id === staffId);
    if (!person) throw new AppError('NOT_FOUND', `名單上沒有這個人：${staffId}`);
    if (!person.timeBank) throw new AppError('INVALID_INPUT', `${person.name} 沒有啟用預存時數（Staff 分頁「預存時數」填「是」）`);
    const at = isoSeconds(deps.clock.now());
    const seq = deps.repo.listTimeBankAdjustments().length + 1;
    deps.repo.addTimeBankAdjustments([
      { id: `tb-${date}-${staffId}-${seq}`, staffId, date, minutes, reason, actor: viewer.email, at },
    ]);
    deps.repo.appendAudits([
      {
        at,
        actor: viewer.email,
        action: '預存時數調整',
        target: `${person.name}（${staffId}）${date}`,
        detail: `${minutes > 0 ? '+' : ''}${minutes} 分：${reason}`,
      },
    ]);
  });
  return getTimeBankAdmin(deps);
}

/** "剩 90 分鐘" / "欠 30 分鐘". */
export function balanceText(balance: number): string {
  return balance < 0 ? `欠 ${-balance} 分鐘` : `剩 ${balance} 分鐘`;
}
