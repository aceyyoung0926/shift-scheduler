import { describe, expect, it, vi } from 'vitest';
import {
  FakeIdentityVerifier,
  FixedClock,
  InMemoryRepository,
  MemoryTokenService,
  RecordingMailer,
} from '../src/adapters/memory/InMemoryRepository';
import { handleRequest, type ApiResponse } from '../src/app/api';
import { MANAGER_EMAIL_RULE, OWNER_EMAIL_RULE, type LoginResult, type Viewer } from '../src/app/auth';
import type { PeriodGrid } from '../src/app/getPeriodGrid';
import type { WeekRoster } from '../src/app/getWeekRoster';
import type { Deps, RequirementRow } from '../src/app/ports';
import { defaultRequirementRows, loadRequirements } from '../src/app/requirements';
import { baseNeedOn } from '../src/scheduler/days';
import {
  autoSchedule,
  buildSchedulerInput,
  applyRosterChanges,
  editRoster,
  editRosterLite,
  getDraft,
  publishRoster,
  type DraftView,
  type PublishResult,
} from '../src/app/rosterAdmin';
import { addDays } from '../src/domain/dates';
import type { LeaveRequest, RosterEntry, Staff } from '../src/domain/types';

// Current period 2026-11-30 .. 2027-01-10 (published). Registration for the
// next one (2027-01-11 .. 2027-02-21) closed Mon 12/21 12:00; roster due
// Mon 12/28 12:00. Today: Tue 12/22, the manager is scheduling.
const CUR = '2026-11-30';
const NEXT = '2027-01-11';
const APP = 'https://example.github.io/shift-scheduler/';
const FAST = { maxIterations: 3000, patience: 1000 };

const person = (id: string, role: Staff['role'], extra: Partial<Staff> = {}): Staff => ({
  id,
  name: id.toUpperCase(),
  shortName: id[0],
  role,
  allowedShifts: ['early', 'late'],
  email: `${id}@example.com`,
  startDate: null,
  endDate: null,
  ...extra,
});

const STAFF = [
  person('p1', 'pharmacist'),
  person('p2', 'pharmacist'),
  person('p3', 'pharmacist'),
  person('a1', 'assistant'),
  person('a2', 'assistant'),
  person('a3', 'assistant'),
  person('a4', 'assistant', { email: '' }), // no email: never mailed
];

/** 1 pharmacist + 1 assistant on every shift: small enough to schedule fast. */
const SMALL: RequirementRow[] = defaultRequirementRows().map((r) => ({
  ...r,
  min: 1,
  ideal: r.role === 'assistant' ? 2 : 1,
}));

const leave = (staffId: string, date: string, status: LeaveRequest['status'] = 'approved'): LeaveRequest => ({
  id: `${NEXT}-${staffId}-${date}`,
  periodId: NEXT,
  staffId,
  date,
  type: 'designated',
  status,
  submittedAt: '2026-12-08T04:00:00Z',
  cancelledAt: null,
});

const manager: Viewer = { email: 'boss@example.com', staffId: null, name: '店長', isAdmin: true, isOwner: false };
const owner: Viewer = { email: 'owner@example.com', staffId: null, name: '主管', isAdmin: true, isOwner: true };

function setup(opts: { rules?: Record<string, string>; roster?: RosterEntry[]; leaves?: LeaveRequest[]; staff?: Staff[] } = {}) {
  const clock = new FixedClock('2026-12-22');
  const repo = new InMemoryRepository({
    staff: opts.staff ?? STAFF,
    periods: [{ id: CUR, startDate: CUR, endDate: '2027-01-10', status: 'published' }],
    roster: opts.roster ?? [],
    leaves: opts.leaves ?? [],
    requirements: SMALL,
    rules: { [MANAGER_EMAIL_RULE]: manager.email, [OWNER_EMAIL_RULE]: owner.email, '寄送 Email 通知': '是', ...opts.rules },
  });
  const mailer = new RecordingMailer();
  const deps: Deps = { repo, clock, identity: new FakeIdentityVerifier(), tokens: new MemoryTokenService(), mailer, appUrl: APP };
  const tokenOf = (email: string) => (handleRequest(deps, { action: 'login', idToken: email }) as { data: LoginResult }).data.token;
  const call = <T>(email: string, action: string, params: Record<string, string> = {}) =>
    handleRequest(deps, { action, token: tokenOf(email), ...params }) as ApiResponse<T>;
  return { deps, repo, clock, mailer, call };
}

const data = <T>(res: ApiResponse<T>): T => {
  if (!res.ok) throw new Error(`${res.error.code}: ${res.error.message}`);
  return res.data;
};

/** First auto-scheduled slot of a role, to edit in tests. */
function slotOf(d: DraftView, role: Staff['role']) {
  for (const s of d.grid.shifts) {
    for (const r of s.rows) {
      if (r.role !== role) continue;
      const i = r.cells.findIndex((c) => c.kind === 'on');
      if (i >= 0) return { date: d.grid.dates[i].date, shift: s.shift, staffId: r.staffId };
    }
  }
  throw new Error('no slot');
}

/** A scheduled slot of `role` plus a same-role colleague who is off that whole day. */
function swapOf(repo: InMemoryRepository, role: Staff['role']) {
  const roster = repo.listRoster(NEXT, '2027-02-21');
  for (const e of roster) {
    if (STAFF.find((s) => s.id === e.staffId)!.role !== role) continue;
    const sub = STAFF.find((s) => s.role === role && !roster.some((x) => x.date === e.date && x.staffId === s.id));
    if (sub) return { slot: { date: e.date, shift: e.shift, staffId: e.staffId }, sub: sub.id };
  }
  throw new Error('no free colleague on any day');
}

describe('auto-schedule → preview', () => {
  it('saves a draft for the period being scheduled, with no hard-rule violations and leave respected', () => {
    const { deps, repo } = setup({ leaves: [leave('p1', '2027-01-12'), leave('a1', '2027-01-13')] });
    const d = autoSchedule(deps, manager, undefined, FAST);
    expect(d.period.id).toBe(NEXT);
    expect(d.exists).toBe(true);
    expect(repo.listPeriods().find((p) => p.id === NEXT)?.status).toBe('scheduling');

    const roster = repo.listRoster(NEXT, '2027-02-21');
    expect(roster.length).toBeGreaterThan(42 * 4 - 1);
    expect(roster.every((e) => e.periodId === NEXT && e.source === 'auto')).toBe(true);
    expect(roster.some((e) => e.staffId === 'p1' && e.date === '2027-01-12')).toBe(false);
    expect(d.violations).toEqual([]);
    expect(d.gaps).toEqual([]);
    expect(repo.listAudit().at(-1)).toMatchObject({ actor: manager.email, action: '自動排班', target: NEXT });
  });

  it('counts pending leave in the preview (the scheduler does not treat it as leave)', () => {
    const { deps } = setup({ leaves: [leave('a2', '2027-01-20', 'pending')] });
    expect(getDraft(deps, manager).pendingLeaves).toBe(1);
  });

  it('feeds the last days of the previous roster to the scheduler (streaks across periods)', () => {
    const history = Array.from({ length: 6 }, (_, i): RosterEntry => ({
      periodId: CUR, date: addDays(NEXT, -6 + i), shift: 'early', staffId: 'p1', source: 'import',
    }));
    const { deps } = setup({ roster: history });
    const d = autoSchedule(deps, manager, undefined, FAST);
    expect(d.violations).toEqual([]);
    const p1First = deps.repo.listRoster(NEXT, NEXT).filter((e) => e.staffId === 'p1');
    expect(p1First).toEqual([]); // a 7th day in a row would break the streak limit
    expect(buildSchedulerInput(deps, d.period).history).toHaveLength(6);
  });

  it('reads headcounts from the Requirements tab, defaults for missing rows', () => {
    const { repo } = setup();
    const req = loadRequirements(repo);
    expect(baseNeedOn(req, '2027-01-13', 'early', 'assistant')).toEqual({ min: 1, ideal: 2 });
    const empty = new InMemoryRepository({ staff: [], periods: [], roster: [] });
    expect(baseNeedOn(loadRequirements(empty), '2027-01-11', 'early', 'assistant')).toEqual({ min: 3, ideal: 4 });
    expect(baseNeedOn(loadRequirements(empty), '2027-01-13', 'early', 'assistant')).toEqual({ min: 3, ideal: 3 });
  });

  it('can run again before publishing: only the system\'s own cells are planned again (a removal is not remembered)', () => {
    const { deps, repo, clock } = setup();
    autoSchedule(deps, manager, undefined, FAST);
    const d = slotOf(getDraft(deps, manager), 'assistant');
    editRoster(deps, manager, { date: d.date, shift: d.shift, from: d.staffId });
    clock.advanceDays(0.01);
    autoSchedule(deps, manager, undefined, FAST);
    expect(repo.listRoster(NEXT, '2027-02-21').every((e) => e.source === 'auto')).toBe(true);
  });

  it('a re-run keeps every hand-set cell as it is (time, original person) and plans the rest around it', () => {
    const { deps, repo, clock } = setup();
    autoSchedule(deps, manager, undefined, FAST);
    const { slot, sub } = swapOf(repo, 'assistant');
    editRoster(deps, manager, { date: slot.date, shift: slot.shift, from: slot.staffId, to: sub });
    const before = repo.listRoster(NEXT, '2027-02-21').filter((e) => e.source === 'manual');
    expect(before).toHaveLength(1);
    for (const seed of [0.01, 0.02]) {
      clock.advanceDays(seed);
      const draft = autoSchedule(deps, manager, undefined, FAST);
      const after = repo.listRoster(NEXT, '2027-02-21');
      expect(after.filter((e) => e.source === 'manual')).toEqual(before);
      // Counted like any other day: the person gets no second shift that day, and no duplicate row exists.
      expect(after.filter((e) => e.date === slot.date && e.staffId === sub)).toHaveLength(1);
      expect(new Set(after.map((e) => `${e.date}/${e.shift}/${e.staffId}`)).size).toBe(after.length);
      expect(draft.violations.filter((v) => v.staffId === sub && v.date === slot.date)).toEqual([]);
    }
    expect(repo.listAudit().filter((a) => a.action === '自動排班').at(-1)?.detail).toContain('保留手動 1 格');
  });
});

describe('manual edits', () => {
  it('replaces a person: marks the slot manual with time and original person, and logs it', () => {
    const { deps, repo, clock } = setup();
    autoSchedule(deps, manager, undefined, FAST);
    const { slot, sub } = swapOf(repo, 'assistant');
    clock.at('2026-12-22T15:30:00+08:00');
    const res = editRoster(deps, manager, { date: slot.date, shift: slot.shift, from: slot.staffId, to: sub });

    const entry = repo.listRoster(slot.date, slot.date).find((e) => e.shift === slot.shift && e.staffId === sub)!;
    expect(entry).toMatchObject({ source: 'manual', modifiedAt: '2026-12-22T07:30:00Z', originalStaffId: slot.staffId });
    expect(repo.listRoster(slot.date, slot.date).some((e) => e.shift === slot.shift && e.staffId === slot.staffId)).toBe(false);
    expect(repo.listAudit().at(-1)).toMatchObject({
      action: '手動調整',
      target: `${NEXT} ${slot.date} ${slot.shift === 'early' ? '早班' : '晚班'}`,
      detail: expect.stringContaining(`${slot.staffId.toUpperCase()} → ${sub.toUpperCase()}`),
    });

    const row = res.draft.grid.shifts.find((s) => s.shift === slot.shift)!.rows.find((r) => r.staffId === sub)!;
    const i = res.draft.grid.dates.findIndex((d) => d.date === slot.date);
    expect(row.cells[i]).toEqual({ kind: 'on', manual: { at: '2026-12-22T07:30:00Z', originalName: slot.staffId.toUpperCase() } });
  });

  it('keeps the first original person through later changes', () => {
    const { deps, repo } = setup();
    const draft = autoSchedule(deps, manager, undefined, FAST);
    // Everyone works their full 每期上班天數 now, so look for a day on which another pharmacist is free.
    const freeOn = (date: string) => ['p1', 'p2', 'p3'].filter((id) => !repo.listRoster(date, date).some((e) => e.staffId === id));
    const slot = draft.grid.dates
      .map((d) => d.date)
      .filter((date) => freeOn(date).length >= 1)
      .flatMap((date) => repo.listRoster(date, date).filter((e) => e.staffId.startsWith('p')).map((e) => ({ date, shift: e.shift, staffId: e.staffId })))[0];
    const others = freeOn(slot.date);
    editRoster(deps, manager, { date: slot.date, shift: slot.shift, from: slot.staffId, to: others[0] });
    // Hand it on again (rule breaks are allowed: they only warn).
    const second = others[1] ?? slot.staffId;
    editRoster(deps, manager, { date: slot.date, shift: slot.shift, from: others[0], to: second });
    const entry = repo.listRoster(slot.date, slot.date).find((e) => e.shift === slot.shift && e.staffId === second)!;
    expect(entry.originalStaffId).toBe(slot.staffId);
  });

  it('warns about a rule break but saves the change anyway', () => {
    const { deps, repo } = setup({ leaves: [leave('a3', '2027-01-14')] });
    autoSchedule(deps, manager, undefined, FAST);
    const res = editRoster(deps, manager, { date: '2027-01-14', shift: 'early', to: 'a3' });
    expect(res.warnings.map((w) => w.rule)).toContain('onLeave');
    expect(res.draft.violations.map((v) => v.rule)).toContain('onLeave');
    expect(repo.listRoster('2027-01-14', '2027-01-14').some((e) => e.staffId === 'a3' && e.shift === 'early')).toBe(true);
    expect(repo.listAudit().at(-1)!.detail).toContain('警告');
  });

  it('warns (red, not blocking) when a manual add pushes the late shift over the 晚班人數上限', () => {
    const { deps, repo } = setup({ rules: { '晚班人數上限': '2' } });
    const draft = autoSchedule(deps, manager, undefined, FAST);
    expect(draft.violations.filter((v) => v.rule === 'lateOverCap')).toEqual([]);
    // Find a day whose late shift is full (1 pharmacist + 1 assistant) and add a third person.
    const day = draft.grid.dates
      .map((d) => d.date)
      .find((d) => {
        const rows = repo.listRoster(d, d);
        return rows.filter((e) => e.shift === 'late').length === 2 && STAFF.some((s) => s.role === 'assistant' && !rows.some((e) => e.staffId === s.id));
      })!;
    const busy = new Set(repo.listRoster(day, day).map((e) => e.staffId));
    const extra = STAFF.find((s) => s.role === 'assistant' && !busy.has(s.id))!;
    const res = editRoster(deps, manager, { date: day, shift: 'late', to: extra.id });
    expect(res.warnings.map((w) => w.rule)).toContain('lateOverCap');
    expect(res.warnings.find((w) => w.rule === 'lateOverCap')!.message).toBe(`${day} 晚班超過 2 人（現在 3 人）`);
    expect(res.draft.violations.map((v) => v.rule)).toContain('lateOverCap');
    expect(repo.listRoster(day, day).some((e) => e.staffId === extra.id && e.shift === 'late')).toBe(true);
    // Swapping someone on the already-over day does not warn again.
    const again = editRoster(deps, manager, { date: day, shift: 'late', from: extra.id });
    expect(again.warnings.map((w) => w.rule)).not.toContain('lateOverCap');
  });

  it('warns (red, not blocking) when a manual add pushes a weekend early shift over the 週末早班人數上限; weekdays are unaffected', () => {
    const { deps, repo } = setup({ rules: { '週末早班人數上限': '2' } });
    const draft = autoSchedule(deps, manager, undefined, FAST);
    const weekend = (d: string) => [0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay());
    expect(draft.violations.filter((v) => v.rule === 'weekendOverCap')).toEqual([]);
    for (const d of draft.grid.dates) {
      if (weekend(d.date)) expect(repo.listRoster(d.date, d.date).filter((e) => e.shift === 'early').length).toBeLessThanOrEqual(2);
    }
    // A weekend day whose early shift is full (2 people) and a free person to add.
    const free = (d: string) => STAFF.find((s) => s.role === 'assistant' && !repo.listRoster(d, d).some((e) => e.staffId === s.id));
    const day = draft.grid.dates.map((d) => d.date).find((d) => weekend(d) && repo.listRoster(d, d).filter((e) => e.shift === 'early').length === 2 && free(d))!;
    const extra = free(day)!;
    const res = editRoster(deps, manager, { date: day, shift: 'early', to: extra.id });
    const w = res.warnings.find((x) => x.rule === 'weekendOverCap')!;
    expect(w.message).toMatch(/早班超過 2 人（現在 3 人）$/);
    expect(res.draft.violations.map((v) => v.rule)).toContain('weekendOverCap');
    expect(repo.listRoster(day, day).some((e) => e.staffId === extra.id && e.shift === 'early')).toBe(true);
    // A weekday early shift can carry the same extra person without any cap warning.
    const wk = draft.grid.dates.map((d) => d.date).find((d) => !weekend(d) && free(d))!;
    const wres = editRoster(deps, manager, { date: wk, shift: 'early', to: free(wk)!.id });
    expect(wres.warnings.map((x) => x.rule)).not.toContain('weekendOverCap');
  });

  it('auto-schedule never exceeds the ceiling and the grid sends it for the 人數 row', () => {
    const { deps, repo } = setup({ rules: { '晚班人數上限': '2', '週末晚班人數上限': '2' } });
    const draft = autoSchedule(deps, manager, undefined, FAST);
    for (const d of draft.grid.dates) {
      expect(repo.listRoster(d.date, d.date).filter((e) => e.shift === 'late').length).toBeLessThanOrEqual(2);
    }
    const late = draft.grid.shifts.find((s) => s.shift === 'late')!;
    expect(late.maxs!.every((m) => m.total === 2)).toBe(true);
    // Early shift: only Saturday / Sunday carry a total (the 週末早班人數上限, default 4).
    const early = draft.grid.shifts.find((s) => s.shift === 'early')!;
    draft.grid.dates.forEach((d, i) => expect(early.maxs![i].total).toBe(d.weekday >= 5 ? 4 : undefined));
  });

  it('removing someone below the minimum shows a gap', () => {
    const { deps, repo } = setup();
    const draft = autoSchedule(deps, manager, undefined, FAST);
    // A shift with exactly one pharmacist (the others have a spare one on it).
    const slot = draft.grid.shifts
      .flatMap((sh) => sh.counts.map((c, i) => ({ shift: sh.shift, date: draft.grid.dates[i].date, n: c.pharmacist })))
      .filter((x) => x.n === 1)
      .map((x) => ({ ...x, staffId: repo.listRoster(x.date, x.date).find((e) => e.shift === x.shift && e.staffId.startsWith('p'))!.staffId }))[0];
    const res = editRoster(deps, manager, { date: slot.date, shift: slot.shift, from: slot.staffId });
    // Nothing else breaks; the person is just one day short of their 每期上班天數.
    expect(res.warnings.map((w) => w.rule)).toEqual(['periodDaysUnder']);
    expect(res.draft.gaps).toContainEqual({ date: slot.date, shift: slot.shift, role: 'pharmacist', missing: 1 });
  });

  it('refuses stale or meaningless edits', () => {
    const { deps } = setup();
    expect(() => editRoster(deps, manager, { date: '2027-01-12', shift: 'early', to: 'a1' })).toThrow(/還沒有班表/);
    const slot = slotOf(autoSchedule(deps, manager, undefined, FAST), 'assistant');
    const other = STAFF.find((s) => s.role === 'assistant' && s.id !== slot.staffId)!.id;
    expect(() => editRoster(deps, manager, { date: slot.date, shift: slot.shift, from: other, to: slot.staffId })).toThrow();
    expect(() => editRoster(deps, manager, { date: slot.date, shift: slot.shift, to: slot.staffId })).toThrow(/已經在這一班/);
    expect(() => editRoster(deps, manager, { date: '2027-03-01', shift: 'early', to: 'a1' })).toThrow(/不在這一期/);
    expect(() => editRoster(deps, manager, { date: slot.date, shift: 'night', to: 'a1' })).toThrow();
  });
});

describe('publish', () => {
  it('drafts are invisible to colleagues until published, then visible', () => {
    const { deps, call } = setup();
    autoSchedule(deps, manager, undefined, FAST);

    const before = data(call<WeekRoster>('a1@example.com', 'weekRoster', { week: NEXT }));
    expect(before.days.every((d) => !d.early.length && !d.late.length)).toBe(true);
    expect(before.notice).toBe('1/11 起的班表確認中，預計 12/28（一）12:00 公佈');
    const grid = call<PeriodGrid>('a1@example.com', 'periodGrid', { periodId: NEXT });
    expect(grid.ok).toBe(false);

    const res = data(call<PublishResult>(owner.email, 'adminPublishRoster'));
    expect(res.dryRun).toBe(false);
    const after = data(call<WeekRoster>('a1@example.com', 'weekRoster', { week: NEXT }));
    expect(after.days.every((d) => d.early.length >= 2 && d.late.length >= 2)).toBe(true);
    expect(after.notice).toBeNull();
    expect(data(call<PeriodGrid>('a1@example.com', 'periodGrid', { periodId: NEXT })).period.id).toBe(NEXT);
  });

  it('emails everyone with an email once, records it, and marks the period published', () => {
    const { deps, repo, mailer } = setup();
    autoSchedule(deps, manager, undefined, FAST);
    expect(getDraft(deps, manager, NEXT).publishMails).toBe(6); // what the button's text says beforehand
    expect(mailer.sent).toEqual([]);
    const res = publishRoster(deps, manager);
    expect(mailer.sent.map((m) => m.to).sort()).toEqual(STAFF.filter((s) => s.email).map((s) => s.email).sort());
    expect(mailer.sent[0].subject).toBe('【藥局排班】1/11–2/21 班表已公佈');
    expect(mailer.sent[0].body).toContain(APP);
    expect(repo.listNoticeKeys()).toContain(`publish:${NEXT}:p1`);
    expect(repo.listPeriods().find((p) => p.id === NEXT)).toMatchObject({ status: 'published', publishedAt: res.publishedAt });
    expect(repo.listAudit().at(-1)).toMatchObject({ action: '發佈班表', target: NEXT });
    expect(() => publishRoster(deps, manager)).toThrow(/已經發佈/);
    expect(mailer.sent).toHaveLength(6);
  });

  it('sends nothing in a dry run (寄送 Email 通知 ≠ 是) but still publishes', () => {
    const { deps, repo, mailer } = setup({ rules: { '寄送 Email 通知': '否' } });
    autoSchedule(deps, manager, undefined, FAST);
    expect(getDraft(deps, manager, NEXT).publishMails).toBe(0);
    const res = publishRoster(deps, manager);
    expect(res.dryRun).toBe(true);
    expect(res.sent).toHaveLength(6);
    expect(mailer.sent).toEqual([]);
    expect(repo.listNoticeKeys()).toEqual([]);
    expect(repo.listPeriods().find((p) => p.id === NEXT)?.status).toBe('published');
  });

  it('refuses to publish a period without a roster', () => {
    const { deps } = setup();
    expect(() => publishRoster(deps, manager)).toThrow(/還沒有班表/);
  });

  it('after publishing: no re-run, but direct edits still work and are logged', () => {
    const { deps, repo } = setup();
    const slot = slotOf(autoSchedule(deps, manager, undefined, FAST), 'assistant');
    publishRoster(deps, manager);
    expect(() => autoSchedule(deps, manager, undefined, FAST)).toThrow(/已發佈/);
    editRoster(deps, manager, { date: slot.date, shift: slot.shift, from: slot.staffId });
    expect(repo.listAudit().at(-1)).toMatchObject({ action: '修改已發佈班表' });
  });
});

describe('access', () => {
  it('colleagues cannot call any roster command', () => {
    const { call } = setup();
    for (const action of ['adminDraft', 'adminAutoSchedule', 'adminEditRoster', 'adminPublishRoster']) {
      const res = call('a1@example.com', action, { date: '2027-01-12', shift: 'early', to: 'a1' });
      expect(res).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    }
  });

  it('the 主管 auto-schedules and publishes, the 店長 and the 主管 both edit by hand, through the API', () => {
    const { call } = setup();
    const d = data(call<DraftView>(manager.email, 'adminDraft'));
    expect(d.exists).toBe(false);
    expect(d.periods.map((p) => p.id)).toContain(NEXT);
    const run = data(call<DraftView>(owner.email, 'adminAutoSchedule'));
    expect(run.violations).toEqual([]);
    const slot = slotOf(run, 'assistant');
    expect(data(call(manager.email, 'adminEditRoster', { date: slot.date, shift: slot.shift, from: slot.staffId }))).toBeTruthy();
    expect(data(call(owner.email, 'adminEditRoster', { date: slot.date, shift: slot.shift, to: slot.staffId }))).toBeTruthy();
    expect(data(call<PublishResult>(owner.email, 'adminPublishRoster', { periodId: NEXT })).sent.length).toBe(6);
  });

  it('the 店長 sees the draft but may not auto-schedule or publish; manual edits and leave work for both', () => {
    const { call, repo } = setup({ leaves: [leave('a1', '2027-01-13', 'pending')] });
    const draft = data(call<DraftView>(owner.email, 'adminAutoSchedule'));

    expect(data(call<DraftView>(manager.email, 'adminDraft', { periodId: NEXT })).grid).toEqual(draft.grid);
    expect(data(call<{ pending: unknown[] }>(owner.email, 'adminLeaveOverview')).pending).toHaveLength(1);
    // Both the 店長 and the 主管 get the pending-approval banner (both approve leave).
    const kinds = (email: string) => data(call<{ kind: string }[]>(email, 'banners')).map((b) => b.kind);
    expect(kinds(manager.email)).toContain('pending');
    expect(kinds(owner.email)).toContain('pending');

    const before = JSON.stringify(repo);
    for (const action of ['adminAutoSchedule', 'adminPublishRoster']) {
      expect([action, call(manager.email, action, { periodId: NEXT })]).toMatchObject([action, { ok: false, error: { code: 'FORBIDDEN' } }]);
    }
    expect(JSON.stringify(repo)).toBe(before);

    const slot = slotOf(draft, 'assistant');
    const both: [string, Record<string, string>][] = [
      ['adminEditRoster', { periodId: NEXT, date: slot.date, shift: slot.shift, from: slot.staffId }],
      ['adminApproveLeaves', { leaveIds: `${NEXT}-a1-2027-01-13` }],
      ['adminRegisterLeaves', { staffId: 'a2', dates: '2027-01-14' }],
    ];
    for (const [i, [action, params]] of both.entries()) {
      // Each caller gets its own call: the first edit removes the slot, so the second works on what is left.
      const who = i === 0 ? manager.email : owner.email;
      expect([action, call(who, action, params).ok]).toEqual([action, true]);
    }
    for (const action of ['adminEditRoster', 'adminApproveLeaves', 'adminRejectLeaves', 'adminRegisterLeaves', 'adminCancelLeaves', 'adminImportPeriod']) {
      expect([action, call('a1@example.com', action, {})]).toMatchObject([action, { ok: false, error: { code: 'FORBIDDEN' } }]);
    }
  });
});

describe('auto-schedule roles', () => {
  it('lets the 主管 run it (and re-run it) and publish, but not the 店長 or a colleague', () => {
    const { call } = setup();
    const first = data(call<DraftView>(owner.email, 'adminAutoSchedule', { periodId: NEXT }));
    expect(first.exists).toBe(true);
    expect(call(owner.email, 'adminAutoSchedule', { periodId: NEXT })).toMatchObject({ ok: true });
    expect(call(manager.email, 'adminAutoSchedule', { periodId: NEXT })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(call(manager.email, 'adminPublishRoster', { periodId: NEXT })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(call(owner.email, 'adminPublishRoster', { periodId: NEXT })).toMatchObject({ ok: true });
  });

  it('refuses a colleague', () => {
    const { call } = setup({});
    expect(call('a1@example.com', 'adminAutoSchedule', {})).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
  });
});

describe('補班 (預存時數)', () => {
  // a2 has 預存時數 enabled; a1 does not.
  const withBank = STAFF.map((s) => (s.id === 'a2' ? { ...s, timeBank: true } : s));

  /** A day of the draft on which a2 works neither shift. */
  const dayOff = (repo: InMemoryRepository) => {
    const roster = repo.listRoster(NEXT, '2027-02-21');
    for (let i = 0; i < 42; i++) {
      const date = addDays(NEXT, i);
      if (!roster.some((e) => e.date === date && e.staffId === 'a2')) return date;
    }
    throw new Error('a2 works every day');
  };

  it('the 店長 adds a 補班 day: shown on the grid, never counted, no warnings, audited', () => {
    const { deps, repo } = setup({ staff: withBank });
    const before = autoSchedule(deps, manager, undefined, FAST);
    const date = dayOff(repo);
    const res = editRoster(deps, manager, { periodId: NEXT, date, shift: 'early', to: 'a2', makeup: 'yes' });

    expect(res.warnings).toEqual([]);
    const i = res.draft.grid.dates.findIndex((d) => d.date === date);
    const row = res.draft.grid.shifts[0].rows.find((r) => r.staffId === 'a2')!;
    expect(row.cells[i]).toEqual({ kind: 'on', makeup: true });
    expect(res.draft.grid.shifts[0].counts[i]).toEqual(before.grid.shifts[0].counts[i]);
    expect(res.draft.grid.stats).toEqual(before.grid.stats);
    expect(res.draft.violations).toEqual(before.violations);
    expect(res.draft.staff.find((s) => s.id === 'a2')!.timeBank).toBe(true);
    expect(repo.listRoster(date, date).find((e) => e.staffId === 'a2')).toMatchObject({ source: 'makeup' });
    expect(repo.listAudit().at(-1)!.detail).toBe('排上補班 A2');

    // Removing works like any slot; replacing is refused.
    expect(() => editRoster(deps, manager, { periodId: NEXT, date, shift: 'early', from: 'a2', to: 'a3' })).toThrow('補班不能換人');
    editRoster(deps, manager, { periodId: NEXT, date, shift: 'early', from: 'a2' });
    expect(repo.listAudit().at(-1)!.detail).toBe('移除補班 A2');
  });

  it('is refused for someone without 預存時數, and for replace', () => {
    const { deps, repo } = setup({ staff: withBank });
    autoSchedule(deps, manager, undefined, FAST);
    const date = dayOff(repo);
    expect(() => editRoster(deps, manager, { periodId: NEXT, date, shift: 'early', to: 'a1', makeup: 'yes' })).toThrow('沒有啟用預存時數');
    expect(() => editRoster(deps, manager, { periodId: NEXT, date, shift: 'early', from: 'a3', to: 'a2', makeup: 'yes' })).toThrow('補班只能排上一個人');
  });

  it('survives an auto-schedule re-run and shows on the published week, not counted in my days', () => {
    const { deps, repo, call } = setup({ staff: withBank });
    autoSchedule(deps, manager, undefined, FAST);
    const date = dayOff(repo);
    editRoster(deps, manager, { periodId: NEXT, date, shift: 'early', to: 'a2', makeup: 'yes' });
    autoSchedule(deps, manager, undefined, FAST);
    expect(repo.listRoster(date, date).filter((e) => e.source === 'makeup')).toHaveLength(1);

    // The re-run keeps a2 off the regular shifts of their 補班 day.
    expect(repo.listRoster(date, date).filter((e) => e.staffId === 'a2' && e.source !== 'makeup')).toEqual([]);
    publishRoster(deps, manager, NEXT);
    const week = data(call<WeekRoster>('a2@example.com', 'weekRoster', { week: date }));
    const day = week.days.find((d) => d.date === date)!;
    expect(day.early.find((p) => p.id === 'a2')).toMatchObject({ makeup: true });
    const workedDays = new Set(week.me!.shifts.filter((s) => !s.makeup).map((s) => s.date)).size;
    expect(week.me!.days).toBe(workedDays);
    expect(week.me!.shifts.filter((s) => s.date === date)).toEqual([expect.objectContaining({ makeup: true })]);
  });
});


describe('applyRosterChanges (staged drag-and-drop batch)', () => {
  /** A scheduled early/late slot of p1 plus a day p1 does not work at all. */
  function moveOfP1(repo: InMemoryRepository) {
    const roster = repo.listRoster(NEXT, '2027-02-21').filter((e) => e.staffId === 'p1');
    const from = roster[0];
    const free = Array.from({ length: 42 }, (_, i) => addDays(NEXT, i)).find((d) => !roster.some((e) => e.date === d))!;
    return { from, to: { date: free, shift: from.shift } };
  }
  const opsOf = (m: ReturnType<typeof moveOfP1>) => [
    { date: m.from.date, shift: m.from.shift, from: 'p1' },
    { date: m.to.date, shift: m.to.shift, to: 'p1' },
  ];
  const rows = (repo: InMemoryRepository) =>
    repo.listRoster(NEXT, '2027-02-21').map((e) => `${e.date}|${e.shift}|${e.staffId}|${e.source}`).sort();

  it('gives the same roster as remove + add through editRoster, with ONE audit entry and a full set of touched cells', () => {
    const a = setup();
    autoSchedule(a.deps, manager, undefined, FAST);
    const b = setup();
    autoSchedule(b.deps, manager, undefined, FAST);
    const m = moveOfP1(a.repo);
    const auditsBefore = a.repo.listAudit().length;

    const res = applyRosterChanges(a.deps, manager, { ops: opsOf(m) });
    for (const op of opsOf(m)) editRoster(b.deps, manager, op);

    expect(rows(a.repo)).toEqual(rows(b.repo));
    expect(a.repo.listAudit().length).toBe(auditsBefore + 1);
    expect(b.repo.listAudit().length).toBe(auditsBefore + 2);
    expect(a.repo.listAudit().at(-1)).toMatchObject({ actor: manager.email, action: '手動調整' });
    expect(a.repo.listAudit().at(-1)!.detail).toContain(m.from.date);
    expect(res.cells).toEqual([
      expect.objectContaining({ staffId: 'p1', date: m.from.date, cell: { kind: 'off' } }),
      expect.objectContaining({ staffId: 'p1', date: m.to.date, cell: expect.objectContaining({ kind: 'on', manual: expect.any(Object) }) }),
    ]);
    // The moved slot is a manual one, like an edit-bar change.
    expect(a.repo.listRoster(NEXT, '2027-02-21').find((e) => e.staffId === 'p1' && e.date === m.to.date)).toMatchObject({ source: 'manual' });
  });

  it('is all or nothing: a failing step writes nothing and names the step', () => {
    const { deps, repo } = setup();
    autoSchedule(deps, manager, undefined, FAST);
    const m = moveOfP1(repo);
    const before = rows(repo);
    const audits = repo.listAudit().length;
    // step 3 removes someone who is not on that slot
    const ops = [...opsOf(m), { date: m.to.date, shift: m.to.shift === 'early' ? 'late' : 'early', from: 'p1' }];
    expect(() => applyRosterChanges(deps, manager, { ops })).toThrow(/第 3 項/);
    expect(rows(repo)).toEqual(before);
    expect(repo.listAudit().length).toBe(audits);
    expect(() => applyRosterChanges(deps, manager, { ops: [] })).toThrow();
    expect(() => applyRosterChanges(deps, manager, { ops: [{ date: '2030-01-01', shift: 'early', from: 'p1' }] })).toThrow(/第 1 項/);
    expect(rows(repo)).toEqual(before);
  });

  it('writes the roster once for the whole batch (one rewrite, however many moves)', () => {
    const { deps, repo } = setup();
    autoSchedule(deps, manager, undefined, FAST);
    const spy = vi.spyOn(repo, 'replacePeriodRoster');
    const m = moveOfP1(repo);
    applyRosterChanges(deps, manager, { ops: opsOf(m) });
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('reports what the batch introduced as warnings and still saves', () => {
    const { deps, repo } = setup();
    autoSchedule(deps, manager, undefined, FAST);
    const m = moveOfP1(repo);
    // remove only: p1 drops below the period total
    const res = applyRosterChanges(deps, manager, { ops: [opsOf(m)[0]] });
    expect(res.warnings.length).toBeGreaterThan(0);
    expect(repo.listRoster(NEXT, '2027-02-21').some((e) => e.staffId === 'p1' && e.date === m.from.date && e.shift === m.from.shift)).toBe(false);
  });

  it('logs 修改已發佈班表 on a published period', () => {
    const roster: RosterEntry[] = [{ periodId: CUR, date: CUR, shift: 'early', staffId: 'p1', source: 'import' }];
    const { deps, repo } = setup({ roster });
    applyRosterChanges(deps, manager, { periodId: CUR, ops: [{ date: CUR, shift: 'early', from: 'p1' }, { date: addDays(CUR, 1), shift: 'early', to: 'p1' }] });
    expect(repo.listAudit().at(-1)).toMatchObject({ action: '修改已發佈班表' });
  });

  it('is open to the 店長 and the 主管 only, and refused while acting as a colleague', () => {
    const { deps, repo, call } = setup();
    autoSchedule(deps, manager, undefined, FAST);
    const m = moveOfP1(repo);
    const params = { ops: JSON.stringify(opsOf(m)) };
    const before = rows(repo);
    expect(call('p1@example.com', 'adminApplyRosterChanges', params).ok).toBe(false);
    expect(rows(repo)).toEqual(before);
    expect(call(owner.email, 'adminApplyRosterChanges', { ...params, actAs: 'p2' })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(rows(repo)).toEqual(before);
    expect(call(owner.email, 'adminApplyRosterChanges', { ops: 'nope' })).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
    expect((data(call(manager.email, 'adminApplyRosterChanges', params)) as { cells: unknown[] }).cells).toHaveLength(2);
    expect(rows(repo)).not.toEqual(before);
  });

  it('a lite manual edit answers with the touched cells instead of the whole draft', () => {
    const { deps, repo, call } = setup();
    autoSchedule(deps, manager, undefined, FAST);
    const m = moveOfP1(repo);
    const lite = editRosterLite(deps, manager, { date: m.from.date, shift: m.from.shift, from: 'p1' });
    expect(lite).not.toHaveProperty('draft');
    expect(lite.cells).toEqual([expect.objectContaining({ staffId: 'p1', date: m.from.date, cell: { kind: 'off' } })]);
    const res = data(call(manager.email, 'adminEditRoster', { lite: 'yes', date: m.from.date, shift: m.from.shift, to: 'p1' }));
    expect(res).toHaveProperty('cells');
    expect(res).not.toHaveProperty('draft');
  });
});

describe('week notes are stored with 自動排班 and shown to the 主管／店長', () => {
  it('writes RosterNotes for every off-target person-week and lists them on the draft', () => {
    const { deps, repo } = setup({ leaves: [leave('a1', '2027-01-12'), leave('a1', '2027-01-13'), leave('a1', '2027-01-14')] });
    const d = autoSchedule(deps, manager, undefined, FAST);
    const stored = repo.listRosterNotes(NEXT);
    expect(d.savedWeekNotes).toEqual(stored);
    expect(d.weekNotes.length).toBe(stored.length);
    for (const n of d.weekNotes) {
      expect(n.days).not.toBe(n.target);
      expect(n.reason).not.toBe('');
      expect(n.reason).not.toBe('手動調整');
    }
    expect(getDraft(deps, manager).weekNotes).toEqual(d.weekNotes); // reopened: same reasons
  });
});

describe('藥師排班 / 助理排班 (one role at a time)', () => {
  const rows = (repo: InMemoryRepository, role: Staff['role']) =>
    repo
      .listRoster(NEXT, '2027-02-21')
      .filter((e) => STAFF.find((s) => s.id === e.staffId)?.role === role)
      .sort((a, b) => `${a.date}${a.shift}${a.staffId}`.localeCompare(`${b.date}${b.shift}${b.staffId}`));

  it('藥師排班 re-plans pharmacists only; every assistant row (manual ones too) stays as it was', () => {
    const { deps, repo, clock } = setup();
    autoSchedule(deps, owner, undefined, FAST);
    const { slot, sub } = swapOf(repo, 'assistant');
    editRoster(deps, manager, { date: slot.date, shift: slot.shift, from: slot.staffId, to: sub });
    const assistants = rows(repo, 'assistant');
    for (const step of [0.01, 0.02, 0.03]) {
      clock.advanceDays(step);
      const draft = autoSchedule(deps, owner, undefined, FAST, 'pharmacist');
      expect(rows(repo, 'assistant')).toEqual(assistants);
      expect(draft.gaps.filter((g) => g.role === 'pharmacist')).toEqual([]);
    }
    expect(repo.listAudit().at(-1)).toMatchObject({ action: '藥師排班', detail: expect.stringContaining('助理') });
  });

  it('助理排班 re-plans assistants only; pharmacist rows stay', () => {
    const { deps, repo, clock } = setup();
    autoSchedule(deps, owner, undefined, FAST);
    const pharmacists = rows(repo, 'pharmacist');
    clock.advanceDays(0.01);
    autoSchedule(deps, owner, undefined, FAST, 'assistant');
    expect(rows(repo, 'pharmacist')).toEqual(pharmacists);
    expect(repo.listAudit().at(-1)?.action).toBe('助理排班');
  });

  it('the API takes role (pharmacist / assistant) and refuses anything else; the 店長 may not run it', () => {
    const { call, repo } = setup();
    expect(call(owner.email, 'adminAutoSchedule', { role: 'boss' })).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
    expect(call(manager.email, 'adminAutoSchedule', { role: 'assistant' })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    data(call<DraftView>(owner.email, 'adminAutoSchedule', { role: 'pharmacist' }));
    expect(rows(repo, 'assistant')).toEqual([]);
    expect(rows(repo, 'pharmacist').length).toBeGreaterThan(0);
  });
});
