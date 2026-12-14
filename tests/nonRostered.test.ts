import { describe, expect, it } from 'vitest';
import { FakeIdentityVerifier, FixedClock, InMemoryRepository, MemoryTokenService } from '../src/adapters/memory/InMemoryRepository';
import { MANAGER_EMAIL_RULE, OWNER_EMAIL_RULE, type Viewer } from '../src/app/auth';
import { getLeaveOverview, registerFor } from '../src/app/leaveAdmin';
import { getRegistration, registerLeave } from '../src/app/leave';
import { activeOvertime, signupOvertime } from '../src/app/overtime';
import type { Deps, RequirementRow } from '../src/app/ports';
import { getPreLeave, setPreLeave } from '../src/app/preLeave';
import { defaultRequirementRows } from '../src/app/requirements';
import { autoSchedule, buildSchedulerInput, editRoster, getDraft } from '../src/app/rosterAdmin';
import { getWeekRoster } from '../src/app/getWeekRoster';
import { getYearStats } from '../src/app/yearStats';
import type { LeaveRequest, OvertimeSignup, RosterEntry, SpecialDay, Staff } from '../src/domain/types';
import { isRostered } from '../src/domain/types';

// A test account shaped like the owner's s13: 藥師助理, 早晚, an email, no dates, 參與排班 = 否.
const NEXT = '2027-01-11';
const person = (id: string, role: Staff['role'], extra: Partial<Staff> = {}): Staff => ({
  id, name: id.toUpperCase(), shortName: id[0], role, allowedShifts: ['early', 'late'], email: `${id}@example.com`, startDate: null, endDate: null, ...extra,
});
const TEST = person('s13', 'assistant', { name: '測試員工', shortName: '測', rostered: false });
const STAFF = [person('p1', 'pharmacist'), person('p2', 'pharmacist'), person('a1', 'assistant'), person('a2', 'assistant'), person('a3', 'assistant'), TEST];
const SMALL: RequirementRow[] = defaultRequirementRows().map((r) => ({ ...r, min: 1, ideal: r.role === 'assistant' ? 2 : 1 }));
const FAST = { maxIterations: 2000, patience: 600 };
const OT: SpecialDay = { date: '2027-02-06', kind: 'overtime', note: '初一', overtimeQuota: 3 };

const manager: Viewer = { email: 'boss@example.com', staffId: null, name: '店長', isAdmin: true, isOwner: false };
const asStaff = (s: Staff): Viewer => ({ email: s.email, staffId: s.id, name: s.name, isAdmin: false, isOwner: false });

const leaveRow = (staffId: string, date: string): LeaveRequest => ({
  id: `${NEXT}-${staffId}-${date}`, periodId: NEXT, staffId, date, type: 'designated', status: 'approved', submittedAt: '2026-12-08T04:00:00Z', cancelledAt: null,
});
const shiftRow = (staffId: string, date: string, shift: 'early' | 'late'): RosterEntry => ({ periodId: NEXT, date, shift, staffId, source: 'manual', modifiedAt: '2026-12-14T10:00:00Z' });

function setup(at: string, extra: { staff?: Staff[]; roster?: RosterEntry[]; leaves?: LeaveRequest[]; overtime?: OvertimeSignup[]; rules?: Record<string, string> } = {}) {
  const clock = new FixedClock('2026-12-22');
  clock.at(at);
  const repo = new InMemoryRepository({
    staff: extra.staff ?? STAFF,
    periods: [{ id: '2026-11-30', startDate: '2026-11-30', endDate: '2027-01-10', status: 'published' }],
    roster: extra.roster ?? [],
    leaves: extra.leaves ?? [],
    overtime: extra.overtime ?? [],
    requirements: SMALL,
    specialDays: [OT],
    rules: { [MANAGER_EMAIL_RULE]: manager.email, [OWNER_EMAIL_RULE]: 'owner@example.com', ...extra.rules },
  });
  const deps: Deps = { repo, clock, identity: new FakeIdentityVerifier(), tokens: new MemoryTokenService() };
  return { deps, repo };
}

const CLOSED_AT = '2026-12-22T09:00:00+08:00'; // registration closed, manager scheduling
const OPEN_AT = '2026-12-08T09:00:00+08:00'; // registration open

describe('參與排班 = 否 account (s13-shaped row next to normal staff)', () => {
  it('defaults to rostered when the Staff column is blank or missing', () => {
    expect(isRostered(person('x', 'assistant'))).toBe(true);
    expect(isRostered({ rostered: true })).toBe(true);
    expect(isRostered(TEST)).toBe(false);
  });

  it('is left out of the scheduler input, its leave, history and overtime included', () => {
    const { deps } = setup(CLOSED_AT, {
      leaves: [leaveRow('s13', '2027-01-12'), leaveRow('a1', '2027-01-12')],
      roster: [shiftRow('s13', '2027-01-04', 'early')],
      overtime: [{ id: 'o1', periodId: NEXT, staffId: 's13', date: OT.date, shift: 'early', status: 'active', submittedAt: '2026-12-08T04:00:00Z', cancelledAt: null }],
    });
    const input = buildSchedulerInput(deps, { id: NEXT, startDate: NEXT, endDate: '2027-02-21', status: 'scheduling' });
    expect(input.staff.map((s) => s.id)).not.toContain('s13');
    expect(input.leaves.map((l) => l.staffId)).toEqual(['a1']);
    expect(input.history).toEqual([]);
    expect(input.overtime).toEqual([]);
  });

  it('is never auto-scheduled, never on the grid, and its old rows stay in the Sheet', () => {
    const stale = [shiftRow('s13', '2027-01-12', 'early'), shiftRow('s13', '2027-01-13', 'late')];
    const { deps, repo } = setup(CLOSED_AT, { roster: stale });
    expect(getDraft(deps, manager).grid.shifts.every((s) => s.rows.every((r) => r.staffId !== 's13'))).toBe(true);

    const d = autoSchedule(deps, manager, undefined, FAST);
    const rows = repo.listRoster(NEXT, '2027-02-21');
    expect(rows.filter((e) => e.staffId !== 's13').length).toBeGreaterThan(100);
    expect(rows.filter((e) => e.staffId === 's13')).toHaveLength(2); // kept, not deleted
    for (const s of d.grid.shifts) {
      expect(s.rows.map((r) => r.staffId)).not.toContain('s13');
      // counts only cover the rostered: p1+p2 can never exceed 2, and the stale 1/12 early row adds nothing
      expect(s.counts.every((c) => c.pharmacist + c.assistant <= 5)).toBe(true);
    }
    expect(d.staff.map((s) => s.id)).not.toContain('s13');
    // Two pharmacists cannot fill every pharmacist shift, so the per-period / per-week count findings are expected here.
    expect(d.violations.filter((v) => !/^(periodDays|weekDays)/.test(v.rule))).toEqual([]);
  });

  it('refuses a manual placement on the server, and a rewrite keeps hidden rows', () => {
    const { deps, repo } = setup(CLOSED_AT, { roster: [shiftRow('s13', '2027-01-13', 'late')] });
    autoSchedule(deps, manager, undefined, FAST);
    expect(() => editRoster(deps, manager, { date: '2027-01-12', shift: 'early', to: 's13' })).toThrow(/不參與排班/);
    expect(repo.listRoster('2027-01-12', '2027-01-12').some((e) => e.staffId === 's13')).toBe(false);

    const slot = repo.listRoster(NEXT, '2027-02-21').find((e) => e.staffId === 'a1')!;
    editRoster(deps, manager, { date: slot.date, shift: slot.shift, from: 'a1' });
    expect(repo.listRoster('2027-01-13', '2027-01-13').filter((e) => e.staffId === 's13')).toHaveLength(1);
  });

  it('is not in the 預排休 grid and cannot be marked there', () => {
    const { deps } = setup(OPEN_AT, { leaves: [leaveRow('s13', '2027-01-12')] });
    expect(getPreLeave(deps).people.map((p) => p.staffId)).not.toContain('s13');
    expect(() => setPreLeave(deps, manager, { staffId: 's13', date: '2027-01-14', mark: 'designated' })).toThrow(/不參與排班/);
  });

  it('is not on the published week roster', () => {
    const { deps } = setup(CLOSED_AT, { roster: [{ ...shiftRow('s13', '2026-12-22', 'early'), periodId: '2026-11-30' }, { ...shiftRow('a1', '2026-12-22', 'early'), periodId: '2026-11-30' }] });
    const week = getWeekRoster(deps, { week: '2026-12-22' });
    const tue = week.days.find((d) => d.date === '2026-12-22')!;
    expect(tue.early.map((p) => p.id)).toEqual(['a1']);
  });

  it('still submits leave, but never uses up or is stopped by the daily 助理 cap', () => {
    const { deps } = setup(OPEN_AT, { rules: { '每日休假上限：助理平日': '1' } });
    // The test account takes the only place; a rostered assistant can still take it.
    expect(registerLeave(deps, asStaff(TEST), '2027-01-12').staffId).toBe('s13');
    expect(registerLeave(deps, asStaff(STAFF[2]), '2027-01-12').staffId).toBe('a1');
    const day = getRegistration(deps, asStaff(STAFF[3])).days.find((d) => d.date === '2027-01-12')!;
    expect(day.taken).toBe(1); // a1 only
    // ... and once the rostered ones fill the cap, the test account is not refused.
    expect(registerLeave(deps, asStaff(TEST), '2027-01-13').staffId).toBe('s13');
    expect(registerLeave(deps, asStaff(STAFF[2]), '2027-01-13').staffId).toBe('a1');
    expect(registerLeave(deps, asStaff(TEST), '2027-01-14').staffId).toBe('s13');
    expect(registerLeave(deps, asStaff(STAFF[2]), '2027-01-14').staffId).toBe('a1');
  });

  it('keeps its leave visible to the manager, off the cap counts and the not-registered nag', () => {
    const { deps } = setup(OPEN_AT, { leaves: [leaveRow('s13', '2027-01-12')] });
    registerFor(deps, manager, 's13', ['2027-01-15'], 'designated');
    const o = getLeaveOverview(deps);
    const d = o.days.find((x) => x.date === '2027-01-12')!;
    expect(d.entries.map((e) => e.staffId)).toEqual(['s13']);
    expect(d.assistant.taken).toBe(0);
    expect(o.people.map((p) => p.staffId)).toContain('s13');
    expect(o.notRegistered.map((p) => p.staffId)).not.toContain('s13');
  });

  it('cannot sign up for overtime, and old sign-ups are ignored', () => {
    const old: OvertimeSignup = { id: 'o1', periodId: NEXT, staffId: 's13', date: OT.date, shift: 'early', status: 'active', submittedAt: '2026-12-08T04:00:00Z', cancelledAt: null };
    const { deps } = setup(OPEN_AT, { overtime: [old] });
    expect(() => signupOvertime(deps, asStaff(TEST), OT.date, 'early')).toThrow(/不參與排班/);
    expect(activeOvertime(deps, { periodId: NEXT, startDate: NEXT, endDate: '2027-02-21' })).toEqual([]);
    expect(getPreLeave(deps).people.every((p) => p.overtime.every((c) => c === null))).toBe(true);
    expect(signupOvertime(deps, asStaff(STAFF[2]), OT.date, 'early').staffId).toBe('a1');
  });

  it('is not in the admin year statistics', () => {
    const { deps } = setup(CLOSED_AT);
    const stats = getYearStats(deps, manager);
    expect(stats.rows.map((r) => r.staffId)).toContain('a1');
    expect(stats.rows.map((r) => r.staffId)).not.toContain('s13');
  });
});
