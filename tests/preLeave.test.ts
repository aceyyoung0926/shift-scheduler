import { describe, expect, it } from 'vitest';
import {
  FakeIdentityVerifier,
  FixedClock,
  InMemoryRepository,
  MemoryTokenService,
} from '../src/adapters/memory/InMemoryRepository';
import { handleRequest, type ApiResponse } from '../src/app/api';
import { MANAGER_EMAIL_RULE, OWNER_EMAIL_RULE, type LoginResult } from '../src/app/auth';
import type { Deps, RequirementRow } from '../src/app/ports';
import { defaultRequirementRows } from '../src/app/requirements';
import { leaveCountOn, leaveLevelOn, preLeaveWarnings, type PreLeaveCell, type PreLeaveView } from '../src/app/preLeave';
import { autoSchedule } from '../src/app/rosterAdmin';
import { datesFrom } from '../src/domain/dates';
import { preLeaveGridHtml } from '../web/src/preLeavePage';
import type { ShiftCode, SpecialDay, Staff } from '../src/domain/types';

// Period 2027-01-11 .. 2027-02-21: registration opens 2026-12-07 12:00. Most
// tests run on 2026-12-01, i.e. BEFORE it opens: the manager works anyway.
const NEXT = '2027-01-11';
const WED = '2027-01-13';
const THU = '2027-01-14';
const SAT = '2027-01-16';
const OT = '2027-02-06'; // overtime day (初一)
const EVE = '2027-02-05'; // early-only day (除夕)

const person = (id: string, role: Staff['role'], allowedShifts: ShiftCode[] = ['early', 'late']): Staff => ({
  id,
  name: id.toUpperCase(),
  shortName: id[0],
  role,
  allowedShifts,
  email: `${id}@example.com`,
  startDate: null,
  endDate: null,
});

const STAFF = [
  person('p1', 'pharmacist'),
  person('p2', 'pharmacist'),
  person('a1', 'assistant'),
  person('a2', 'assistant'),
  person('a3', 'assistant'),
  person('a4', 'assistant'),
  person('ae', 'assistant', ['early']),
];

const SPECIAL: SpecialDay[] = [
  { date: EVE, kind: 'earlyOnly', note: '除夕', overtimeQuota: 3 },
  { date: OT, kind: 'overtime', note: '初一', overtimeQuota: 1 },
];

/** 1 pharmacist + 1 assistant per shift: small enough to schedule fast. */
const SMALL: RequirementRow[] = defaultRequirementRows().map((r) => ({ ...r, min: 1, ideal: 1 }));

function setup(today = '2026-12-01') {
  const clock = new FixedClock(today);
  const repo = new InMemoryRepository({
    // Sheet order differs from id order on purpose: the page follows the Staff tab.
    staff: [STAFF[2], STAFF[0], STAFF[3], STAFF[1], STAFF[4], STAFF[5], STAFF[6]],
    periods: [{ id: '2026-11-30', startDate: '2026-11-30', endDate: '2027-01-10', status: 'published' }],
    roster: [],
    requirements: SMALL,
    rules: { [MANAGER_EMAIL_RULE]: 'boss@example.com', [OWNER_EMAIL_RULE]: 'owner@example.com' },
    specialDays: SPECIAL,
  });
  const deps: Deps = { repo, clock, identity: new FakeIdentityVerifier(), tokens: new MemoryTokenService() };
  const tokens = new Map<string, string>();
  const call = (who: string, action: string, params: Record<string, string> = {}) => {
    if (!tokens.has(who)) {
      const email = `${who}@example.com`;
      tokens.set(who, (handleRequest(deps, { action: 'login', idToken: email }) as { data: LoginResult }).data.token);
    }
    return handleRequest(deps, { action, token: tokens.get(who)!, ...params });
  };
  const view = (who = 'boss', periodId = NEXT) => data<PreLeaveView>(call(who, 'adminPreLeave', { periodId }));
  const set = (staffId: string, date: string, mark: string, who = 'boss') =>
    call(who, 'adminSetPreLeave', { periodId: NEXT, staffId, date, mark });
  const cellOf = (staffId: string, date: string): PreLeaveCell | null => {
    const v = view();
    return v.people.find((p) => p.staffId === staffId)!.cells[v.dates.findIndex((d) => d.date === date)];
  };
  /** The overtime shifts the person has on that date, as the view shows them. */
  const overtimeOf = (staffId: string, date: string): ShiftCode[] => {
    const v = view();
    const o = v.people.find((p) => p.staffId === staffId)!.overtime[v.dates.findIndex((d) => d.date === date)];
    return (['early', 'late'] as const).filter((s) => o?.[s]);
  };
  return { clock, repo, deps, call, view, set, cellOf, overtimeOf };
}

function data<T>(res: ApiResponse): T {
  if (!res.ok) throw new Error(`${res.error.code}: ${res.error.message}`);
  return res.data as T;
}
const code = (res: ApiResponse) => (res.ok ? 'OK' : res.error.code);
const message = (res: ApiResponse) => (res.ok ? '' : res.error.message);

describe('the empty period grid', () => {
  it('lists every active person in roster order, one cell per day, before registration opens', () => {
    const { view } = setup();
    const v = view();
    expect(v.window).toMatchObject({ periodId: NEXT, state: 'before' });
    expect(v.dates).toHaveLength(42);
    expect(v.dates[0]).toMatchObject({ date: NEXT, weekday: 0 });
    // pharmacists first, then assistants; inside a role the Staff tab order (a1 is listed before a3 etc.)
    expect(v.people.map((p) => p.staffId)).toEqual(['p1', 'p2', 'a1', 'a2', 'a3', 'a4', 'ae']);
    expect(v.people.every((p) => p.cells.length === 42 && p.cells.every((c) => c === null))).toBe(true);
  });

  it('offers the periods around today and says which dates are special', () => {
    const { view } = setup();
    const v = view();
    expect(v.windows.map((w) => w.periodId)).toContain(NEXT);
    expect(v.dates.find((d) => d.date === OT)!.special).toMatchObject({ kind: 'overtime' });
    expect(v.dates.find((d) => d.date === OT)!.overtimeQuota).toBe(1);
    expect(v.caps.assistant[v.dates.findIndex((d) => d.date === WED)]).toBe(2);
    expect(v.caps.assistant[v.dates.findIndex((d) => d.date === SAT)]).toBe(3);
    expect(v.caps.pharmacist[0]).toBe(1);
    expect(v.designatedCap).toBe(6);
  });

  it('shows registrations that already exist (colleagues registered, window open)', () => {
    const { call, view, clock } = setup('2026-12-08');
    clock.at('2026-12-08T09:00:00+08:00');
    expect(code(call('a1', 'registerLeave', { date: WED }))).toBe('OK');
    const cell = view().people.find((p) => p.staffId === 'a1')!.cells[2];
    expect(cell).toMatchObject({ kind: 'leave', type: 'designated', status: 'active' });
  });

  it('is filled by the 店長 and the 主管 alike; colleagues are refused', () => {
    const { call, set, view } = setup();
    expect(code(call('a1', 'adminPreLeave', { periodId: NEXT }))).toBe('FORBIDDEN');
    expect(code(set('a1', WED, 'designated', 'a2'))).toBe('FORBIDDEN');
    expect(view('owner').dates).toHaveLength(42);
    expect(code(set('a1', WED, 'designated', 'owner'))).toBe('OK');
  });

  it('lets the 主管 set and clear cells of every mark kind, audited as the 主管', () => {
    const { set, repo, cellOf, overtimeOf } = setup();
    expect(code(set('a1', WED, 'designated', 'owner'))).toBe('OK');
    expect(cellOf('a1', WED)).toMatchObject({ kind: 'leave', type: 'designated', status: 'approved' });
    const audit = repo.listAudit().find((a) => a.target === `a1 ${WED}`)!;
    expect(audit.actor).toBe('owner@example.com');
    expect(set('a1', THU, 'earlyOnly', 'owner').ok).toBe(true);
    expect(cellOf('a1', THU)).toMatchObject({ kind: 'only', shift: 'early' });
    expect(set('a2', OT, 'overtimeEarly', 'owner').ok).toBe(true);
    expect(overtimeOf('a2', OT)).toEqual(['early']);
    expect(set('a2', OT, 'clearOvertimeEarly', 'owner').ok).toBe(true);
    expect(overtimeOf('a2', OT)).toEqual([]);
    // clear them again
    for (const [id, d] of [['a1', WED], ['a1', THU]] as const) {
      expect(set(id, d, '', 'owner').ok).toBe(true);
      expect(cellOf(id, d)).toBeNull();
    }
  });

  it('lets the 主管 register leave too; publishing is the 主管\'s alone, so the 店長 is refused', () => {
    const { call } = setup();
    expect(code(call('owner', 'adminRegisterLeaves', { staffId: 'a1', dates: WED, type: 'designated', periodId: NEXT }))).toBe('OK');
    expect(code(call('boss', 'adminPublishRoster', { periodId: NEXT }))).toBe('FORBIDDEN');
    expect(code(call('boss', 'adminAutoSchedule', { periodId: NEXT }))).toBe('FORBIDDEN');
  });

  it('a colleague cannot set a cell even for themselves; the 店長 is unchanged', () => {
    const { set, cellOf } = setup();
    expect(code(set('a1', WED, 'designated', 'a1'))).toBe('FORBIDDEN');
    expect(cellOf('a1', WED)).toBeNull();
    expect(code(set('a1', WED, 'designated', 'boss'))).toBe('OK');
  });
});

describe('休 / 特休 / 年假 are leave entered on the person\'s behalf', () => {
  it('registers approved leave before the window opens and audits the manager as actor', () => {
    const { set, repo, cellOf } = setup();
    expect(code(set('a1', WED, 'designated'))).toBe('OK');
    expect(cellOf('a1', WED)).toMatchObject({ kind: 'leave', type: 'designated', status: 'approved' });
    const leave = repo.listLeaves(WED, WED)[0];
    expect(leave).toMatchObject({ periodId: NEXT, staffId: 'a1', status: 'approved' });
    const audit = repo.listAudit().find((a) => a.target === `a1 ${WED}`)!;
    expect(audit.actor).toBe('boss@example.com');
    expect(audit.action).toBe('店長代登記');
  });

  it('maps 特休 and 年假 to their own leave types', () => {
    const { set, cellOf } = setup();
    set('a1', WED, 'special');
    set('a1', THU, 'annual');
    expect(cellOf('a1', WED)).toMatchObject({ type: 'special' });
    expect(cellOf('a1', THU)).toMatchObject({ type: 'annual' });
  });

  it('accepts past the daily cap and the period cap, as the existing manager registration does (the page warns)', () => {
    const { set, view } = setup();
    for (const id of ['a1', 'a2', 'a3']) expect(code(set(id, WED, 'designated'))).toBe('OK');
    const v = view();
    expect(preLeaveWarnings(v).days).toEqual([{ date: WED, role: 'assistant', taken: 3, cap: 2 }]);
    const wedI = v.dates.findIndex((d) => d.date === WED);
    expect(leaveCountOn(v, wedI)).toEqual({ pharmacist: 0, assistant: 3, over: true });
    const seven = datesFrom('2027-02-01', 7);
    for (const d of seven) set('a4', d, 'designated');
    expect(preLeaveWarnings(view()).people).toEqual([{ staffId: 'a4', designated: 7, cap: 6 }]);
  });

  it('counts 特休 with 指定休假 toward the 6 days, but not 年假', () => {
    const { set, view } = setup();
    for (const d of datesFrom('2027-02-01', 5)) set('a4', d, 'designated');
    set('a4', '2027-02-08', 'special');
    set('a4', '2027-02-09', 'annual');
    expect(preLeaveWarnings(view()).people).toEqual([]);
    set('a4', '2027-02-10', 'special');
    expect(preLeaveWarnings(view()).people).toEqual([{ staffId: 'a4', designated: 7, cap: 6 }]);
  });

  it('removes a leave when cleared, freeing the daily count', () => {
    const { set, cellOf, repo } = setup();
    set('a1', WED, 'designated');
    expect(code(set('a1', WED, ''))).toBe('OK');
    expect(cellOf('a1', WED)).toBeNull();
    expect(repo.listLeaves(WED, WED)[0].status).toBe('cancelled');
    expect(repo.listAudit().some((a) => a.action === '店長代取消')).toBe(true);
  });

  it('is idempotent: the same mark twice leaves one row', () => {
    const { set, repo } = setup();
    set('a1', WED, 'designated');
    set('a1', WED, 'designated');
    expect(repo.listLeaves(WED, WED).filter((l) => l.status !== 'cancelled')).toHaveLength(1);
  });

  it('refuses a published period and a date outside it', () => {
    const { set, repo } = setup();
    expect(code(set('a1', '2027-03-01', 'designated'))).toBe('INVALID_DATE');
    expect(code(set('zz', WED, 'designated'))).toBe('NOT_FOUND');
    repo.savePeriod({ id: NEXT, startDate: NEXT, endDate: '2027-02-21', status: 'published' });
    expect(code(set('a1', WED, 'designated'))).toBe('ALREADY');
  });
});

describe('早班 / 晚班 only (不排 the other shift)', () => {
  it('早班 stores 不排 late; 晚班 stores 不排 early', () => {
    const { set, repo, cellOf } = setup();
    set('a1', WED, 'earlyOnly');
    set('a2', WED, 'lateOnly');
    expect(repo.listUnavailability(WED, WED)).toEqual(
      expect.arrayContaining([
        { periodId: NEXT, staffId: 'a1', date: WED, shift: 'late' },
        { periodId: NEXT, staffId: 'a2', date: WED, shift: 'early' },
      ]),
    );
    expect(cellOf('a1', WED)).toEqual({ kind: 'only', shift: 'early' });
    expect(cellOf('a2', WED)).toEqual({ kind: 'only', shift: 'late' });
  });

  it('takes no leave allowance and is audited', () => {
    const { set, repo, view } = setup();
    set('a1', WED, 'earlyOnly');
    expect(repo.listLeaves(WED, WED)).toEqual([]);
    expect(preLeaveWarnings(view()).days).toEqual([]);
    const audit = repo.listAudit().find((a) => a.target === `a1 ${WED}`)!;
    expect(audit.actor).toBe('boss@example.com');
  });

  it('replaces another mark in the same cell, and clears', () => {
    const { set, repo, cellOf } = setup();
    set('a1', WED, 'designated');
    set('a1', WED, 'lateOnly');
    expect(cellOf('a1', WED)).toEqual({ kind: 'only', shift: 'late' });
    expect(repo.listLeaves(WED, WED)[0].status).toBe('cancelled');
    set('a1', WED, 'earlyOnly');
    expect(repo.listUnavailability(WED, WED)).toEqual([{ periodId: NEXT, staffId: 'a1', date: WED, shift: 'late' }]);
    set('a1', WED, '');
    expect(repo.listUnavailability(WED, WED)).toEqual([]);
    expect(cellOf('a1', WED)).toBeNull();
  });

  it('refuses a person who already works only that shift', () => {
    const { set } = setup();
    const res = set('ae', WED, 'earlyOnly');
    expect(code(res)).toBe('INVALID_INPUT');
    expect(message(res)).toContain('只上早班');
    expect(code(set('ae', WED, 'lateOnly'))).toBe('FORBIDDEN');
  });
});

describe('加班 (overtime sign-up)', () => {
  it('signs the person up on an overtime day', () => {
    const { set, repo, cellOf, overtimeOf } = setup();
    expect(code(set('a1', OT, 'overtimeEarly'))).toBe('OK');
    expect(overtimeOf('a1', OT)).toEqual(['early']);
    expect(cellOf('a1', OT)).toBeNull(); // overtime is not the one-mark cell
    expect(repo.listOvertime(OT, OT)[0]).toMatchObject({ staffId: 'a1', shift: 'early', status: 'active', periodId: NEXT });
    expect(repo.listAudit().find((a) => a.target === `a1 ${OT}`)!.actor).toBe('boss@example.com');
  });

  it('says why a normal day cannot take overtime', () => {
    const { set } = setup();
    const res = set('a1', WED, 'overtimeLate');
    expect(code(res)).toBe('INVALID_DATE');
    expect(message(res)).toContain('不是加班日');
    expect(code(set('a1', EVE, 'overtimeEarly'))).toBe('INVALID_DATE');
  });

  it('has no shift limit: any person, either shift or both on the same day, whatever 可上班別 says', () => {
    const { set, overtimeOf, repo } = setup();
    // ae normally only works the early shift: late overtime is still fine
    expect(code(set('ae', OT, 'overtimeLate'))).toBe('OK');
    expect(overtimeOf('ae', OT)).toEqual(['late']);
    // and both shifts of the same day for one person
    expect(code(set('a1', OT, 'overtimeEarly'))).toBe('OK');
    expect(code(set('a1', OT, 'overtimeLate'))).toBe('OK');
    expect(overtimeOf('a1', OT)).toEqual(['early', 'late']);
    expect(repo.listOvertime(OT, OT).filter((o) => o.staffId === 'a1' && o.status === 'active').map((o) => o.shift).sort()).toEqual(['early', 'late']);
    // asking again changes nothing
    expect(code(set('a1', OT, 'overtimeLate'))).toBe('OK');
    expect(repo.listOvertime(OT, OT).filter((o) => o.staffId === 'a1' && o.status === 'active').length).toBe(2);
  });

  it('is not blocked by an only-early / only-late mark, and does not touch it', () => {
    const { set, cellOf, overtimeOf } = setup();
    expect(code(set('a1', OT, 'earlyOnly'))).toBe('OK');
    expect(code(set('a1', OT, 'overtimeLate'))).toBe('OK'); // even the shift the mark excludes
    expect(code(set('a1', OT, 'overtimeEarly'))).toBe('OK');
    expect(cellOf('a1', OT)).toMatchObject({ kind: 'only', shift: 'early' });
    expect(overtimeOf('a1', OT)).toEqual(['early', 'late']);
    // changing the cell mark leaves the overtime alone
    expect(code(set('a1', OT, 'lateOnly'))).toBe('OK');
    expect(code(set('a1', OT, ''))).toBe('OK');
    expect(cellOf('a1', OT)).toBeNull();
    expect(overtimeOf('a1', OT)).toEqual(['early', 'late']);
  });

  it('removes each shift on its own and clearing the cell never cancels overtime', () => {
    const { set, repo, overtimeOf } = setup();
    set('a1', OT, 'overtimeEarly');
    set('a1', OT, 'overtimeLate');
    expect(code(set('a1', OT, 'clearOvertimeLate'))).toBe('OK');
    expect(overtimeOf('a1', OT)).toEqual(['early']);
    expect(code(set('a1', OT, 'clearOvertimeLate'))).toBe('OK'); // nothing there: no error
    expect(code(set('a1', OT, ''))).toBe('OK');
    expect(overtimeOf('a1', OT)).toEqual(['early']);
    expect(code(set('a1', OT, 'clearOvertimeEarly'))).toBe('OK');
    expect(overtimeOf('a1', OT)).toEqual([]);
    expect(repo.listOvertime(OT, OT).every((o) => o.status === 'cancelled')).toBe(true);
  });

  it('only warns when the places are used up (the page shows it in red)', () => {
    const { set, view } = setup();
    set('a1', OT, 'overtimeEarly');
    expect(code(set('a2', OT, 'overtimeEarly'))).toBe('OK');
    expect(preLeaveWarnings(view()).overtime).toEqual([{ date: OT, shift: 'early', taken: 2, quota: 1 }]);
  });

  it('refuses overtime on a day the person has whole-day leave, and leave on a day with overtime', () => {
    const { set, cellOf, overtimeOf, repo } = setup();
    set('a1', OT, 'designated');
    const res = set('a1', OT, 'overtimeEarly');
    expect(code(res)).toBe('INVALID_INPUT');
    expect(message(res)).toContain('不能並存');
    expect(cellOf('a1', OT)).toMatchObject({ kind: 'leave' }); // the leave stays
    expect(overtimeOf('a1', OT)).toEqual([]);
    set('a1', OT, '');
    set('a1', OT, 'overtimeLate');
    const res2 = set('a1', OT, 'special');
    expect(code(res2)).toBe('INVALID_INPUT');
    expect(overtimeOf('a1', OT)).toEqual(['late']); // the overtime stays
    expect(cellOf('a1', OT)).toBeNull();
    expect(repo.listOvertime(OT, OT).find((o) => o.staffId === 'a1')!.status).toBe('active');
  });
});

describe('special days in 預排休', () => {
  it('reports each special day with its kind and quota to the grid', () => {
    const { view } = setup();
    const v = view();
    const eve = v.dates.find((d) => d.date === EVE)!;
    expect(v.dates.length).toBe(42);
    expect(eve.special).toEqual({ kind: 'earlyOnly', note: '除夕' });
    expect(v.dates.find((d) => d.date === OT)!.special?.kind).toBe('overtime');
  });

  it('refuses every late-shift mark on an early-only day, on the server', () => {
    const { set, cellOf, repo } = setup();
    for (const mark of ['lateOnly', 'overtimeLate', 'overtimeEarly']) {
      const res = set('a1', EVE, mark);
      expect(code(res), mark).not.toBe('OK');
    }
    const late = set('a1', EVE, 'lateOnly');
    expect(code(late)).toBe('FORBIDDEN');
    expect(message(late)).toContain('只開早班');
    expect(code(set('a1', EVE, 'overtimeLate'))).toBe('FORBIDDEN');
    expect(cellOf('a1', EVE)).toBeNull();
    expect(repo.listOvertime(EVE, EVE)).toEqual([]);
    expect(repo.listUnavailability(EVE, EVE)).toEqual([]);
  });

  it('keeps the early shift and whole-day leave working on an early-only day', () => {
    const { set, cellOf } = setup();
    expect(code(set('a1', EVE, 'earlyOnly'))).toBe('OK');
    expect(cellOf('a1', EVE)).toMatchObject({ kind: 'only', shift: 'early' });
    expect(code(set('a2', EVE, 'designated'))).toBe('OK');
    expect(cellOf('a2', EVE)).toMatchObject({ kind: 'leave' });
  });

  it('a refused late mark leaves what was there in place', () => {
    const { set, cellOf } = setup();
    set('a1', EVE, 'earlyOnly');
    expect(code(set('a1', EVE, 'lateOnly'))).toBe('FORBIDDEN');
    expect(cellOf('a1', EVE)).toMatchObject({ kind: 'only', shift: 'early' });
  });

  it('takes 加班 in both shifts of an overtime day, up to its quota shown to the page', () => {
    const { set, view } = setup();
    expect(code(set('a1', OT, 'overtimeEarly'))).toBe('OK');
    expect(code(set('a2', OT, 'overtimeLate'))).toBe('OK');
    const v = view();
    const i = v.dates.findIndex((d) => d.date === OT);
    expect(v.dates[i].overtimeQuota).toBe(1);
    expect(v.people.filter((p) => p.overtime[i]).length).toBe(2);
    expect(preLeaveWarnings(v).overtime).toEqual([]); // 1 per shift, quota 1
  });
});

describe('自動排班 takes these as inputs', () => {
  it('keeps 早班only / 晚班only / 休假 / 加班 and the daily caps', () => {
    const { set, deps, view } = setup('2026-12-22');
    // the day the period is being scheduled: registration closed 12/21, manager enters nothing new except through the page
    const early = ['a1', THU];
    const late = ['a2', THU];
    expect(code(set(early[0], early[1], 'earlyOnly'))).toBe('OK');
    expect(code(set(late[0], late[1], 'lateOnly'))).toBe('OK');
    set('a3', THU, 'designated');
    set('a4', THU, 'special');
    set('a1', WED, 'annual');
    set('a2', SAT, 'overtimeLate');
    expect(code(set('a2', OT, 'overtimeLate'))).toBe('OK');

    const draft = autoSchedule(deps, { email: 'boss@example.com', staffId: null, name: '店長', isAdmin: true, isOwner: false }, NEXT, {
      maxIterations: 3000,
      patience: 1000,
    });
    const roster = deps.repo.listRoster(NEXT, '2027-02-21').filter((e) => e.periodId === NEXT);
    const on = (id: string, date: string) => roster.filter((e) => e.staffId === id && e.date === date).map((e) => e.shift);

    // a1: never late on THU (earlyOnly); a2: never early on THU (lateOnly)
    expect(on('a1', THU)).not.toContain('late');
    expect(on('a2', THU)).not.toContain('early');
    // leave days are off
    expect(on('a3', THU)).toEqual([]);
    expect(on('a4', THU)).toEqual([]);
    expect(on('a1', WED)).toEqual([]);
    // overtime is placed exactly as signed up
    expect(roster.filter((e) => e.date === OT).map((e) => `${e.staffId}/${e.shift}`)).toEqual(['a2/late']);
    // the page's caps: the entries above stay within them and the draft has no hard-rule problem about them
    expect(preLeaveWarnings(view()).days).toEqual([]);
    expect(draft.violations.filter((v) => v.rule === 'shiftUnavailable' || v.rule === 'onLeave')).toEqual([]);
  });

  it('still honours a person marked 早班only when that is the only way to fill a shift: a gap, not a broken rule', () => {
    const { set, deps } = setup('2026-12-22');
    // every assistant who can work late is marked early-only on THU: the late shift cannot be filled by them
    for (const id of ['a1', 'a2', 'a3', 'a4']) set(id, THU, 'earlyOnly');
    autoSchedule(deps, { email: 'boss@example.com', staffId: null, name: '店長', isAdmin: true, isOwner: false }, NEXT, {
      maxIterations: 3000,
      patience: 1000,
    });
    const late = deps.repo
      .listRoster(THU, THU)
      .filter((e) => e.periodId === NEXT && e.shift === 'late' && STAFF.find((s) => s.id === e.staffId)!.role === 'assistant');
    expect(late).toEqual([]);
  });
});

describe('休假人數 abnormal flag follows the red daily-cap warning', () => {
  it('is over exactly when preLeaveWarnings lists the day (either role over its cap)', () => {
    const { set, view } = setup();
    set('a1', WED, 'designated');
    set('a2', WED, 'designated');
    set('p1', WED, 'designated'); // 1 pharmacist + 2 assistants = at both caps
    let v = view();
    const i = v.dates.findIndex((d) => d.date === WED);
    expect(leaveCountOn(v, i)).toEqual({ pharmacist: 1, assistant: 2, over: false });
    expect(preLeaveWarnings(v).days).toEqual([]);
    set('p2', WED, 'designated'); // a second pharmacist
    v = view();
    expect(leaveCountOn(v, i)).toMatchObject({ pharmacist: 2, assistant: 2, over: true });
    expect(preLeaveWarnings(v).days).toEqual([{ date: WED, role: 'pharmacist', taken: 2, cap: 1 }]);
    // every day: flag <=> some warning on that date
    v.dates.forEach((d, k) => expect(leaveCountOn(v, k).over).toBe(preLeaveWarnings(v).days.some((w) => w.date === d.date)));
  });
});

describe('額滿 / 超額 per role', () => {
  const rowOf = (html: string, name: string) => html.match(new RegExp(`<tr class="pl-level"><th class="pl-name">${name}</th>.*?</tr>`, 's'))![0];

  it('exactly at the cap = 額滿, past it = 超額 with the red count as before; judged per role', () => {
    const { set, view } = setup();
    set('p1', WED, 'designated');
    set('a1', THU, 'designated');
    set('a2', THU, 'designated');
    let v = view();
    const [w, t] = [WED, THU].map((x) => v.dates.findIndex((d) => d.date === x));
    expect(leaveLevelOn(v, w)).toEqual({ pharmacist: 'full', assistant: null });
    expect(leaveLevelOn(v, t)).toEqual({ pharmacist: null, assistant: 'full' });
    expect(preLeaveWarnings(v).days).toEqual([]);
    expect(preLeaveGridHtml(v, 'early')).not.toContain('pl-alert');
    expect(code(set('p2', WED, 'designated'))).toBe('OK'); // still allowed
    v = view();
    expect(leaveLevelOn(v, w)).toEqual({ pharmacist: 'over', assistant: null });
    for (const shift of ['early', 'late'] as const) {
      const html = preLeaveGridHtml(v, shift);
      expect(rowOf(html, '藥師')).toContain('<span class="over-tag">超額</span>');
      expect(rowOf(html, '藥師')).not.toContain('額滿');
      expect(rowOf(html, '助理').match(/額滿/g)).toHaveLength(1);
      expect(html.match(/pl-alert/g)).toHaveLength(1);
    }
  });

  it('follows a change on the page before it is saved, and never marks an 加班日 full', () => {
    const v = setup().view();
    const i = v.dates.findIndex((d) => d.date === WED);
    const cell = { kind: 'leave', id: '', type: 'designated', status: 'approved' } as const;
    v.people.find((p) => p.staffId === 'p1')!.cells[i] = cell;
    expect(rowOf(preLeaveGridHtml(v, 'early'), '藥師')).toContain('額滿');
    v.people.find((p) => p.staffId === 'p1')!.cells[i] = null;
    expect(rowOf(preLeaveGridHtml(v, 'early'), '藥師')).not.toContain('額滿');
    const ot = v.dates.findIndex((d) => d.date === OT);
    v.people.find((p) => p.staffId === 'p1')!.cells[ot] = cell;
    expect(leaveLevelOn(v, ot).pharmacist).toBeNull();
  });
});

describe('晚班人數上限 warning', () => {
  it('turns red when the late overtime sign-ups alone exceed the ceiling, but still saves', () => {
    const { set, view } = setup();
    // OT is a Saturday: the 週末晚班人數上限 (3) replaces the 晚班人數上限 (4).
    for (const id of ['p1', 'a1', 'a2']) expect(code(set(id, OT, 'overtimeLate'))).toBe('OK');
    expect(preLeaveWarnings(view()).lateOver).toEqual([]);
    expect(code(set('a3', OT, 'overtimeLate'))).toBe('OK');
    expect(view().lateCap).toBe(4);
    expect(view().weekendLateCap).toBe(3);
    expect(preLeaveWarnings(view()).lateOver).toEqual([{ date: OT, shift: 'late', taken: 4, cap: 3 }]);
    // The early shift has no total ceiling.
    expect(preLeaveWarnings(view()).overtime.every((w) => w.shift === 'late' || w.taken > 0)).toBe(true);
  });
});
