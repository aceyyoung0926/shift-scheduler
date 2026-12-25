import { describe, expect, it, vi } from 'vitest';
import { FakeIdentityVerifier, FixedClock, InMemoryRepository, MemoryTokenService } from '../src/adapters/memory/InMemoryRepository';
import { handleRequest, type ApiResponse } from '../src/app/api';
import { getAnnualSection, seasonFor, type AnnualFillResult, type AnnualSection } from '../src/app/annualLeave';
import { MANAGER_EMAIL_RULE, OWNER_EMAIL_RULE, type LoginResult } from '../src/app/auth';
import { autoSchedule, type DraftView, type RestoreResult } from '../src/app/rosterAdmin';
import { SNAPSHOT_MAX_CHARS, decodeSnapshot, encodeSnapshot } from '../src/app/rosterSnapshot';
import { annualUndoneText, scheduleConfirmNote } from '../web/src/rosterTools';
import { getRegistration } from '../src/app/leave';
import type { Deps, RequirementRow } from '../src/app/ports';
import { RULE_DEFAULTS } from '../src/app/rules';
import { defaultRequirementRows } from '../src/app/requirements';
import { ANNUAL_PER_SEASON, seasonAround, seasonOverlapping } from '../src/domain/annualSeason';
import type { LeaveRequest, RosterEntry, SpecialDay, Staff } from '../src/domain/types';
import { AUTO_ANNUAL_SOURCE } from '../src/domain/types';
import { SHEETS } from '../src/gas/schema';
import { SheetRepository } from '../src/gas/SheetRepository';
import { planAnnualFill } from '../src/scheduler/annualFill';
import { datesFrom } from '../src/domain/dates';

const NEXT = '2027-01-11';
const END = '2027-02-21';
const SEASON_KEY = '年假季:2027-02-06';
const person = (id: string, role: Staff['role'], extra: Partial<Staff> = {}): Staff => ({
  id, name: id.toUpperCase(), shortName: id[0], role, allowedShifts: ['early', 'late'], email: `${id}@example.com`, startDate: null, endDate: null, ...extra,
});
const TEST = person('s13', 'assistant', { name: '測試員工', rostered: false });
const STAFF = [person('p1', 'pharmacist'), person('p2', 'pharmacist'), person('a1', 'assistant'), person('a2', 'assistant'), person('a3', 'assistant'), person('a4', 'assistant'), TEST];
const SMALL: RequirementRow[] = defaultRequirementRows().map((r) => ({ ...r, min: 1, ideal: 1 }));
const CNY: SpecialDay[] = [
  { date: '2027-02-06', kind: 'overtime', note: '初一', overtimeQuota: 3 },
  { date: '2027-02-07', kind: 'overtime', note: '初二', overtimeQuota: 3 },
];
const owner = { email: 'owner@example.com', staffId: null, name: '主管', isAdmin: true, isOwner: true };
const isOT = (d: string) => d === '2027-02-06' || d === '2027-02-07';

const manualAnnual = (staffId: string, date: string, periodId = NEXT, status: LeaveRequest['status'] = 'approved'): LeaveRequest => ({
  id: `m-${staffId}-${date}`, periodId, staffId, date, type: 'annual', status, submittedAt: '2026-12-08T04:00:00Z', cancelledAt: null,
});
const entry = (staffId: string, date: string, shift: 'early' | 'late' = 'early'): RosterEntry => ({ periodId: NEXT, date, shift, staffId, source: 'auto' });

/**
 * A draft of period NEXT: p1 works the late shift and p2 the early shift every day, a1 / a2 / a3 the early shift every
 * day; `extra` adds more entries, `skip` removes `staffId/date` ones. Nobody works the 加班 days 初一 / 初二.
 */
function draft(extra: RosterEntry[] = [], skip: string[] = []): RosterEntry[] {
  const out: RosterEntry[] = [];
  for (const date of datesFrom(NEXT, 42)) {
    if (isOT(date)) continue;
    for (const id of ['p2', 'a1', 'a2', 'a3']) out.push(entry(id, date));
    out.push(entry('p1', date, 'late'));
  }
  return [...out.filter((e) => !skip.includes(`${e.staffId}/${e.date}`)), ...extra];
}

function setup(opts: { leaves?: LeaveRequest[]; roster?: RosterEntry[]; rules?: Record<string, string>; specials?: SpecialDay[]; status?: 'scheduling' | 'published'; periods?: boolean; requirements?: RequirementRow[] } = {}) {
  const clock = new FixedClock('2026-12-22');
  clock.at('2026-12-22T09:00:00+08:00');
  const repo = new InMemoryRepository({
    staff: STAFF,
    periods: [
      { id: '2026-11-30', startDate: '2026-11-30', endDate: '2027-01-10', status: 'published' },
      ...(opts.periods === false ? [] : [{ id: NEXT, startDate: NEXT, endDate: END, status: opts.status ?? 'scheduling' }]),
    ],
    roster: opts.roster ?? draft(),
    leaves: opts.leaves ?? [],
    specialDays: opts.specials ?? CNY,
    requirements: opts.requirements ?? SMALL,
    rules: { [MANAGER_EMAIL_RULE]: 'boss@example.com', [OWNER_EMAIL_RULE]: 'owner@example.com', ...(opts.rules ?? {}) },
  });
  const deps: Deps = { repo, clock, identity: new FakeIdentityVerifier(), tokens: new MemoryTokenService() };
  const tokens = new Map<string, string>();
  const call = (who: string, action: string, params: Record<string, string> = {}) => {
    if (!tokens.has(who)) tokens.set(who, (handleRequest(deps, { action: 'login', idToken: `${who}@example.com` }) as { data: LoginResult }).data.token);
    return handleRequest(deps, { action, token: tokens.get(who)!, ...params });
  };
  const section = (who = 'owner') => data<{ annual: AnnualSection }>(call(who, 'yearStats', { year: '2027' })).annual;
  const row = (id: string, who = 'owner') => section(who).rows.find((r) => r.staffId === id)!;
  const set = (staffId: string, params: Record<string, string>, who = 'owner') => call(who, 'adminSetAnnual', { periodId: NEXT, staffId, ...params });
  const fill = (fillMap: Record<string, number>, who = 'owner') => call(who, 'adminFillAnnual', { periodId: NEXT, fill: JSON.stringify(fillMap) });
  const preview = (who = 'owner') => call(who, 'adminAnnualFillPreview', { periodId: NEXT });
  const annualOn = () => repo.listLeaves(NEXT, END).filter((l) => l.type === 'annual' && l.status !== 'cancelled');
  return { clock, repo, deps, call, section, row, set, fill, preview, annualOn };
}
const data = <T>(res: ApiResponse): T => {
  if (!res.ok) throw new Error(`${res.error.code}: ${res.error.message}`);
  return res.data as T;
};
const code = (res: ApiResponse) => (res.ok ? 'OK' : res.error.code);

describe('年假季 (season around 初一)', () => {
  it('is 初一 − N1 weeks … 初一 + N2 weeks, default 6 and 6; 初一 is the SpecialDays row ending in 初一', () => {
    expect(RULE_DEFAULTS['年假季：初一前幾週']).toBe(6);
    expect(RULE_DEFAULTS['年假季：初一後幾週']).toBe(6);
    expect(seasonAround('2027-02-06', 6, 6)).toMatchObject({ startDate: '2026-12-26', endDate: '2027-03-20', key: SEASON_KEY });
    expect(seasonAround('2027-02-06', 2, 3)).toMatchObject({ startDate: '2027-01-23', endDate: '2027-02-27' });
    const specials = [...CNY, { date: '2027-02-05', kind: 'earlyOnly' as const, note: '除夕', overtimeQuota: 0 }, { date: '2028-01-26', kind: 'overtime' as const, note: '春節初一', overtimeQuota: 3 }];
    expect(seasonOverlapping(specials, 6, 6, NEXT, END)?.chuyi).toBe('2027-02-06');
    expect(seasonOverlapping(specials, 6, 6, '2028-01-10', '2028-02-20')?.chuyi).toBe('2028-01-26');
    expect(seasonOverlapping(specials, 6, 6, '2027-06-01', '2027-07-12')).toBeNull();
    expect(seasonOverlapping(specials, 6, 6, '2027-03-20', '2027-04-30')?.chuyi).toBe('2027-02-06'); // the last day counts
    expect(seasonOverlapping(specials, 6, 6, '2027-03-21', '2027-04-30')).toBeNull();
    expect(ANNUAL_PER_SEASON).toBe(2);
  });

  it('N1 and N2 come from the Rules rows; a typo falls back to 6', () => {
    const season = (rules: Record<string, string>) => seasonFor(setup({ rules }).deps, { startDate: NEXT, endDate: END });
    expect(season({})).toMatchObject({ startDate: '2026-12-26', endDate: '2027-03-20' });
    expect(season({ '年假季：初一前幾週': '2', '年假季：初一後幾週': '3' })).toMatchObject({ startDate: '2027-01-23', endDate: '2027-02-27' });
    expect(season({ '年假季：初一前幾週': 'x', '年假季：初一後幾週': '-1' })).toMatchObject({ startDate: '2026-12-26', endDate: '2027-03-20' });
    expect(season({ '年假季：初一前幾週': '0', '年假季：初一後幾週': '0' })).toMatchObject({ startDate: '2027-02-06', endDate: '2027-02-06' }); // 0 weeks = just 初一
    expect(season({ '年假季：初一前幾週': '0', '年假季：初一後幾週': '0' })!.startDate).toBe('2027-02-06');
    expect(seasonFor(setup({ specials: [] }).deps, { startDate: NEXT, endDate: END })).toBeNull(); // no 初一 in SpecialDays
  });

  it('a period outside the season has no 年假 rows and cannot be set or filled', () => {
    const t = setup({ rules: { '年假季：初一前幾週': '1', '年假季：初一後幾週': '1' } }); // season 1/30–2/13 still overlaps the period; shrink it past the period
    const far = setup({ specials: [{ date: '2027-06-10', kind: 'overtime', note: '初一', overtimeQuota: 1 }] });
    expect(far.section().season).toBeNull();
    expect(far.section().rows).toEqual([]);
    expect(code(far.set('a1', { days: '1' }))).toBe('INVALID_INPUT');
    expect(code(far.preview())).toBe('INVALID_INPUT');
    expect(t.section().season).toMatchObject({ chuyi: '2027-02-06' });
  });
});

describe('剩餘年假天數: automatic value and the 主管\'s override', () => {
  it('= 2 − 年假 days the system already holds in the season outside this period (any blocking status), for everyone rostered', () => {
    const { section, row } = setup({
      leaves: [
        manualAnnual('a1', '2027-03-01', 'LATER', 'pending'), // another period, in the season: counts
        manualAnnual('a2', '2026-12-28', '2026-11-30'), // earlier period, in the season: counts
        manualAnnual('a2', '2027-03-10', 'LATER'),
        manualAnnual('a3', '2026-11-29', '2026-10-19'), // before the period that contains the season start: does not count
        manualAnnual('a4', '2027-03-01', 'LATER', 'cancelled'), // cancelled: does not count
        manualAnnual('p1', '2027-01-20'), // inside this period: that is 已預排, not a deduction
      ],
    });
    expect(section().rows.map((r) => r.staffId)).toEqual(['p1', 'p2', 'a1', 'a2', 'a3', 'a4']); // not the 參與排班 = 否 account
    expect(row('a1')).toMatchObject({ remaining: 1, scheduled: 0, toFill: 1, overridden: false, reserve: false });
    expect(row('a2')).toMatchObject({ remaining: 0, toFill: 0 });
    expect(row('a3')).toMatchObject({ remaining: 2, toFill: 2 });
    expect(row('a4')).toMatchObject({ remaining: 2, toFill: 2 });
    expect(row('p1')).toMatchObject({ remaining: 2, scheduled: 1, toFill: 1 });
    expect(row('p2')).toMatchObject({ remaining: 2, scheduled: 0, toFill: 2 });
  });

  it('counts only 年假 inside both the period and the season for 已預排', () => {
    const { row } = setup({ leaves: [manualAnnual('a1', '2027-01-12'), manualAnnual('a1', '2027-01-13')] });
    expect(row('a1')).toMatchObject({ remaining: 2, scheduled: 2, toFill: 0 });
    const narrow = setup({ rules: { '年假季：初一前幾週': '2' }, leaves: [manualAnnual('a1', '2027-01-12'), manualAnnual('a1', '2027-01-26'), manualAnnual('a1', '2027-01-10', '2026-11-30')] }); // season starts 1/23, but the window starts with its period (1/11): 1/12 counts, the earlier period's 1/10 does not
    expect(narrow.row('a1')).toMatchObject({ scheduled: 2, remaining: 2, toFill: 0 });
  });

  it('the 主管 overwrites it per person; it is stored as an adjustment, so it follows later changes; blank goes back to automatic; audited', () => {
    const { set, row, repo, deps, call } = setup();
    expect(code(set('a1', { days: '1' }))).toBe('OK');
    expect(row('a1')).toMatchObject({ remaining: 1, overridden: true, toFill: 1 });
    expect(repo.listAnnualQuota(SEASON_KEY)).toEqual([{ season: SEASON_KEY, staffId: 'a1', days: -1, reserve: false }]);
    // a later 年假 elsewhere in the season lowers the automatic value; the override keeps its 1 less
    repo.addLeaves([manualAnnual('a1', '2027-03-01', 'LATER')]);
    expect(row('a1')).toMatchObject({ remaining: 0, overridden: true });
    expect(code(set('a1', { days: '2' }))).toBe('OK'); // the typed number is what is shown now
    expect(row('a1').remaining).toBe(2);
    expect(code(set('a1', { days: '0' }))).toBe('OK');
    expect(row('a1')).toMatchObject({ remaining: 0, toFill: 0 });
    expect(code(set('a1', { days: '' }))).toBe('OK');
    expect(row('a1')).toMatchObject({ remaining: 1, overridden: false });
    expect(repo.listAnnualQuota(SEASON_KEY)).toEqual([]);
    for (const bad of ['-1', '1.5', 'abc', '32', '１']) expect(code(set('a1', { days: bad })), bad).toBe('INVALID_INPUT');
    expect(code(set('zz', { days: '1' }))).toBe('NOT_FOUND');
    expect(code(set('s13', { days: '1' }))).toBe('FORBIDDEN');
    set('a2', { days: '1' });
    const audits = (repo as unknown as { data: { audit: { actor: string; action: string; detail: string }[] } }).data.audit.filter((a) => a.action === '年假：設定');
    expect(audits.at(-1)).toMatchObject({ actor: 'owner@example.com', detail: '剩餘 2 → 1（調整 0 → -1）' });
    void deps; void call;
  });

  it('only the 主管 may edit 剩餘 and 本季保留: the 店長 and colleagues are refused (server side) and see canEdit = false', () => {
    const { set, section, row, call } = setup();
    for (const who of ['boss', 'a1']) {
      expect(code(set('a2', { days: '1' }, who)), who).toBe('FORBIDDEN');
      expect(code(set('a2', { reserve: 'yes' }, who)), who).toBe('FORBIDDEN');
    }
    expect(section('owner').canEdit).toBe(true);
    expect(section('boss').canEdit).toBe(false);
    expect(row('a2')).toMatchObject({ remaining: 2, reserve: false });
    // the 店長 sees everyone; a colleague only their own row
    expect(section('boss').rows).toHaveLength(6);
    expect(section('a1').rows.map((r) => r.staffId)).toEqual(['a1']);
    expect(section('a1').canEdit).toBe(false);
    // acting as someone else keeps it refused (impersonation: the target's rights apply)
    expect(code(call('owner', 'adminSetAnnual', { periodId: NEXT, staffId: 'a2', days: '1', actAs: 'a1' }))).toBe('FORBIDDEN');
  });

  it('本季保留 is stored per season and zeroes 待補', () => {
    const { set, row, repo } = setup();
    expect(code(set('a3', { reserve: 'yes' }))).toBe('OK');
    expect(row('a3')).toMatchObject({ reserve: true, remaining: 2, toFill: 0 });
    expect(repo.listAnnualQuota(SEASON_KEY)).toEqual([{ season: SEASON_KEY, staffId: 'a3', days: 0, reserve: true }]);
    expect(code(set('a3', { reserve: 'no' }))).toBe('OK');
    expect(row('a3').toFill).toBe(2);
    expect(repo.listAnnualQuota(SEASON_KEY)).toEqual([]);
    expect(code(set('a3', { reserve: 'maybe' }))).toBe('INVALID_INPUT');
  });

  it('the colleague\'s own leave page shows season numbers', () => {
    const { deps, clock } = setup({ leaves: [manualAnnual('a1', '2027-01-20')], periods: false, roster: [] });
    clock.at('2026-12-08T09:00:00+08:00'); // the registration window of 2027-01-11 is open
    const me = { email: 'a1@example.com', staffId: 'a1', name: 'A1', isAdmin: false, isOwner: false };
    expect(getRegistration(deps, me).annual).toEqual({ remaining: 2, scheduled: 1, reserve: false });
    expect(getRegistration(deps, { ...me, email: 's13@example.com', staffId: 's13' }).annual).toBeNull();
  });
});

describe('補排年假: day choice (pure)', () => {
  const dates = datesFrom('2027-01-11', 14); // Mon 1/11 … Sun 1/24
  const staff = [person('p1', 'pharmacist'), person('a1', 'assistant'), person('a2', 'assistant'), person('a3', 'assistant')];
  const reqs = (min: number) => {
    const day = { early: { pharmacist: { min: 0, ideal: 0 }, assistant: { min, ideal: min } }, late: { pharmacist: { min: 0, ideal: 0 }, assistant: { min: 0, ideal: 0 } } };
    return { weekday: day, saturday: day, sunday: day };
  };
  const plan = (roster: RosterEntry[], wanted: [string, number][], over: { min?: number; off?: string[]; annual?: Record<string, string[]>; specials?: SpecialDay[] } = {}) =>
    planAnnualFill({
      dates, staff, roster, off: new Set(over.off ?? []), annualDays: new Map(Object.entries(over.annual ?? {})), specialDays: over.specials ?? [],
      requirements: reqs(over.min ?? 0), wanted: new Map(wanted),
    });
  const everyDay = (ids: string[], skipDates: string[] = []) => dates.filter((d) => !skipDates.includes(d)).flatMap((d) => ids.map((id) => entry(id, d)));

  it('takes the day with the MOST people working', () => {
    // a1 works every day; on Wed 1/13 two more people work.
    const roster = [...everyDay(['a1']), entry('a2', '2027-01-13'), entry('a3', '2027-01-13')];
    expect(plan(roster, [['a1', 1]]).placements).toEqual([{ staffId: 'a1', date: '2027-01-13' }]);
  });

  it('on a tie avoids Monday, then takes the earliest date', () => {
    const roster = everyDay(['a1']); // equal headcount everywhere; earliest day is Mon 1/11
    expect(plan(roster, [['a1', 1]]).placements).toEqual([{ staffId: 'a1', date: '2027-01-12' }]); // Tuesday, not Monday
    const onlyMondays = [entry('a1', '2027-01-11'), entry('a1', '2027-01-18')];
    expect(plan(onlyMondays, [['a1', 1]]).placements).toEqual([{ staffId: 'a1', date: '2027-01-11' }]); // only Mondays left: earliest
    // headcount still beats the Monday rule
    expect(plan([...everyDay(['a1']), entry('a2', '2027-01-18')], [['a1', 1]]).placements).toEqual([{ staffId: 'a1', date: '2027-01-18' }]);
  });

  it('prefers a day that is not next to the person\'s other 年假, and recounts the headcount after each placement', () => {
    const roster = [...everyDay(['a1']), entry('a2', '2027-01-13'), entry('a3', '2027-01-13'), entry('a2', '2027-01-14')];
    const r = plan(roster, [['a1', 2]]);
    expect(r.placements.map((p) => p.date)).toEqual(['2027-01-13', '2027-01-14']); // 1/13 (3 people), then 1/14 (2 people) beats 1/12 only by headcount
    const adjacentFree = plan(everyDay(['a1'], ['2027-01-12']), [['a1', 2]], { annual: { a1: ['2027-01-12'] }, off: ['a1/2027-01-12'] });
    // 1/13 touches the 年假 on 1/12 and 1/11 is a Monday: 1/14, then (1/15 now touches 1/14) 1/16
    expect(adjacentFree.placements.map((p) => p.date)).toEqual(['2027-01-14', '2027-01-16']);
  });

  it('never takes a day that would push a shift / role below its minimum; skips such days even when they are the fullest', () => {
    // assistants: a1, a2, a3 early every day; minimum 3 → nobody can go off. A 4th assistant on Fri 1/15 only makes that day possible.
    const four = [...everyDay(['a1', 'a2', 'a3']), entry('p1', '2027-01-15'), entry('a2', '2027-01-15')];
    const none = plan(everyDay(['a1', 'a2', 'a3']), [['a1', 1]], { min: 3 });
    expect(none.placements).toEqual([]);
    expect(none.shortfalls).toEqual([{ staffId: 'a1', wanted: 1, placed: 0, reason: 'minHeadcount' }]);
    const staff4 = [...staff, person('a4', 'assistant')];
    const withSpare = planAnnualFill({ dates, staff: staff4, roster: [...four, entry('a4', '2027-01-15')], off: new Set(), annualDays: new Map(), specialDays: [], requirements: reqs(3), wanted: new Map([['a1', 1]]) });
    expect(withSpare.placements).toEqual([{ staffId: 'a1', date: '2027-01-15' }]);
  });

  it('skips a day another 年假 just took below the minimum, shares days between people, never touches 加班 days or 補班 rows', () => {
    // a1 and a2 both want 1; minimum 1 early assistant; a3 always works, so two of three can go on the same fullest day only while 1 stays.
    const roster = [...everyDay(['a1', 'a2', 'a3']), entry('a1', '2027-01-20')];
    const r = plan(roster, [['a1', 1], ['a2', 1]], { min: 1 });
    expect(r.placements.map((p) => p.date)).toEqual(['2027-01-12', '2027-01-13']); // headcount recounted after a1: a2 takes the next fullest day
    expect(plan(everyDay(['a1']), [['a1', 1]], { specials: [{ date: '2027-01-12', kind: 'overtime', note: '加班', overtimeQuota: 1 }] }).placements[0].date).toBe('2027-01-13');
    const makeup: RosterEntry[] = [{ ...entry('a1', '2027-01-12'), source: 'makeup' }];
    expect(plan(makeup, [['a1', 1]]).placements).toEqual([]);
  });

  it('only days the person works and is not already off', () => {
    const roster = [entry('a1', '2027-01-12'), entry('a1', '2027-01-13'), entry('a1', '2027-01-14')];
    expect(plan(roster, [['a1', 1]], { off: ['a1/2027-01-12'] }).placements).toEqual([{ staffId: 'a1', date: '2027-01-13' }]);
    expect(plan(roster, [['a1', 5]]).shortfalls).toEqual([{ staffId: 'a1', wanted: 5, placed: 3, reason: 'noWorkday' }]);
  });
});

describe('補排年假 (the 主管\'s button): the draft, the popup and the write', () => {
  // a1 .. a3 + p2 early and p1 late every day; a4 works only Tue 1/12, Wed 1/13 and Mon 1/18, Tue 1/19 (on 1/13 and 1/19 a3 is off the roster → no: see below).
  const ROSTER = draft(
    [entry('a4', '2027-01-12'), entry('a4', '2027-01-13'), entry('a4', '2027-01-18'), entry('a4', '2027-01-19')],
    ['a3/2027-01-12', 'a3/2027-01-19'], // 1/12 and 1/19 have one person less than 1/13 and 1/18
  );

  it('preview lists everyone with 待補 and the default = the whole 待補 (0 for 本季保留), draft only', () => {
    const { preview, set } = setup({ roster: ROSTER });
    set('a2', { reserve: 'yes' });
    set('a3', { days: '0' });
    const plan = data<{ rows: { staffId: string; toFill: number; suggested: number; reserve: boolean }[] }>(preview());
    const by = Object.fromEntries(plan.rows.map((r) => [r.staffId, r]));
    expect(by.a1).toMatchObject({ toFill: 2, suggested: 2 });
    expect(by.a2).toMatchObject({ toFill: 0, suggested: 0, reserve: true });
    expect(by.a3).toMatchObject({ toFill: 0, suggested: 0 });
    expect(code(setup({ roster: ROSTER, status: 'published' }).preview())).toBe('ALREADY');
    expect(code(setup({ roster: [] }).preview())).toBe('NOT_FOUND'); // no draft yet
    expect(code(setup({ roster: ROSTER, periods: false }).preview())).toBe('NOT_FOUND');
  });

  it('writes 年假 (來源 = 自動分配年假) into the draft on the fullest day, takes the person off that day only, updates the numbers', () => {
    const { fill, repo, annualOn, row } = setup({ roster: ROSTER });
    const before = repo.listRoster(NEXT, END);
    const res = data<AnnualFillResult>(fill({ a4: 1 }));
    expect(res.placed).toEqual([{ staffId: 'a4', name: 'A4', date: '2027-01-13' }]); // 1/13 (6 people) beats 1/12 (5); 1/18 is Monday
    const after = repo.listRoster(NEXT, END);
    expect(before.length - after.length).toBe(1);
    expect(after.some((e) => e.staffId === 'a4' && e.date === '2027-01-13')).toBe(false);
    expect(after.filter((e) => e.staffId !== 'a4' || e.date !== '2027-01-13')).toHaveLength(after.length); // nobody else changed
    expect(annualOn()).toEqual([expect.objectContaining({ staffId: 'a4', date: '2027-01-13', type: 'annual', status: 'approved', periodId: NEXT, auto: true })]);
    expect(row('a4')).toMatchObject({ scheduled: 1, remaining: 2, toFill: 1 });
  });

  it('Monday tie-break: with equal headcount it takes Tuesday, not the earlier Monday', () => {
    const { fill } = setup({ roster: draft([entry('a4', '2027-01-18'), entry('a4', '2027-01-19')]) });
    expect(data<AnnualFillResult>(fill({ a4: 1 })).placed[0].date).toBe('2027-01-19');
  });

  it('refuses more than 待補, 本季保留, strangers, bad numbers, published periods; asking for 0 changes nothing', () => {
    const { fill, set, repo } = setup({ roster: ROSTER });
    expect(code(fill({ a1: 3 }))).toBe('INVALID_INPUT');
    expect(code(fill({ a1: -1 }))).toBe('INVALID_INPUT');
    expect(code(fill({ a1: 1.5 }))).toBe('INVALID_INPUT');
    expect(code(fill({ zz: 1 }))).toBe('NOT_FOUND');
    expect(code(fill({ s13: 1 }))).toBe('NOT_FOUND');
    set('a2', { reserve: 'yes' });
    expect(code(fill({ a2: 1 }))).toBe('INVALID_INPUT');
    const n = repo.listRoster(NEXT, END).length;
    expect(data<AnnualFillResult>(fill({ a1: 0 })).placed).toEqual([]);
    expect(repo.listRoster(NEXT, END)).toHaveLength(n);
    expect(code(setup({ roster: ROSTER, status: 'published' }).fill({ a1: 1 }))).toBe('ALREADY');
  });

  it('is 主管-only: the 店長 and colleagues cannot preview or fill, and nothing is written', () => {
    const { fill, preview, repo, annualOn } = setup({ roster: ROSTER });
    for (const who of ['boss', 'a1']) {
      expect(code(preview(who)), who).toBe('FORBIDDEN');
      expect(code(fill({ a1: 1 }, who)), who).toBe('FORBIDDEN');
    }
    expect(annualOn()).toEqual([]);
    expect(repo.listRoster(NEXT, END)).toHaveLength(ROSTER.length);
  });

  it('can be run again: what was filled is 已預排 now, so 待補 shrinks and the second run adds only the rest', () => {
    const { fill, row, annualOn } = setup({ roster: ROSTER });
    data<AnnualFillResult>(fill({ a1: 1 }));
    expect(row('a1')).toMatchObject({ scheduled: 1, toFill: 1 });
    expect(code(fill({ a1: 2 }))).toBe('INVALID_INPUT');
    data<AnnualFillResult>(fill({ a1: 1 }));
    expect(row('a1')).toMatchObject({ scheduled: 2, toFill: 0 });
    expect(annualOn()).toHaveLength(2);
  });

  it('never fills a day below the minimum staffing (the Requirements tab): nothing placed, shortfall reported', () => {
    // early assistants: a1, a2, a3 work every day; make three the minimum, so none of them can be spared
    const strict = SMALL.map((r) => (r.role === 'assistant' && r.shift === 'early' ? { ...r, min: 3, ideal: 3 } : r));
    const { fill, annualOn } = setup({ roster: draft(), requirements: strict });
    const res = data<AnnualFillResult>(fill({ a1: 1 }));
    expect(res.placed).toEqual([]);
    expect(res.shortfalls).toEqual([{ staffId: 'a1', name: 'A1', wanted: 1, placed: 0, reason: 'minHeadcount', reasonText: '剩下的上班日拿掉這個人都會低於最少人數（需求表）' }]);
    expect(annualOn()).toEqual([]);
  });
});

describe('剩餘年假 adjustment (＋／−) and ignored AnnualQuota rows (owner 2026-12-21)', () => {
  const audits = (repo: unknown) => (repo as { data: { audit: { action: string; target: string; detail: string }[] } }).data.audit;

  it('the 主管 types the signed adjustment; rows show 自動 / 調整 / 剩餘; blank or 0 removes it', () => {
    const { set, row, repo } = setup({ leaves: [manualAnnual('a1', '2026-12-05', '2026-11-30'), manualAnnual('a1', '2027-01-20')] });
    expect(row('a1')).toMatchObject({ auto: 1, adjust: 0, remaining: 1, scheduled: 1, toFill: 0, overridden: false });
    expect(code(set('a1', { adjust: '+1' }))).toBe('OK'); // the 洪婉瀞 case: 2 days this season despite the 12/5 年假
    expect(row('a1')).toMatchObject({ auto: 1, adjust: 1, remaining: 2, scheduled: 1, toFill: 1, overridden: true });
    expect(repo.listAnnualQuota(SEASON_KEY)).toEqual([{ season: SEASON_KEY, staffId: 'a1', days: 1, reserve: false }]);
    expect(code(set('a1', { adjust: '-3' }))).toBe('OK');
    expect(row('a1')).toMatchObject({ adjust: -3, remaining: 0, toFill: 0 }); // never below 0
    expect(code(set('a1', { adjust: '0' }))).toBe('OK');
    expect(repo.listAnnualQuota(SEASON_KEY)).toEqual([]);
    set('a1', { adjust: '2' });
    expect(code(set('a1', { adjust: '' }))).toBe('OK');
    expect(row('a1')).toMatchObject({ adjust: 0, overridden: false });
    for (const bad of ['1.5', 'abc', '32', '-32', '１', '+-1']) expect(code(set('a1', { adjust: bad })), bad).toBe('INVALID_INPUT');
    expect(audits(repo).filter((a) => a.action === '年假：設定').at(-1)).toMatchObject({ detail: '剩餘 3 → 1（調整 +2 → 0）' });
  });

  it('warns (主管／店長 only) about AnnualQuota rows whose 期別 is not a season key, on the 統計 section, the 預排休 page and the 補排 popup', () => {
    const { repo, section, preview, call } = setup();
    const quota = (repo as unknown as { data: { annualQuota?: { season: string; staffId: string; days: number; reserve: boolean }[] } }).data;
    quota.annualQuota = [{ season: SEASON_KEY, staffId: 'a1', days: 1, reserve: false }];
    expect(section().quotaWarning).toBeNull();
    expect(data<{ quotaWarning: string | null }>(preview()).quotaWarning).toBeNull();
    expect(data<{ annualQuotaWarning: string | null }>(call('boss', 'adminPreLeave', { periodId: NEXT })).annualQuotaWarning).toBeNull();
    quota.annualQuota.push({ season: NEXT, staffId: 'a2', days: 1, reserve: false }, { season: NEXT, staffId: 'a3', days: 0, reserve: false }, { season: '', staffId: 'a4', days: 1, reserve: false });
    const w = section().quotaWarning!;
    expect(w).toContain('3 列');
    expect(w).toContain('2027-01-11、（空白）');
    expect(w).toContain('系統不會讀這些列');
    expect(section('boss').quotaWarning).toBe(w);
    expect(section('a1').quotaWarning).toBeNull(); // colleagues do not see it
    expect(data<{ quotaWarning: string | null }>(preview()).quotaWarning).toBe(w);
    expect(data<{ annualQuotaWarning: string | null }>(call('boss', 'adminPreLeave', { periodId: NEXT })).annualQuotaWarning).toBe(w);
    // the ignored rows still change nothing
    expect(section().rows.find((r) => r.staffId === 'a2')).toMatchObject({ adjust: 0, remaining: 2 });
  });

  it('補排年假 logs what was asked per person, how many were placed and who fell short with the reason', () => {
    // early assistants a1 / a2 / a3 every day, minimum 3; a 4th (a4) only on 1/12 → exactly one of them can go, once
    const strict = SMALL.map((r) => (r.role === 'assistant' && r.shift === 'early' ? { ...r, min: 3, ideal: 3 } : r));
    const { fill, repo } = setup({ roster: draft([entry('a4', '2027-01-12')]), requirements: strict });
    const res = data<AnnualFillResult>(fill({ a1: 1, a3: 2 }));
    expect(res.placed.map((x) => [x.staffId, x.date])).toEqual([['a1', '2027-01-12']]);
    expect(res.shortfalls.map((x) => [x.staffId, x.reason])).toEqual([['a3', 'minHeadcount']]);
    const log = audits(repo).filter((a) => a.action.startsWith('補排年假'));
    expect(log[0]).toMatchObject({
      action: '補排年假：要求',
      target: NEXT,
      detail: '要求：A1 1、A3 2；補到 1 天；補不到：A3 要 2 補 0（剩下的上班日拿掉這個人都會低於最少人數（需求表））',
    });
    expect(log.slice(1).map((a) => [a.action, a.target])).toEqual([['補排年假', 'a1 2027-01-12']]);
    // a4 has no shift at all in this draft
    const idle = setup({ roster: draft() });
    expect(data<AnnualFillResult>(idle.fill({ a4: 1 })).shortfalls[0]).toMatchObject({ reason: 'noWorkday' });
    expect(audits(idle.repo).find((a) => a.action === '補排年假：要求')!.detail).toBe('要求：A4 1；補到 0 天；補不到：A4 要 1 補 0（這一期年假季內沒有剩下可改成年假的上班日（沒排班、已休假或是加班日））');
    const ok = setup({ roster: draft() });
    data<AnnualFillResult>(ok.fill({ a1: 1 }));
    expect(audits(ok.repo).find((a) => a.action === '補排年假：要求')!.detail).toBe('要求：A1 1；補到 1 天；全部補滿');
  });
});

describe('the #96 auto placement is gone', () => {
  it('自動排班 writes no 年假 at all, whatever the remaining days; the retired rule and action no longer exist', () => {
    const { deps, call } = setup({ roster: [] });
    autoSchedule(deps, owner, NEXT, { maxIterations: 400, patience: 120 });
    expect(deps.repo.listLeaves(NEXT, END).filter((l) => l.type === 'annual')).toEqual([]);
    expect((RULE_DEFAULTS as Record<string, unknown>)['預設剩餘年假天數']).toBeUndefined();
    expect(code(call('owner', 'adminSetAnnualRemaining', { periodId: NEXT, staffId: 'a1', days: '1' }))).toBe('UNKNOWN_ACTION');
  });

  it('自動排班 keeps 年假 that is already there (pre-scheduled or filled before) as fixed days off, and adds none', () => {
    const { deps } = setup({ roster: [], leaves: [{ ...manualAnnual('a1', '2027-01-20'), auto: true }, manualAnnual('a2', '2027-01-21')] });
    const d = autoSchedule(deps, owner, NEXT, { maxIterations: 600, patience: 200 });
    const rows = (id: string) => d.grid.shifts.flatMap((x) => x.rows).filter((r) => r.staffId === id);
    const idx = (date: string) => d.grid.dates.findIndex((x) => x.date === date);
    expect(rows('a1').every((r) => r.cells[idx('2027-01-20')].kind !== 'on')).toBe(true);
    expect(rows('a2').every((r) => r.cells[idx('2027-01-21')].kind !== 'on')).toBe(true);
    expect(deps.repo.listLeaves(NEXT, END).filter((l) => l.type === 'annual').map((l) => l.id).sort()).toEqual(['m-a1-2027-01-20', 'm-a2-2027-01-21']);
  });
});

describe('Sheet schema backward compatibility', () => {
  it('a LeaveRequests tab without 來源 still reads (manual), the new tab is optional, the auto flag round-trips', () => {
    class Sheet {
      constructor(public data: unknown[][]) {}
      getLastRow() { return this.data.length; }
      getLastColumn() { return this.data[0]?.length ?? 0; }
      getDataRange() { return { getValues: () => this.data.map((r) => [...r]) }; }
      getRange(row: number, col: number, n = 1, m = 1) {
        const self = this;
        const r = {
          getValues: () => Array.from({ length: n }, (_, i) => Array.from({ length: m }, (_, j) => self.data[row - 1 + i]?.[col - 1 + j] ?? '')),
          setValues: (v: unknown[][]) => { v.forEach((x, i) => { self.data[row - 1 + i] ??= []; x.forEach((y, j) => (self.data[row - 1 + i][col - 1 + j] = y)); }); return r; },
          clearContent: () => { self.data.splice(row - 1, n); return r; },
          setNumberFormat: () => r,
          setFontWeight: () => r,
        };
        return r;
      }
      setFrozenRows() {}
    }
    const sheets = new Map<string, Sheet>();
    const ss = { getSheetByName: (n: string) => sheets.get(n) ?? null, insertSheet: (n: string) => { const s = new Sheet([]); sheets.set(n, s); return s; } };
    vi.stubGlobal('LockService', { getScriptLock: () => ({ waitLock: () => {}, releaseLock: () => {} }) });
    vi.stubGlobal('SpreadsheetApp', { flush: () => {} });
    const old = SHEETS.leaves.headers.slice(0, -1); // the tab as it was before the 來源 column
    expect(SHEETS.leaves.headers.at(-1)).toBe('來源');
    sheets.set(SHEETS.leaves.name, new Sheet([[...old], ['L1', NEXT, 'a1', '2027-01-20', '年假', '已核准', '', '']]));
    const repo = new SheetRepository(ss as unknown as GoogleAppsScript.Spreadsheet.Spreadsheet, 'Asia/Taipei');
    expect(repo.listAnnualQuota('年假季:2027-02-06')).toEqual([]); // the tab does not exist yet
    const [l1] = repo.listLeaves('2027-01-01', '2027-12-31');
    expect(l1.auto).toBeUndefined();
    // After setupSheets adds the column, an auto row keeps its flag.
    sheets.get(SHEETS.leaves.name)!.data = [[...SHEETS.leaves.headers]];
    repo.addLeaves([{ ...manualAnnual('a1', '2027-01-21'), auto: true }, manualAnnual('a1', '2027-01-22')]);
    expect(sheets.get(SHEETS.leaves.name)!.data[1].at(-1)).toBe(AUTO_ANNUAL_SOURCE);
    expect(repo.listLeaves('2027-01-01', '2027-12-31').map((l) => !!l.auto)).toEqual([true, false]);
    // settings: the adjustment (signed) and 本季保留 round-trip; other seasons and old #96 rows (期別 = a period id) are not mixed in
    const S = '年假季:2027-02-06';
    repo.replaceSeasonAnnualQuota(S, [{ season: S, staffId: 'a1', days: -1, reserve: false }, { season: S, staffId: 'a2', days: 0, reserve: true }]);
    repo.replaceSeasonAnnualQuota('年假季:2028-01-26', [{ season: '年假季:2028-01-26', staffId: 'a1', days: 1, reserve: false }]);
    sheets.get(SHEETS.annualQuota.name)!.data.push([NEXT, 'a3', 1]); // an old #96 row
    expect(repo.listAnnualQuota(S)).toEqual([{ season: S, staffId: 'a1', days: -1, reserve: false }, { season: S, staffId: 'a2', days: 0, reserve: true }]);
    expect(SHEETS.annualQuota.headers).toEqual(['期別', '人員', '天數', '本季保留']);
    repo.replaceSeasonAnnualQuota(S, []);
    expect(repo.listAnnualQuota('年假季:2028-01-26')).toHaveLength(1);
    expect(sheets.get(SHEETS.annualQuota.name)!.data.some((r) => r[0] === NEXT)).toBe(true); // nothing destroyed
  });
});

describe('年假 counting window = whole periods from the period containing the season start', () => {
  const OLD = '2026-11-30';
  it('counts a 年假 on 12/5 (inside the 11/30 period, before the season) for the season starting 12/26', () => {
    const { row, section } = setup({ leaves: [manualAnnual('a1', '2026-12-05', OLD)] });
    expect(section().season).toMatchObject({ startDate: '2026-12-26', countStartDate: '2026-11-30' });
    expect(row('a1')).toMatchObject({ remaining: 1, toFill: 1 });
    expect(row('a2')).toMatchObject({ remaining: 2, toFill: 2 });
  });

  it('does not double count a day held by several sources (duplicate rows, same day)', () => {
    const dup = { ...manualAnnual('a1', '2026-12-05', OLD), id: 'dup', status: 'pending' as const };
    const { row } = setup({ leaves: [manualAnnual('a1', '2026-12-05', OLD), dup, { ...manualAnnual('a1', '2026-12-05', OLD), id: 'auto', auto: true }] });
    expect(row('a1').remaining).toBe(1);
  });

  it('seen from the 11/30 period itself the 12/5 day is 已預排, not a deduction', () => {
    const { deps } = setup({ leaves: [manualAnnual('a1', '2026-12-05', OLD)] });
    const sec = getAnnualSection(deps, { email: 'o', staffId: null, name: 'o', isAdmin: true, isOwner: true }, { id: OLD, startDate: OLD, endDate: '2027-01-10', status: 'published' });
    const r = sec.rows.find((x) => x.staffId === 'a1')!;
    expect(r).toMatchObject({ remaining: 2, scheduled: 1, toFill: 1 });
  });

  it('does not count periods that lie wholly before the window', () => {
    const { row } = setup({ leaves: [manualAnnual('a1', '2026-11-29', '2026-10-19'), manualAnnual('a1', '2026-11-20', '2026-10-19')] });
    expect(row('a1')).toMatchObject({ remaining: 2 });
  });

  it('補排 still places only inside the season ∩ period', () => {
    const { fill, annualOn, row } = setup({ leaves: [manualAnnual('a1', '2026-12-05', OLD)] });
    expect(row('a1').toFill).toBe(1);
    const res = data<AnnualFillResult>(fill({ a1: 1 }));
    expect(res.placed).toHaveLength(1);
    for (const x of res.placed) expect(x.date >= '2026-12-26' && x.date >= NEXT && x.date <= END).toBe(true);
    expect(annualOn().every((l) => l.date >= NEXT)).toBe(true);
  });
});

describe('補排年假 is a version: 退回上一個版本 takes back exactly that', () => {
  const rosterOf = (repo: InMemoryRepository) => repo.listRoster(NEXT, END).map((e) => `${e.date}|${e.shift}|${e.staffId}|${e.source}`).sort();
  const undoOf = (s: ReturnType<typeof setup>) => data<DraftView>(s.call('owner', 'adminDraft', { periodId: NEXT })).undo;
  const restore = (s: ReturnType<typeof setup>) => s.call('owner', 'adminRestoreRoster', { periodId: NEXT, at: undoOf(s)?.at ?? '' });
  const placedOf = (s: ReturnType<typeof setup>, map: Record<string, number>) => data<AnnualFillResult>(s.fill(map)).placed;

  it('one 退回 = before the 補排: roster, 年假 and 待補 together; what people registered stays', () => {
    const s = setup({ leaves: [manualAnnual('a2', '2027-01-20')], roster: draft([], ['a2/2027-01-20']) });
    data(s.call('owner', 'adminApplyRosterChanges', { periodId: NEXT, ops: JSON.stringify([{ date: '2027-01-12', shift: 'early', from: 'a3' }]) }));
    const before = { roster: rosterOf(s.repo), leaves: s.annualOn().map((l) => l.id), toFill: s.row('a1').toFill };
    expect(before.toFill).toBe(2);
    expect(placedOf(s, { a1: 2, a2: 1 })).toHaveLength(3);
    expect(s.row('a1').toFill).toBe(0);
    expect(undoOf(s)).toMatchObject({ action: '補排年假', count: 2, annual: { days: 3, kept: [] } });

    const d = data<RestoreResult>(restore(s));
    expect(d.annual).toEqual({ days: 3, kept: [] });
    expect(rosterOf(s.repo)).toEqual(before.roster); // the drag before the 補排 is still there
    expect(s.annualOn().map((l) => l.id)).toEqual(before.leaves);
    expect(s.row('a1').toFill).toBe(2);
    expect(d.undo).toMatchObject({ action: '拖曳後儲存', count: 1 });
    expect(d.undo!.annual).toBeUndefined();
    expect(s.repo.listAudit().filter((a) => a.action === '補排年假：退回')).toHaveLength(3);
  });

  it('leaves alone what was changed since, says so before and after, and restores the rest', () => {
    const s = setup();
    const placed = placedOf(s, { a1: 2, a2: 1 });
    const [first, second] = placed.filter((x) => x.staffId === 'a1');
    const third = placed.find((x) => x.staffId === 'a2')!;
    const idOf = (x: { staffId: string; date: string }) => s.annualOn().find((l) => l.staffId === x.staffId && l.date === x.date)!.id;
    // a1's first day becomes 特休, a2's day is cancelled by hand.
    data(s.call('boss', 'adminCancelLeaves', { periodId: NEXT, leaveIds: idOf(first) }));
    data(s.call('boss', 'adminRegisterLeaves', { periodId: NEXT, staffId: 'a1', dates: first.date, type: 'special' }));
    data(s.call('boss', 'adminCancelLeaves', { periodId: NEXT, leaveIds: idOf(third) }));
    const kept = [{ name: 'A1', date: first.date, why: '已改登記特休' }, { name: 'A2', date: third.date, why: '年假已取消' }];
    const sort = (x: { date: string; name: string }[]) => [...x].sort((a, b) => a.name.localeCompare(b.name));
    const info = undoOf(s)!;
    expect(info.annual!.days).toBe(1);
    expect(sort(info.annual!.kept)).toEqual(kept);
    const text = scheduleConfirmNote({ confirming: 'restore', gaps: 0, violations: 0, undo: info });
    expect(text).toContain('「補排年假」');
    expect(text).toContain('這次補排的 1 天年假會一起取消');
    expect(text).toContain('（已改登記特休）');

    const out = data<RestoreResult>(restore(s)).annual!;
    expect(out.days).toBe(1);
    expect(sort(out.kept)).toEqual(kept);
    expect(annualUndoneText(out)).toContain('補排後改過的沒有動，請自己確認');
    const works = (x: { staffId: string; date: string }) => s.repo.listRoster(x.date, x.date).some((e) => e.staffId === x.staffId);
    expect([works(first), works(second), works(third)]).toEqual([false, true, false]); // only the untouched day goes back
    expect(s.repo.listLeaves(first.date, first.date).filter((l) => l.staffId === 'a1' && l.status === 'approved').map((l) => l.type)).toEqual(['special']);
  });

  it('puts a 休早班 / 休晚班 mark the 年假 replaced back', () => {
    const s = setup();
    const days = placedOf(s, { a1: 1 });
    data(restore(s));
    s.clock.at('2026-12-22T09:05:00+08:00');
    s.repo.addUnavailability([{ periodId: NEXT, staffId: 'a1', date: days[0].date, shift: 'late' }]);
    expect(placedOf(s, { a1: 1 })).toEqual(days); // same draft, same choice
    expect(s.repo.listUnavailability(NEXT, END)).toEqual([]);
    data(restore(s));
    expect(s.repo.listUnavailability(NEXT, END)).toEqual([{ periodId: NEXT, staffId: 'a1', date: days[0].date, shift: 'late' }]);
  });

  it('a later change is undone first; nothing placed = no version', () => {
    const s = setup();
    data(s.fill({ a1: 0 }));
    expect(undoOf(s)).toBeNull();
    placedOf(s, { a1: 1 });
    const filled = rosterOf(s.repo);
    data(s.call('owner', 'adminApplyRosterChanges', { periodId: NEXT, ops: JSON.stringify([{ date: '2027-01-12', shift: 'late', from: 'p1' }]) }));
    data(restore(s));
    expect(rosterOf(s.repo)).toEqual(filled);
    expect(s.annualOn()).toHaveLength(1); // the 年假 belong to the version before
    data(restore(s));
    expect(s.annualOn()).toHaveLength(0);
  });

  it('is refused rather than written without a version', () => {
    const s = setup();
    s.repo.replaceRosterNotes(NEXT, [{ periodId: NEXT, staffId: 'a1', weekStart: NEXT, days: 5, target: 5, reason: 'x'.repeat(SNAPSHOT_MAX_CHARS) }]);
    const before = rosterOf(s.repo);
    expect(code(s.fill({ a1: 1 }))).toBe('INVALID_INPUT');
    expect(rosterOf(s.repo)).toEqual(before);
    expect(s.annualOn()).toEqual([]);
  });

  it('the snapshot cell carries the list; code from before reads the rest, a damaged list is not a version', () => {
    const fill = { leaves: [{ id: 'x', staffId: 'a1', date: '2027-01-12' }], marks: [{ staffId: 'a1', date: '2027-01-12', shift: 'late' as const }] };
    const text = encodeSnapshot([entry('a1', '2027-01-12')], [], fill);
    expect(decodeSnapshot(NEXT, text)?.fill).toEqual(fill);
    expect(decodeSnapshot(NEXT, encodeSnapshot([], []))).toEqual({ roster: [], notes: [] });
    expect(decodeSnapshot(NEXT, JSON.stringify({ ...JSON.parse(text), f: { l: [['x']], m: [] } }))).toBeNull();
  });
});
