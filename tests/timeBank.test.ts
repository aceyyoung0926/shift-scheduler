import { describe, expect, it, vi } from 'vitest';
import {
  FakeIdentityVerifier,
  FixedClock,
  InMemoryRepository,
  MemoryTokenService,
} from '../src/adapters/memory/InMemoryRepository';
import { handleRequest, type ApiResponse } from '../src/app/api';
import { MANAGER_EMAIL_RULE, OWNER_EMAIL_RULE, type LoginResult } from '../src/app/auth';
import type { Banner } from '../src/app/banners';
import type { Deps, ShiftTime } from '../src/app/ports';
import type { TimeBankAdminView, TimeBankView } from '../src/app/timeBank';
import type { Punch, RosterEntry, Staff, TimeBankAdjustment } from '../src/domain/types';

// Period 2026-12-28 .. 2027-02-07 is published. The ledger starts 2027-01-01.
// Today: Fri 2027-01-08. Default group: early 07:30–16:00, late 15:00–23:00.
const PERIOD = '2026-12-28';
const TODAY = '2027-01-08';

const person = (id: string, extra: Partial<Staff> = {}): Staff => ({
  id,
  name: id.toUpperCase(),
  shortName: id[0],
  role: 'assistant',
  allowedShifts: ['early', 'late'],
  email: `${id}@example.com`,
  startDate: null,
  endDate: null,
  ...extra,
});

const on = (staffId: string, date: string, shift: RosterEntry['shift'], source: RosterEntry['source'] = 'auto', periodId = PERIOD): RosterEntry => ({
  periodId,
  date,
  shift,
  staffId,
  source,
});

const punch = (staffId: string, date: string, clockIn: string | null, clockOut: string | null): Punch => ({ staffId, date, clockIn, clockOut });

interface Setup {
  staff?: Staff[];
  roster?: RosterEntry[];
  punches?: Punch[];
  timeBank?: TimeBankAdjustment[];
  shiftTimes?: ShiftTime[];
  rules?: Record<string, string>;
  unpublished?: boolean;
}

function setup(opts: Setup = {}) {
  const clock = new FixedClock(TODAY);
  const repo = new InMemoryRepository({
    staff: opts.staff ?? [person('t1', { timeBank: true }), person('t2')],
    periods: [
      { id: PERIOD, startDate: PERIOD, endDate: '2027-02-07', status: 'published' },
      ...(opts.unpublished ? [{ id: '2027-02-08', startDate: '2027-02-08', endDate: '2027-03-21', status: 'scheduling' as const }] : []),
    ],
    roster: opts.roster ?? [],
    punches: opts.punches ?? [],
    timeBank: opts.timeBank ?? [],
    shiftTimes: opts.shiftTimes ?? [],
    rules: { [MANAGER_EMAIL_RULE]: 'boss@example.com', [OWNER_EMAIL_RULE]: 'owner@example.com', ...opts.rules },
  });
  const deps: Deps = { repo, clock, identity: new FakeIdentityVerifier(), tokens: new MemoryTokenService() };
  const call = (who: string, action: string, params: Record<string, string> = {}) => {
    const email = who.includes('@') ? who : `${who}@example.com`;
    const token = (handleRequest(deps, { action: 'login', idToken: email }) as { data: LoginResult }).data.token;
    return handleRequest(deps, { action, token, ...params });
  };
  const mine = (who = 't1') => data<TimeBankView>(call(who, 'myTimeBank'));
  const admin = (who = 'boss') => data<TimeBankAdminView>(call(who, 'adminTimeBank'));
  return { repo, clock, call, mine, admin };
}

function data<T>(res: ApiResponse): T {
  if (!res.ok) throw new Error(`${res.error.code}: ${res.error.message}`);
  return res.data as T;
}

function error(res: ApiResponse): string {
  if (res.ok) throw new Error('expected an error');
  return res.error.code;
}

describe('補班 deposits', () => {
  it('banks from max(clock-in, scheduled start) to clock-out, less 30 minutes rest over 4 hours', () => {
    const { mine } = setup({
      roster: [on('t1', '2027-01-02', 'early', 'makeup')],
      punches: [punch('t1', '2027-01-02', '07:20', '16:10')],
    });
    const acc = mine().account!;
    // 07:30–16:10 = 520 minutes, minus 30 rest.
    expect(acc.lines).toEqual([expect.objectContaining({ date: '2027-01-02', kind: 'deposit', minutes: 490 })]);
    expect(acc.balance).toBe(490);
  });

  it('takes rest only above 4 hours, and counts a late clock-in from the clock-in', () => {
    const { mine } = setup({
      roster: [on('t1', '2027-01-02', 'early', 'makeup'), on('t1', '2027-01-03', 'early', 'makeup')],
      punches: [punch('t1', '2027-01-02', '07:30', '11:30'), punch('t1', '2027-01-03', '08:00', '12:01')],
    });
    const lines = mine().account!.lines;
    expect(lines.find((l) => l.date === '2027-01-02')!.minutes).toBe(240);
    // 08:00–12:01 = 241 minutes: over 4 hours, so 30 minutes rest.
    expect(lines.find((l) => l.date === '2027-01-03')!.minutes).toBe(211);
  });

  it('uses the rest rules from the Rules tab', () => {
    const { mine } = setup({
      roster: [on('t1', '2027-01-02', 'early', 'makeup')],
      punches: [punch('t1', '2027-01-02', '07:30', '13:30')],
      rules: { '休息（分鐘）': '60', '扣休息門檻（小時）': '5' },
    });
    expect(mine().account!.balance).toBe(300);
  });

  it('flags a past 補班 day without punches instead of guessing', () => {
    const { mine } = setup({
      roster: [on('t1', '2027-01-02', 'early', 'makeup'), on('t1', '2027-01-03', 'late', 'makeup'), on('t1', TODAY, 'early', 'makeup')],
      punches: [punch('t1', '2027-01-03', '15:00', null)],
    });
    const acc = mine().account!;
    expect(acc.balance).toBe(0);
    expect(acc.lines.map((l) => [l.date, l.kind])).toEqual([
      ['2027-01-03', 'missing'],
      ['2027-01-02', 'missing'],
    ]);
    expect(acc.lines[0].detail).toContain('下班打卡');
  });
});

describe('early leave deductions', () => {
  it('takes scheduled end − clock-out on a regular day; never late arrival or staying longer', () => {
    const { mine } = setup({
      roster: [on('t1', '2027-01-04', 'early'), on('t1', '2027-01-05', 'early'), on('t1', '2027-01-06', 'late')],
      punches: [
        punch('t1', '2027-01-04', '07:29', '15:30'),
        punch('t1', '2027-01-05', '07:50', '16:05'),
        punch('t1', '2027-01-06', '15:00', '22:45'),
      ],
    });
    const acc = mine().account!;
    expect(acc.lines.map((l) => [l.date, l.kind, l.minutes])).toEqual([
      ['2027-01-06', 'deduct', -15],
      ['2027-01-04', 'deduct', -30],
    ]);
    expect(acc.balance).toBe(-45);
  });

  it("follows the person's own time group", () => {
    const { mine } = setup({
      staff: [person('t1', { timeBank: true, timeGroup: 'B' })],
      shiftTimes: [{ group: 'B', shift: 'early', start: '08:00', end: '16:30' }],
      roster: [on('t1', '2027-01-04', 'early')],
      punches: [punch('t1', '2027-01-04', '08:00', '16:00')],
    });
    expect(mine().account!.balance).toBe(-30);
  });

  it('reads a clock-out after midnight as the next day', () => {
    const { mine } = setup({
      roster: [on('t1', '2027-01-04', 'late')],
      punches: [punch('t1', '2027-01-04', '15:00', '00:10')],
    });
    expect(mine().account!.lines).toEqual([]);
  });

  it('ignores punches before the start date, unpublished periods and people not enabled', () => {
    const { mine, admin } = setup({
      unpublished: true,
      roster: [
        on('t1', '2026-12-31', 'early'),
        on('t1', '2026-12-30', 'early', 'makeup'),
        on('t2', '2027-01-04', 'early'),
      ],
      punches: [
        punch('t1', '2026-12-31', '07:30', '15:00'),
        punch('t1', '2026-12-30', '07:30', '16:00'),
        punch('t2', '2027-01-04', '07:30', '15:00'),
      ],
    });
    expect(mine().account!.lines).toEqual([]);
    expect(mine('t2')).toEqual(expect.objectContaining({ enabled: false, account: null }));
    expect(admin().accounts.map((a) => a.staffId)).toEqual(['t1']);
  });

  it('treats a day with both a regular shift and 補班 as a 補班 day', () => {
    const { mine } = setup({
      roster: [on('t1', '2027-01-04', 'early'), on('t1', '2027-01-04', 'late', 'makeup')],
      punches: [punch('t1', '2027-01-04', '15:00', '20:00')],
    });
    // Makeup start 15:00 → 20:00 = 300 − 30.
    expect(mine().account!.lines.map((l) => [l.kind, l.minutes])).toEqual([['deposit', 270]]);
  });
});

describe('店長 adjustments', () => {
  it('adds signed minutes with a reason, writes the AuditLog, and may go negative', () => {
    const { call, mine, repo } = setup();
    const view = data<TimeBankAdminView>(
      call('boss', 'adminAdjustTimeBank', { staffId: 't1', minutes: '-90', reason: '紙本結轉（欠）', date: '2027-01-01' }),
    );
    expect(view.accounts[0].balance).toBe(-90);
    expect(mine().account!.lines).toEqual([expect.objectContaining({ date: '2027-01-01', kind: 'adjust', minutes: -90 })]);
    expect(repo.listAudit()).toEqual([expect.objectContaining({ action: '預存時數調整', actor: 'boss@example.com' })]);
    expect(repo.listAudit()[0].detail).toContain('-90 分：紙本結轉（欠）');
  });

  it('requires a reason and whole non-zero minutes, an enabled person, and the 店長 or 主管', () => {
    const { call } = setup();
    expect(error(call('boss', 'adminAdjustTimeBank', { staffId: 't1', minutes: '30', reason: ' ' }))).toBe('INVALID_INPUT');
    expect(error(call('boss', 'adminAdjustTimeBank', { staffId: 't1', minutes: '1.5', reason: 'x' }))).toBe('INVALID_INPUT');
    expect(error(call('boss', 'adminAdjustTimeBank', { staffId: 't1', minutes: '0', reason: 'x' }))).toBe('INVALID_INPUT');
    expect(error(call('boss', 'adminAdjustTimeBank', { staffId: 't2', minutes: '30', reason: 'x' }))).toBe('INVALID_INPUT');
    expect(call('owner', 'adminAdjustTimeBank', { staffId: 't1', minutes: '30', reason: 'x' }).ok).toBe(true);
    expect(error(call('t1', 'adminAdjustTimeBank', { staffId: 't1', minutes: '30', reason: 'x' }))).toBe('FORBIDDEN');
  });

  it('lets the 主管 read every account but not a colleague', () => {
    const { call, admin } = setup();
    expect(admin('owner').accounts).toHaveLength(1);
    expect(error(call('t1', 'adminTimeBank'))).toBe('FORBIDDEN');
  });
});

describe('low balance reminders', () => {
  const banners = (s: ReturnType<typeof setup>, who: string) =>
    data<Banner[]>(s.call(who, 'banners')).filter((b) => b.kind === 'timeBank');

  it('reminds the person, the 店長 and the 主管 below the Rules threshold, showing what is owed', () => {
    const s = setup({ timeBank: [{ id: 'x', staffId: 't1', date: '2027-01-01', minutes: -30, reason: '結轉', actor: 'boss@example.com', at: '' }] });
    expect(banners(s, 't1')).toEqual([expect.objectContaining({ text: '預存時數欠 30 分鐘，請和店長安排補班', opens: 'timeBank' })]);
    expect(banners(s, 'boss')).toEqual([expect.objectContaining({ opens: 'adminTimeBank' })]);
    expect(banners(s, 'boss')[0].text).toContain('T1欠 30 分鐘');
    expect(banners(s, 'owner')).toEqual([expect.objectContaining({ opens: 'adminTimeBank' })]);
    expect(banners(s, 't2')).toEqual([]);
  });

  it('reads the punches only for people the reminder concerns (the tab is slow and never cached)', () => {
    const s = setup();
    const spy = vi.spyOn(s.repo, 'listPunches');
    banners(s, 't2');
    expect(spy).not.toHaveBeenCalled();
    banners(s, 't1');
    banners(s, 'boss');
    banners(s, 'owner');
    expect(spy).toHaveBeenCalledTimes(3);
  });

  it('stays quiet at or above the threshold', () => {
    const s = setup({
      timeBank: [{ id: 'x', staffId: 't1', date: '2027-01-01', minutes: 60, reason: '結轉', actor: '', at: '' }],
    });
    expect(banners(s, 't1')).toEqual([]);
    expect(banners(s, 'boss')).toEqual([]);
    const lower = setup({
      timeBank: [{ id: 'x', staffId: 't1', date: '2027-01-01', minutes: 60, reason: '結轉', actor: '', at: '' }],
      rules: { '預存時數提醒（分鐘）': '120' },
    });
    expect(banners(lower, 't1')[0].text).toContain('剩 60 分鐘');
  });
});
