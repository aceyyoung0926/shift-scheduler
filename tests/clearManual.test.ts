import { describe, expect, it } from 'vitest';
import {
  FakeIdentityVerifier,
  FixedClock,
  InMemoryRepository,
  MemoryTokenService,
  RecordingMailer,
} from '../src/adapters/memory/InMemoryRepository';
import { handleRequest, type ApiResponse } from '../src/app/api';
import { MANAGER_EMAIL_RULE, OWNER_EMAIL_RULE, type LoginResult, type Viewer } from '../src/app/auth';
import type { Deps } from '../src/app/ports';
import { defaultRequirementRows } from '../src/app/requirements';
import { autoSchedule, clearManualMarks, editRosterLite, publishRoster, restoreRosterSnapshot, type DraftView } from '../src/app/rosterAdmin';
import { addDays } from '../src/domain/dates';
import type { Staff } from '../src/domain/types';
import { clearManualButtonHtml, scheduleActionsHtml, scheduleConfirmNote, type ScheduleActions } from '../web/src/rosterTools';

// 移除手排 / 取消手排 (owner 2026-12-21): the 手動 mark only; shift and person stay, 來源 back to 自動.

const NEXT = '2027-01-11';
const END = '2027-02-21';
const FAST = { maxIterations: 2000, patience: 600 };

const person = (id: string, role: Staff['role']): Staff => ({
  id, name: id.toUpperCase(), shortName: id[0], role, allowedShifts: ['early', 'late'], email: `${id}@example.com`, startDate: null, endDate: null,
});
const STAFF = ['p1', 'p2', 'p3'].map((id) => person(id, 'pharmacist')).concat(['a1', 'a2', 'a3', 'a4'].map((id) => person(id, 'assistant')));
const manager: Viewer = { email: 'boss@example.com', staffId: null, name: '店長', isAdmin: true, isOwner: false };
const owner: Viewer = { email: 'owner@example.com', staffId: null, name: '主管', isAdmin: true, isOwner: true };

function setup() {
  const repo = new InMemoryRepository({
    staff: STAFF,
    periods: [{ id: '2026-11-30', startDate: '2026-11-30', endDate: '2027-01-10', status: 'published' }],
    roster: [],
    leaves: [],
    requirements: defaultRequirementRows().map((r) => ({ ...r, min: 1, ideal: r.role === 'assistant' ? 2 : 1 })),
    rules: { [MANAGER_EMAIL_RULE]: manager.email, [OWNER_EMAIL_RULE]: owner.email },
  });
  const deps: Deps = { repo, clock: new FixedClock('2026-12-22'), identity: new FakeIdentityVerifier(), tokens: new MemoryTokenService(), mailer: new RecordingMailer(), appUrl: 'https://x/' };
  const tokenOf = (email: string) => (handleRequest(deps, { action: 'login', idToken: email }) as { data: LoginResult }).data.token;
  const call = <T>(email: string, action: string, params: Record<string, string> = {}) =>
    handleRequest(deps, { action, token: tokenOf(email), ...params }) as ApiResponse<T>;
  return { deps, repo, call };
}

const all = (repo: InMemoryRepository) => repo.listRoster(NEXT, END);
const people = (repo: InMemoryRepository) => all(repo).map((e) => `${e.date}|${e.shift}|${e.staffId}`).sort();
const manualRows = (repo: InMemoryRepository) => all(repo).filter((e) => e.source === 'manual');

/** Moves p1 off two worked slots onto free days: four hand-set changes, two cells end up 手動. */
function twoManual(deps: Deps, repo: InMemoryRepository) {
  for (let k = 0; k < 2; k++) {
    const mine = all(repo).filter((e) => e.staffId === 'p1');
    const from = mine.find((e) => e.source === 'auto')!;
    const free = Array.from({ length: 42 }, (_, i) => addDays(NEXT, i)).find((d) => !mine.some((e) => e.date === d))!;
    editRosterLite(deps, owner, { date: from.date, shift: from.shift, from: 'p1' });
    editRosterLite(deps, owner, { date: free, shift: from.shift, to: 'p1' });
  }
  expect(manualRows(repo)).toHaveLength(2);
}

describe('移除手排 (every hand-set cell)', () => {
  it('turns 手動 into 自動, keeps every shift and person, and shows no red frame afterwards', () => {
    const { deps, repo } = setup();
    autoSchedule(deps, owner, undefined, FAST);
    twoManual(deps, repo);
    const before = people(repo);
    const d = clearManualMarks(deps, owner, {});
    expect(people(repo)).toEqual(before);
    expect(manualRows(repo)).toEqual([]);
    expect(all(repo).filter((e) => e.staffId === 'p1').every((e) => e.modifiedAt == null && e.originalStaffId == null)).toBe(true);
    expect(d.grid.shifts.flatMap((s) => s.rows.flatMap((r) => r.cells)).some((c) => c.kind === 'on' && c.manual)).toBe(false);
    expect(d.undo).toMatchObject({ action: '移除手排' });
    const audit = repo.listAudit().at(-1)!;
    expect(audit).toMatchObject({ action: '移除手排', actor: owner.email, target: NEXT });
    expect(audit.detail).toMatch(/^2 格：手動 → 自動/);
  });

  it('退回上一個版本 puts the marks back', () => {
    const { deps, repo } = setup();
    autoSchedule(deps, owner, undefined, FAST);
    twoManual(deps, repo);
    const marked = JSON.stringify(manualRows(repo));
    clearManualMarks(deps, owner, {});
    restoreRosterSnapshot(deps, owner, {});
    expect(JSON.stringify(manualRows(repo))).toBe(marked);
  });

  it('the next 藥師排班 may move the unmarked cells (they are no longer fixed)', () => {
    const { deps, repo } = setup();
    autoSchedule(deps, owner, undefined, FAST);
    twoManual(deps, repo);
    clearManualMarks(deps, owner, {});
    autoSchedule(deps, owner, undefined, FAST, 'pharmacist');
    expect(repo.listAudit().at(-1)!.detail).toMatch(/保留手動 0 格/);
  });

  it('refuses with nothing to unmark, on a published period, and leaves 補班 alone', () => {
    const { deps, repo } = setup();
    autoSchedule(deps, owner, undefined, FAST);
    expect(() => clearManualMarks(deps, owner, {})).toThrow(/沒有手排/);
    twoManual(deps, repo);
    publishRoster(deps, owner);
    expect(() => clearManualMarks(deps, owner, {})).toThrow(/已發佈/);
    expect(manualRows(repo)).toHaveLength(2);
  });
});

describe('取消手排 (one cell)', () => {
  it('unmarks only that cell, logs it, and can be undone', () => {
    const { deps, repo } = setup();
    autoSchedule(deps, owner, undefined, FAST);
    twoManual(deps, repo);
    const [one, other] = manualRows(repo);
    const before = people(repo);
    const d = clearManualMarks(deps, owner, { date: one.date, shift: one.shift, staffId: one.staffId });
    expect(people(repo)).toEqual(before);
    expect(manualRows(repo).map((e) => e.date)).toEqual([other.date]);
    expect(d.undo).toMatchObject({ action: '取消手排' });
    expect(repo.listAudit().at(-1)).toMatchObject({ action: '取消手排', detail: 'P1：手動 → 自動（班和人不變）' });
    restoreRosterSnapshot(deps, owner, {});
    expect(manualRows(repo)).toHaveLength(2);
  });

  it('refuses a cell that is not hand-set', () => {
    const { deps, repo } = setup();
    autoSchedule(deps, owner, undefined, FAST);
    const auto = all(repo)[0];
    expect(() => clearManualMarks(deps, owner, { date: auto.date, shift: auto.shift, staffId: auto.staffId })).toThrow(/不是手排/);
    expect(() => clearManualMarks(deps, owner, { date: auto.date, shift: auto.shift })).toThrow(/指定/);
  });
});

describe('adminClearManual through the API', () => {
  it('the 主管 only (店長, colleagues and 模擬 refused)', () => {
    const { deps, repo, call } = setup();
    autoSchedule(deps, owner, undefined, FAST);
    twoManual(deps, repo);
    expect(call(manager.email, 'adminClearManual')).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(call('p1@example.com', 'adminClearManual')).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(call(owner.email, 'adminClearManual', { actAs: 'p2' })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(manualRows(repo)).toHaveLength(2);
    const [one] = manualRows(repo);
    expect(call<DraftView>(owner.email, 'adminClearManual', { periodId: NEXT, date: one.date, shift: one.shift, staffId: 'p1' }).ok).toBe(true);
    expect(manualRows(repo)).toHaveLength(1);
    expect(call<DraftView>(owner.email, 'adminClearManual', { periodId: NEXT }).ok).toBe(true);
    expect(manualRows(repo)).toHaveLength(0);
  });
});

describe('移除手排 button', () => {
  const base: ScheduleActions = { canSchedule: true, published: false, hasRoster: true, busy: false, confirming: null, gaps: 0, violations: 0, manualCells: 3 };
  it('sits in the 主管 toolbar of a draft, two taps naming the count', () => {
    expect(scheduleActionsHtml(base)).toContain('data-clear-manual');
    expect(scheduleActionsHtml({ ...base, published: true })).not.toContain('data-clear-manual');
    expect(scheduleActionsHtml({ ...base, canSchedule: false })).not.toContain('data-clear-manual');
    expect(clearManualButtonHtml({ ...base, confirming: 'clearManual' })).toContain('確定移除 3 格？');
    expect(scheduleConfirmNote({ ...base, confirming: 'clearManual' })).toMatch(/取消 3 格的手排標記.*班和人都留著.*退回上一個版本/);
  });
  it('is disabled with nothing to unmark or with unsaved drags', () => {
    expect(clearManualButtonHtml({ ...base, manualCells: 0 })).toContain(' disabled');
    expect(clearManualButtonHtml({ ...base, pending: 1 })).toContain(' disabled');
    expect(clearManualButtonHtml(base)).not.toContain(' disabled');
  });
});
