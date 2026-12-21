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
import {
  applyRosterChanges,
  autoSchedule,
  editRosterLite,
  getDraft,
  publishRoster,
  restoreRosterSnapshot,
  type DraftView,
} from '../src/app/rosterAdmin';
import { SNAPSHOT_KEEP, SNAPSHOT_MAX_CHARS, decodeSnapshot, encodeSnapshot } from '../src/app/rosterSnapshot';
import { addDays } from '../src/domain/dates';
import type { LeaveRequest, RosterEntry, Staff } from '../src/domain/types';
import { collapseHeaderTools } from '../web/src/toolsMenu';
import { rosterToolsHtml, scheduleActionsHtml, scheduleConfirmNote, undoPointText, type ScheduleActions } from '../web/src/rosterTools';

// 「退回上一個版本」 (owner 2026-12-21): a snapshot of the draft before every 自動排班 / 重新自動排班 / 手動調整 /
// 拖曳後儲存; 退回 goes back one step at a time, RosterNotes included; drafts only; 主管 only.

const NEXT = '2027-01-11';
const END = '2027-02-21';
const FAST = { maxIterations: 2000, patience: 600 };

const person = (id: string, role: Staff['role']): Staff => ({
  id, name: id.toUpperCase(), shortName: id[0], role, allowedShifts: ['early', 'late'], email: `${id}@example.com`, startDate: null, endDate: null,
});
const STAFF = ['p1', 'p2', 'p3'].map((id) => person(id, 'pharmacist')).concat(['a1', 'a2', 'a3', 'a4'].map((id) => person(id, 'assistant')));
const manager: Viewer = { email: 'boss@example.com', staffId: null, name: '店長', isAdmin: true, isOwner: false };
const owner: Viewer = { email: 'owner@example.com', staffId: null, name: '主管', isAdmin: true, isOwner: true };
const leave = (staffId: string, date: string): LeaveRequest => ({
  id: `${staffId}-${date}`, periodId: NEXT, staffId, date, type: 'designated', status: 'approved', submittedAt: '2026-12-08T04:00:00Z', cancelledAt: null,
});

function setup(rules: Record<string, string> = {}) {
  const clock = new FixedClock('2026-12-22');
  const repo = new InMemoryRepository({
    staff: [...STAFF, { ...person('boss', 'assistant'), name: '王店長', email: manager.email, rostered: false } as Staff],
    periods: [{ id: '2026-11-30', startDate: '2026-11-30', endDate: '2027-01-10', status: 'published' }],
    roster: [],
    leaves: [leave('a1', '2027-01-12'), leave('a1', '2027-01-13'), leave('a1', '2027-01-14')],
    requirements: defaultRequirementRows().map((r) => ({ ...r, min: 1, ideal: r.role === 'assistant' ? 2 : 1 })),
    rules: { [MANAGER_EMAIL_RULE]: manager.email, [OWNER_EMAIL_RULE]: owner.email, ...rules },
  });
  const deps: Deps = { repo, clock, identity: new FakeIdentityVerifier(), tokens: new MemoryTokenService(), mailer: new RecordingMailer(), appUrl: 'https://x/' };
  const tokenOf = (email: string) => (handleRequest(deps, { action: 'login', idToken: email }) as { data: LoginResult }).data.token;
  const call = <T>(email: string, action: string, params: Record<string, string> = {}) =>
    handleRequest(deps, { action, token: tokenOf(email), ...params }) as ApiResponse<T>;
  return { deps, repo, clock, call };
}

const rows = (repo: InMemoryRepository) =>
  repo.listRoster(NEXT, END).map((e) => `${e.date}|${e.shift}|${e.staffId}|${e.source}|${e.modifiedAt ?? ''}|${e.originalStaffId ?? ''}`).sort();
const notes = (repo: InMemoryRepository) => JSON.stringify(repo.listRosterNotes(NEXT));

/** A remove + add that moves p1 from a worked slot to a day p1 is off. */
function moveOfP1(repo: InMemoryRepository) {
  const mine = repo.listRoster(NEXT, END).filter((e) => e.staffId === 'p1');
  const from = mine[0];
  const free = Array.from({ length: 42 }, (_, i) => addDays(NEXT, i)).find((d) => !mine.some((e) => e.date === d))!;
  return [
    { date: from.date, shift: from.shift, from: 'p1' },
    { date: free, shift: from.shift, to: 'p1' },
  ];
}

describe('snapshots before each change of a draft', () => {
  it('names the action, the person and the time; the draft and lite results carry what 退回 would do', () => {
    const { deps, repo } = setup();
    const first = autoSchedule(deps, owner, undefined, FAST);
    expect(first.undo).toMatchObject({ action: '自動排班', count: 1 });
    expect(first.undo!.by).toBe('主管'); // the 主管 account (Rules 主管 email); Rules 主管姓名 when filled
    expect(repo.listRosterSnapshots(NEXT)[0].roster).toEqual([]); // before the first run: empty

    const again = autoSchedule(deps, owner, undefined, FAST);
    expect(again.undo).toMatchObject({ action: '重新自動排班', count: 2 });

    const [op] = moveOfP1(repo);
    const lite = editRosterLite(deps, manager, op);
    expect(lite.undo).toMatchObject({ action: '手動調整', by: '店長', count: 3 });
    repo.setRule('店長姓名', '王店長');
    repo.setRule('主管姓名', '秉中');
    expect(getDraft(deps, owner).undo).toMatchObject({ by: '王店長' });

    const batch = applyRosterChanges(deps, manager, { ops: moveOfP1(repo) });
    expect(batch.undo).toMatchObject({ action: '拖曳後儲存', count: 4 });
    expect(getDraft(deps, owner).undo).toEqual(batch.undo);
    // same fixed clock: every snapshot still has its own, increasing time
    const ats = repo.listRosterSnapshots(NEXT).map((x) => x.at);
    expect([...ats].sort()).toEqual(ats);
    expect(new Set(ats).size).toBe(4);
  });

  it(`keeps the newest ${SNAPSHOT_KEEP} per period`, () => {
    const { deps, repo } = setup();
    autoSchedule(deps, owner, undefined, FAST);
    for (let i = 0; i < SNAPSHOT_KEEP + 2; i++) editRosterLite(deps, owner, moveOfP1(repo)[0]);
    const list = repo.listRosterSnapshots(NEXT);
    expect(list).toHaveLength(SNAPSHOT_KEEP);
    expect(list.every((x) => x.action === '手動調整')).toBe(true); // the 自動排班 one was the oldest: dropped
  });

  it('takes none on a published period, and publishing drops the draft\'s snapshots', () => {
    const { deps, repo } = setup();
    autoSchedule(deps, owner, undefined, FAST);
    expect(repo.listRosterSnapshots(NEXT)).toHaveLength(1);
    publishRoster(deps, owner);
    expect(repo.listRosterSnapshots(NEXT)).toHaveLength(0);
    editRosterLite(deps, owner, moveOfP1(repo)[0]);
    expect(repo.listRosterSnapshots(NEXT)).toHaveLength(0);
    expect(getDraft(deps, owner).undo).toBeNull();
    expect(() => restoreRosterSnapshot(deps, owner, {})).toThrow(/已發佈/);
  });
});

describe('退回上一個版本', () => {
  it('goes back one step at a time, roster (marks included) and RosterNotes together, and logs each step', () => {
    const { deps, repo } = setup();
    autoSchedule(deps, owner, undefined, FAST);
    const afterFirst = { rows: rows(repo), notes: notes(repo) };
    autoSchedule(deps, owner, undefined, FAST);
    const afterSecond = { rows: rows(repo), notes: notes(repo) };
    editRosterLite(deps, owner, moveOfP1(repo)[1]);
    expect(rows(repo)).not.toEqual(afterSecond.rows);

    let d = restoreRosterSnapshot(deps, owner, {});
    expect(rows(repo)).toEqual(afterSecond.rows);
    expect(notes(repo)).toBe(afterSecond.notes);
    expect(d.undo).toMatchObject({ action: '重新自動排班', count: 2 });
    expect(repo.listAudit().at(-1)).toMatchObject({ actor: owner.email, action: '退回上一個版本', target: NEXT });
    expect(repo.listAudit().at(-1)!.detail).toContain('「手動調整」之前');

    d = restoreRosterSnapshot(deps, owner, { at: d.undo!.at });
    expect(rows(repo)).toEqual(afterFirst.rows);
    expect(notes(repo)).toBe(afterFirst.notes);
    expect(d.undo).toMatchObject({ action: '自動排班', count: 1 });

    d = restoreRosterSnapshot(deps, owner, {});
    expect(rows(repo)).toEqual([]);
    expect(notes(repo)).toBe('[]');
    expect(d.undo).toBeNull();
    expect(() => restoreRosterSnapshot(deps, owner, {})).toThrow(/沒有可以退回的版本/);
  });

  it('退回 undoes one 藥師排班 / 助理排班 at a time (the other role was never touched)', () => {
    const { deps, repo, clock } = setup();
    autoSchedule(deps, owner, undefined, FAST);
    const whole = rows(repo);
    clock.advanceDays(0.01);
    autoSchedule(deps, owner, undefined, FAST, 'pharmacist');
    const afterPharmacists = rows(repo);
    clock.advanceDays(0.01);
    let d = autoSchedule(deps, owner, undefined, FAST, 'assistant');
    expect(d.undo).toMatchObject({ action: '助理排班', count: 3 });

    d = restoreRosterSnapshot(deps, owner, { at: d.undo!.at });
    expect(rows(repo)).toEqual(afterPharmacists);
    expect(d.undo).toMatchObject({ action: '藥師排班', count: 2 });
    d = restoreRosterSnapshot(deps, owner, { at: d.undo!.at });
    expect(rows(repo)).toEqual(whole);
  });

  it('refuses when a newer change came in after the page offered its snapshot (nothing written)', () => {
    const { deps, repo } = setup();
    const d = autoSchedule(deps, owner, undefined, FAST);
    editRosterLite(deps, manager, moveOfP1(repo)[0]);
    const before = rows(repo);
    expect(() => restoreRosterSnapshot(deps, owner, { at: d.undo!.at })).toThrow(/剛剛又有變更/);
    expect(rows(repo)).toEqual(before);
  });

  it('keeps the rows of 參與排班 = 否 accounts as they are now', () => {
    const { deps, repo } = setup();
    autoSchedule(deps, owner, undefined, FAST);
    const hidden: RosterEntry = { periodId: NEXT, date: NEXT, shift: 'early', staffId: 'boss', source: 'manual' };
    repo.replacePeriodRoster(NEXT, [...repo.listRoster(NEXT, END), hidden]);
    restoreRosterSnapshot(deps, owner, {});
    expect(repo.listRoster(NEXT, END)).toEqual([hidden]);
  });

  it('through the API: the 主管 only (店長, colleagues and 模擬 refused)', () => {
    const { deps, repo, call } = setup();
    autoSchedule(deps, owner, undefined, FAST);
    const before = rows(repo);
    expect(call(manager.email, 'adminRestoreRoster')).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(call('p1@example.com', 'adminRestoreRoster')).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(call(owner.email, 'adminRestoreRoster', { actAs: 'p2' })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(rows(repo)).toEqual(before);
    const res = call<DraftView>(owner.email, 'adminRestoreRoster', { periodId: NEXT });
    expect(res.ok).toBe(true);
    expect(rows(repo)).toEqual([]);
  });
});

describe('Rules 顯示偏離說明', () => {
  it('defaults to hidden; 是 shows it. RosterNotes are written either way', () => {
    const a = setup();
    const d = autoSchedule(a.deps, owner, undefined, FAST);
    expect(d.showWeekNotes).toBe(false);
    expect(a.repo.listRosterNotes(NEXT).length).toBeGreaterThan(0);
    expect(d.weekNotes.length).toBeGreaterThan(0);
    expect(getDraft(setup({ 顯示偏離說明: '是' }).deps, owner).showWeekNotes).toBe(true);
    expect(getDraft(setup({ 顯示偏離說明: 'yes' }).deps, owner).showWeekNotes).toBe(false);
  });
});

describe('snapshot content cell', () => {
  it('round-trips the draft and stays well under a Sheet cell for 13 people × 42 days × 2 shifts', () => {
    const roster: RosterEntry[] = [];
    for (let i = 0; i < 42; i++) {
      for (const shift of ['early', 'late'] as const) {
        for (let k = 0; k < 13; k++) {
          roster.push({ periodId: NEXT, date: addDays(NEXT, i), shift, staffId: `s${String(k).padStart(2, '0')}`, source: k % 5 ? 'auto' : 'manual', ...(k % 5 ? {} : { modifiedAt: '2026-12-21T02:03:04Z', originalStaffId: 's01' }) });
        }
      }
    }
    const weekNotes = [{ periodId: NEXT, staffId: 's01', weekStart: NEXT, days: 4, target: 5, reason: '週一休假、人數已滿' }];
    const text = encodeSnapshot(roster, weekNotes);
    expect(text.length).toBeLessThan(SNAPSHOT_MAX_CHARS);
    const back = decodeSnapshot(NEXT, text)!;
    expect(back.notes).toEqual(weekNotes);
    expect(back.roster).toEqual(roster.map((e) => ({ ...e, modifiedAt: e.modifiedAt ?? null, originalStaffId: e.originalStaffId ?? null })));
    expect(decodeSnapshot(NEXT, 'not json')).toBeNull();
    expect(decodeSnapshot(NEXT, '{"v":2,"r":[],"n":[]}')).toBeNull();
  });
});

describe('the 退回上一個版本 button', () => {
  const undo = { at: '2026-12-21T02:05:00.000Z', action: '重新自動排班', by: '秉中', count: 3 };
  const base: ScheduleActions = { canSchedule: true, published: false, hasRoster: true, busy: false, confirming: null, gaps: 0, violations: 0, undo };
  const btn = (a: Partial<ScheduleActions> = {}) => /<button[^>]*data-restore[\s\S]*?<\/button>/.exec(scheduleActionsHtml({ ...base, ...a }))?.[0] ?? '';

  it('sits right after 藥師排班 · 助理排班 and tells where it goes back to', () => {
    const html = scheduleActionsHtml(base);
    expect(html.indexOf('data-restore')).toBeGreaterThan(html.indexOf('data-auto="assistant"'));
    expect(html.indexOf('data-restore')).toBeLessThan(html.indexOf('data-fill-annual'));
    expect(undoPointText(undo)).toBe('12/21（一）10:05「重新自動排班」（秉中）之前');
    expect(btn()).toContain('退回上一個版本：回到 12/21（一）10:05「重新自動排班」（秉中）之前的版本');
    expect(btn()).toContain('>↶</span>');
    expect(btn()).not.toMatch(/disabled/);
  });

  it('is disabled with nothing to go back to, while busy or with unsaved staged changes; absent when published, for the 店長, or before any roster', () => {
    expect(btn({ undo: null })).toMatch(/disabled/);
    expect(btn({ undo: null })).toContain('沒有可以退回的版本');
    expect(btn({ busy: true })).toMatch(/disabled/);
    expect(btn({ pending: 2 })).toMatch(/disabled/);
    expect(btn({ pending: 2 })).toContain('請先儲存或放棄');
    expect(btn({ published: true })).toBe('');
    expect(btn({ canSchedule: false })).toBe('');
    expect(btn({ hasRoster: false, undo: null })).toBe('');
  });

  it('second tap: red 確定退回？ and a note naming the time, the action and how many steps are left', () => {
    expect(btn({ confirming: 'restore' })).toMatch(/class="tool tool-act danger"[\s\S]*確定退回？/);
    const note = scheduleConfirmNote({ ...base, confirming: 'restore' });
    expect(note).toContain('12/21（一）10:05「重新自動排班」（秉中）之前的版本');
    expect(note).toContain('偏離說明一起退回');
    expect(note).toContain('再退 2 次');
    expect(scheduleConfirmNote({ ...base, confirming: 'restore', undo: { ...undo, count: 1 } })).toContain('最後一個');
  });

  it('stays in the title bar beside the main action, not in the ☰ menu', () => {
    const out = collapseHeaderTools(`<header><div class="title"><h1>T</h1></div>${rosterToolsHtml(true, scheduleActionsHtml(base))}<span class="who">秉中</span></header>`);
    const bar = out.replace(/<div class="tools-menu[\s\S]*?<\/div><\/div>/, '');
    expect(bar).toMatch(/data-auto="assistant" data-primary-pair[^>]*>助理<span class="pri-suffix">排班<\/span><\/button><button type="button" class="head-side tool tool-act" data-restore data-primary-side[\s\S]*?<\/button><span class="who">秉中/);
    expect(out.match(/data-restore/g)).toHaveLength(1);
  });
});
