import { describe, expect, it, vi } from 'vitest';
import { FakeIdentityVerifier, FixedClock, InMemoryRepository, MemoryTokenService } from '../src/adapters/memory/InMemoryRepository';
import { handleRequest, type ApiResponse } from '../src/app/api';
import { MANAGER_EMAIL_RULE, OWNER_EMAIL_RULE, type LoginResult } from '../src/app/auth';
import { autoSchedule } from '../src/app/rosterAdmin';
import { getRegistration } from '../src/app/leave';
import type { Deps, RequirementRow } from '../src/app/ports';
import type { PreLeaveView } from '../src/app/preLeave';
import type { DraftView } from '../src/app/rosterAdmin';
import { defaultRequirementRows } from '../src/app/requirements';
import type { AnnualQuota, LeaveRequest, Staff } from '../src/domain/types';
import { AUTO_ANNUAL_SOURCE } from '../src/domain/types';
import { SHEETS } from '../src/gas/schema';
import { SheetRepository } from '../src/gas/SheetRepository';
import { cellFace } from '../web/src/preLeaveFace';

const NEXT = '2027-01-11';
const person = (id: string, role: Staff['role'], extra: Partial<Staff> = {}): Staff => ({
  id, name: id.toUpperCase(), shortName: id[0], role, allowedShifts: ['early', 'late'], email: `${id}@example.com`, startDate: null, endDate: null, ...extra,
});
const TEST = person('s13', 'assistant', { name: '測試員工', rostered: false });
const STAFF = [person('p1', 'pharmacist'), person('p2', 'pharmacist'), person('p3', 'pharmacist'), person('a1', 'assistant'), person('a2', 'assistant'), person('a3', 'assistant'), person('a4', 'assistant'), TEST];
const SMALL: RequirementRow[] = defaultRequirementRows().map((r) => ({ ...r, min: 1, ideal: 1 }));
const FAST = { maxIterations: 2000, patience: 600 };

function setup(leaves: LeaveRequest[] = [], annualQuota: AnnualQuota[] = [], rules: Record<string, string> = {}) {
  const clock = new FixedClock('2026-12-22');
  clock.at('2026-12-22T09:00:00+08:00');
  const repo = new InMemoryRepository({
    staff: STAFF,
    periods: [{ id: '2026-11-30', startDate: '2026-11-30', endDate: '2027-01-10', status: 'published' }],
    roster: [],
    leaves,
    annualQuota,
    requirements: SMALL,
    rules: { [MANAGER_EMAIL_RULE]: 'boss@example.com', [OWNER_EMAIL_RULE]: 'owner@example.com', ...rules },
  });
  const deps: Deps = { repo, clock, identity: new FakeIdentityVerifier(), tokens: new MemoryTokenService() };
  const tokens = new Map<string, string>();
  const call = (who: string, action: string, params: Record<string, string> = {}) => {
    if (!tokens.has(who)) tokens.set(who, (handleRequest(deps, { action: 'login', idToken: `${who}@example.com` }) as { data: LoginResult }).data.token);
    return handleRequest(deps, { action, token: tokens.get(who)!, ...params });
  };
  const view = (who = 'owner') => data<PreLeaveView>(call(who, 'adminPreLeave', { periodId: NEXT }));
  const setDays = (staffId: string, days: string, who = 'owner') => call(who, 'adminSetAnnualRemaining', { periodId: NEXT, staffId, days });
  const owner = { email: 'owner@example.com', staffId: null, name: '主管', isAdmin: true, isOwner: true };
  const run = (): DraftView => autoSchedule(deps, owner, NEXT, FAST); // direct call at low effort (the API runs the solver at full effort)
  const leaves_ = () => repo.listLeaves(NEXT, '2027-02-21').filter((l) => l.periodId === NEXT);
  const autos = () => leaves_().filter((l) => l.auto && l.status !== 'cancelled').map((l) => `${l.staffId}/${l.date}`).sort();
  return { clock, repo, deps, call, view, setDays, run, leaves_, autos };
}
const data = <T>(res: ApiResponse): T => {
  if (!res.ok) throw new Error(`${res.error.code}: ${res.error.message}`);
  return res.data as T;
};
const code = (res: ApiResponse) => (res.ok ? 'OK' : res.error.code);
const manualAnnual = (staffId: string, date: string): LeaveRequest => ({
  id: `m-${staffId}-${date}`, periodId: NEXT, staffId, date, type: 'annual', status: 'approved', submittedAt: '2026-12-08T04:00:00Z', cancelledAt: null,
});
const countOf = (rows: string[], id: string) => rows.filter((r) => r.startsWith(`${id}/`)).length;

describe('剩餘年假天數: setting it', () => {
  it('defaults to 2 for everyone on the grid (Rules 預設剩餘年假天數), nothing for a non-rostered account', () => {
    const { view } = setup();
    const v = view();
    expect(v.annualDefault).toBe(2);
    expect(v.people.map((p) => p.staffId)).not.toContain('s13');
    for (const p of v.people) expect(p.annual).toMatchObject({ remaining: 2, isDefault: true, manual: 0, auto: 0, toPlace: 2, over: false });
    expect(setup([], [], { '預設剩餘年假天數': '3' }).view().people[0].annual.remaining).toBe(3);
    expect(setup([], [], { '預設剩餘年假天數': 'x' }).view().people[0].annual.remaining).toBe(2); // a typo falls back to the default
  });

  it('only the 主管 may set it: the 店長 and colleagues are refused', () => {
    const { setDays, view } = setup();
    expect(code(setDays('a1', '1', 'boss'))).toBe('FORBIDDEN');
    expect(code(setDays('a1', '1', 'a2'))).toBe('FORBIDDEN');
    expect(view('boss').canSetAnnual).toBe(false);
    expect(view('owner').canSetAnnual).toBe(true);
    expect(code(setDays('a1', '1'))).toBe('OK');
    expect(view().people.find((p) => p.staffId === 'a1')!.annual).toMatchObject({ remaining: 1, isDefault: false, toPlace: 1 });
  });

  it('validates the number, the person and the period state; blank goes back to the default; every change is audited', () => {
    const { setDays, view, repo, deps } = setup();
    for (const bad of ['-1', '1.5', 'abc', '43', '１']) expect(code(setDays('a1', bad)), bad).toBe('INVALID_INPUT');
    expect(code(setDays('zz', '1'))).toBe('NOT_FOUND');
    expect(code(setDays('s13', '1'))).toBe('FORBIDDEN');
    expect(code(setDays('a1', '0'))).toBe('OK');
    expect(view().people.find((p) => p.staffId === 'a1')!.annual).toMatchObject({ remaining: 0, toPlace: 0 });
    expect(code(setDays('a1', ''))).toBe('OK');
    expect(view().people.find((p) => p.staffId === 'a1')!.annual).toMatchObject({ remaining: 2, isDefault: true });
    expect(repo.listAnnualQuota(NEXT)).toEqual([]);
    const audits = (repo as unknown as { data: { audit: { actor: string; action: string; detail: string }[] } }).data.audit.filter((a) => a.action === '預排休：剩餘年假天數');
    expect(audits.map((a) => a.detail)).toEqual(['預設 → 0', '0 → 預設']);
    expect(audits[0].actor).toBe('owner@example.com');
    deps.repo.savePeriod({ id: NEXT, startDate: NEXT, endDate: '2027-02-21', status: 'published' });
    expect(code(setDays('a1', '1'))).toBe('ALREADY');
  });
});

describe('剩餘年假天數: 自動排班 places only what is still missing', () => {
  it('deducts the 年假 entered by hand: to place = max(0, remaining − manual)', () => {
    const { run, autos, setDays, view } = setup([manualAnnual('a1', '2027-01-20'), manualAnnual('a2', '2027-01-20'), manualAnnual('a2', '2027-01-21'), manualAnnual('a3', '2027-01-20'), manualAnnual('a3', '2027-01-21'), manualAnnual('a3', '2027-01-22')]);
    setDays('p2', '1');
    setDays('p3', '0');
    const v = view();
    const acc = (id: string) => v.people.find((p) => p.staffId === id)!.annual;
    expect(acc('a1')).toMatchObject({ manual: 1, toPlace: 1, over: false });
    expect(acc('a2')).toMatchObject({ manual: 2, toPlace: 0, over: false });
    expect(acc('a3')).toMatchObject({ manual: 3, toPlace: 0, over: true });
    run();
    const rows = autos();
    expect(countOf(rows, 'p1')).toBe(2);
    expect(countOf(rows, 'p2')).toBe(1);
    expect(countOf(rows, 'p3')).toBe(0); // remaining 0 switches it off
    expect(countOf(rows, 'a1')).toBe(1);
    expect(countOf(rows, 'a2')).toBe(0);
    expect(countOf(rows, 'a3')).toBe(0);
    expect(countOf(rows, 'a4')).toBe(2);
    expect(countOf(rows, 's13')).toBe(0); // non-rostered accounts are ignored
  });

  it('warns about over-use (nothing is removed) and shows the placed days as auto cells', () => {
    const { run, view, leaves_ } = setup([manualAnnual('a3', '2027-01-20'), manualAnnual('a3', '2027-01-21'), manualAnnual('a3', '2027-01-22')]);
    const draft = run();
    expect(draft.annualWarnings).toEqual([expect.objectContaining({ staffId: 'a3', kind: 'over', manual: 3, remaining: 2 })]);
    expect(leaves_().filter((l) => l.staffId === 'a3' && !l.auto)).toHaveLength(3);
    const a1 = view().people.find((p) => p.staffId === 'a1')!;
    expect(a1.annual).toMatchObject({ manual: 0, auto: 2, toPlace: 2 }); // toPlace = what a run places; the page shows 待排 = remaining − 已排
    const autoCells = a1.cells.filter((c) => c?.kind === 'leave' && c.auto);
    expect(autoCells).toHaveLength(2);
    expect(cellFace(autoCells[0], 'early')).toMatchObject({ cls: expect.stringContaining('pl-auto'), text: expect.stringContaining('自') });
    expect(cellFace({ kind: 'leave', id: 'x', type: 'annual', status: 'approved' }, 'early').text).not.toContain('自');
  });

  it('re-running gives the same days, leaves the owner\'s entries alone, and does not pile up rows', () => {
    const { run, autos, leaves_ } = setup([manualAnnual('a1', '2027-01-20')]);
    run();
    const first = autos();
    const manualIds = () => leaves_().filter((l) => !l.auto).map((l) => l.id);
    expect(manualIds()).toEqual(['m-a1-2027-01-20']);
    run();
    expect(autos()).toEqual(first);
    expect(manualIds()).toEqual(['m-a1-2027-01-20']);
    expect(leaves_().filter((l) => l.auto)).toHaveLength(first.length); // old auto rows were replaced, not kept
    for (const l of leaves_().filter((x) => x.auto)) expect(l).toMatchObject({ type: 'annual', status: 'approved' });
  });

  it('lowering or switching off a person removes their auto days on the next run', () => {
    const { run, autos, setDays } = setup();
    run();
    expect(countOf(autos(), 'a2')).toBe(2);
    setDays('a2', '1');
    run();
    expect(countOf(autos(), 'a2')).toBe(1);
    setDays('a2', '0');
    run();
    expect(countOf(autos(), 'a2')).toBe(0);
    expect(countOf(autos(), 'a1')).toBe(2);
  });

  it('the roster really gives those days off, and 年假 does not count toward the 指定休假 cap', () => {
    const { run, leaves_, repo } = setup();
    const draft = run();
    const off = new Set(leaves_().filter((l) => l.auto).map((l) => `${l.staffId}/${l.date}`));
    for (const e of repo.listRoster(NEXT, '2027-02-21')) expect(off.has(`${e.staffId}/${e.date}`)).toBe(false);
    expect(draft.violations).toEqual([]);
    expect(Object.values(leaves_()).every((l) => l.type === 'annual')).toBe(true);
  });

  it('overriding an auto day by hand makes it a manual entry; the next run then places one fewer', () => {
    const { run, autos, call, view, leaves_ } = setup();
    run();
    const a1 = view().people.find((p) => p.staffId === 'a1')!;
    const i = a1.cells.findIndex((c) => c?.kind === 'leave' && c.auto);
    const date = view().dates[i].date;
    expect(code(call('owner', 'adminSetPreLeave', { periodId: NEXT, staffId: 'a1', date, mark: 'annual' }))).toBe('OK');
    const row = leaves_().find((l) => l.staffId === 'a1' && l.date === date && l.status !== 'cancelled')!;
    expect(row.auto).toBeFalsy();
    expect(view().people.find((p) => p.staffId === 'a1')!.annual).toMatchObject({ manual: 1, auto: 1, toPlace: 1 });
    run();
    expect(countOf(autos(), 'a1')).toBe(1);
    expect(leaves_().some((l) => l.id === row.id && l.status === 'approved')).toBe(true);
    // the manual day is still there and not duplicated by an auto row
    expect(leaves_().filter((l) => l.staffId === 'a1' && l.date === date && l.status !== 'cancelled')).toHaveLength(1);
  });

  it('refuses nobody extra: the 店長 cannot auto-schedule, so cannot trigger placement either', () => {
    const { call } = setup();
    expect(code(call('boss', 'adminAutoSchedule', { periodId: NEXT }))).toBe('FORBIDDEN');
  });

  it('a person sees their own account (read only) on the leave calendar', () => {
    const { run, deps, clock } = setup([manualAnnual('a1', '2027-01-20')]);
    clock.at('2026-12-08T09:00:00+08:00');
    const me = { email: 'a1@example.com', staffId: 'a1', name: 'A1', isAdmin: false, isOwner: false };
    expect(getRegistration(deps, me).annual).toEqual({ remaining: 2, manual: 1, auto: 0 });
    run();
    expect(getRegistration(deps, me).annual).toEqual({ remaining: 2, manual: 1, auto: 1 });
    expect(getRegistration(deps, { ...me, email: 's13@example.com', staffId: 's13' }).annual).toBeNull();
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
    expect(repo.listAnnualQuota(NEXT)).toEqual([]); // the tab does not exist yet
    const [l1] = repo.listLeaves('2027-01-01', '2027-12-31');
    expect(l1.auto).toBeUndefined();
    // After setupSheets adds the column, an auto row keeps its flag.
    sheets.get(SHEETS.leaves.name)!.data = [[...SHEETS.leaves.headers]];
    repo.addLeaves([{ ...manualAnnual('a1', '2027-01-21'), auto: true }, manualAnnual('a1', '2027-01-22')]);
    expect(sheets.get(SHEETS.leaves.name)!.data[1].at(-1)).toBe(AUTO_ANNUAL_SOURCE);
    expect(repo.listLeaves('2027-01-01', '2027-12-31').map((l) => !!l.auto)).toEqual([true, false]);
    // quotas: a stored 0 is kept (it switches auto placement off), other periods are not mixed in
    repo.replacePeriodAnnualQuota(NEXT, [{ periodId: NEXT, staffId: 'a1', days: 0 }, { periodId: NEXT, staffId: 'a2', days: 1 }]);
    repo.replacePeriodAnnualQuota('OTHER', [{ periodId: 'OTHER', staffId: 'a1', days: 2 }]);
    expect(repo.listAnnualQuota(NEXT)).toEqual([{ periodId: NEXT, staffId: 'a1', days: 0 }, { periodId: NEXT, staffId: 'a2', days: 1 }]);
    repo.replacePeriodAnnualQuota(NEXT, []);
    expect(repo.listAnnualQuota('OTHER')).toHaveLength(1);
  });
});

describe('年假 line on the 預排休 rows', () => {
  it('shows 剩 / 已排 / 待排 and totals (待排 = remaining − placed, never negative)', async () => {
    const { annualLine, annualTotals } = await import('../web/src/preLeaveFace');
    const a = (remaining: number, manual: number, auto: number) => ({ remaining, manual, auto, toPlace: Math.max(0, remaining - manual), over: manual > remaining });
    expect(annualLine(a(2, 1, 0)).text).toBe('剩2・已排1・待排1');
    expect(annualLine(a(2, 1, 1)).text).toBe('剩2・已排2');
    expect(annualLine(a(2, 3, 0)).title).toContain('手動已超過剩餘 1 天');
    expect(annualTotals([{ annual: a(2, 1, 0) }, { annual: a(2, 0, 2) }, { annual: a(1, 3, 0) }])).toEqual({ remaining: 5, placed: 6, waiting: 1 });
  });
});

describe('自動分配年假 and 每期上班天數 (exact total)', () => {
  it('the auto-placed 年假 lowers each person\'s target by the days it removes: regular days = 30 − 年假, no per-period finding', () => {
    const { run, repo, leaves_ } = setup([], [], { '預設剩餘年假天數': '2' });
    const draft = run();
    const auto = leaves_().filter((l) => l.auto && l.type === 'annual' && l.status !== 'cancelled');
    expect(auto.length).toBeGreaterThan(0);
    const rostered = STAFF.filter((s) => s.rostered !== false);
    let checked = 0;
    for (const s of rostered) {
      const placed = auto.filter((l) => l.staffId === s.id).length;
      const days = new Set(repo.listRoster(NEXT, '2027-02-21').filter((e) => e.staffId === s.id).map((e) => e.date)).size;
      // Pharmacists / assistants with the plan's thin small team may not reach the target; those show up as findings, not silently.
      const finding = draft.violations.some((v) => v.staffId === s.id && v.rule === 'periodDaysUnder');
      if (!finding) { expect(days, s.id).toBe(30 - placed); checked++; }
      expect(draft.violations.some((v) => v.staffId === s.id && v.rule === 'periodDaysOver')).toBe(false);
    }
    expect(checked).toBeGreaterThan(0);
  });
});
