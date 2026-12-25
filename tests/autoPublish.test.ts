import { describe, expect, it, vi } from 'vitest';
import { FakeIdentityVerifier, FixedClock, InMemoryRepository, MemoryTokenService, RecordingMailer } from '../src/adapters/memory/InMemoryRepository';
import { noteNextDue, publishDueRosters, runIfNoted, type DueNote } from '../src/app/autoPublish';
import { MANAGER_EMAIL_RULE, OWNER_EMAIL_RULE, type Viewer } from '../src/app/auth';
import { getBanners } from '../src/app/banners';
import { getWeekRoster } from '../src/app/getWeekRoster';
import { runSchedule } from '../src/app/notify';
import type { AuditEntry, Deps } from '../src/app/ports';
import { defaultRequirementRows } from '../src/app/requirements';
import { buildSchedulerInput, getDraft, publishRoster } from '../src/app/rosterAdmin';
import { BLOCKED_ACTION, SYSTEM_ACTOR, rolesNotPlannedSince } from '../src/app/rosterAudit';
import { addDays } from '../src/domain/dates';
import type { LeaveRequest, RosterEntry, ShiftCode, ShiftUnavailability, Staff } from '../src/domain/types';
import { AUTO_PUBLISH_EFFECT, NO_ROSTER, autoPublishCheck } from '../src/scheduler/autoPublishCheck';
import { Announcements, needsAction } from '../web/src/announcements';
import { publishStatusText, rosterNotes } from '../web/src/autoPublishNote';

// The live timetable: 登記 day 14–28, 預定公佈 day 29, 13:00.
// 1/11 期: closes 12/28 13:00, due 12/29 13:00. 2/22 期: closes 2/8 13:00, due 2/9 13:00.
const CUR = '2026-11-30';
const NEXT = '2027-01-11';
const AFTER = '2027-02-22';
const DUE = '2026-12-29T13:00:00+08:00';

const person = (id: string, role: Staff['role']): Staff => ({
  id, name: id.toUpperCase(), shortName: id, role, allowedShifts: ['early', 'late'], email: `${id}@example.com`, startDate: null, endDate: null,
});
const STAFF = [person('p1', 'pharmacist'), person('p2', 'pharmacist'), person('a1', 'assistant'), person('a2', 'assistant')];
const cell = (periodId: string, date: string, shift: 'early' | 'late', staffId: string): RosterEntry => ({ periodId, date, shift, staffId, source: 'auto', modifiedAt: null, originalStaffId: null });
/** p1 + a1 early, p2 + a2 late, every day (breaks week / streak limits on purpose: those only remind). */
const fullRoster = (periodId: string): RosterEntry[] =>
  Array.from({ length: 42 }, (_, i) => addDays(periodId, i)).flatMap((d) => [cell(periodId, d, 'early', 'p1'), cell(periodId, d, 'early', 'a1'), cell(periodId, d, 'late', 'p2'), cell(periodId, d, 'late', 'a2')]);
const leave = (staffId: string, date: string, status: LeaveRequest['status'] = 'active', type: LeaveRequest['type'] = 'designated'): LeaveRequest => ({
  id: `${staffId}-${date}`, periodId: NEXT, staffId, date, type, status, submittedAt: '2026-12-15T04:00:00Z', cancelledAt: null,
});
const off = (staffId: string, date: string, shift: ShiftCode): ShiftUnavailability => ({ periodId: NEXT, staffId, date, shift });
const owner: Viewer = { email: 'owner@example.com', staffId: null, name: '主管', isAdmin: true, isOwner: true };
const colleague: Viewer = { email: 'a1@example.com', staffId: 'a1', name: 'A1', isAdmin: false, isOwner: false };

function setup(o: { rules?: Record<string, string>; roster?: RosterEntry[]; leaves?: LeaveRequest[]; marks?: ShiftUnavailability[]; staff?: Staff[]; at?: string; audit?: AuditEntry[] } = {}) {
  const clock = new FixedClock('2026-12-29');
  clock.at(o.at ?? DUE);
  const repo = new InMemoryRepository({
    staff: o.staff ?? STAFF,
    periods: [
      { id: CUR, startDate: CUR, endDate: '2027-01-10', status: 'published' },
      { id: NEXT, startDate: NEXT, endDate: '2027-02-21', status: 'scheduling' },
    ],
    roster: o.roster ?? fullRoster(NEXT),
    leaves: o.leaves ?? [],
    unavailability: o.marks ?? [],
    requirements: defaultRequirementRows().map((r) => ({ ...r, min: 1, ideal: 1 })),
    audit: o.audit ?? [],
    rules: {
      [MANAGER_EMAIL_RULE]: 'boss@example.com', [OWNER_EMAIL_RULE]: owner.email, '寄送 Email 通知': '否',
      '登記開放（期別第幾天）': '14', '登記截止（期別第幾天）': '28', '預定公佈（期別第幾天）': '29', '登記開放時間': '13:00', ...o.rules,
    },
  });
  const mailer = new RecordingMailer();
  const deps: Deps = { repo, clock, identity: new FakeIdentityVerifier(), tokens: new MemoryTokenService(), mailer, appUrl: 'https://example.com/' };
  const period = (id = NEXT) => repo.listPeriods().find((p) => p.id === id);
  return { deps, repo, clock, mailer, period };
}
const publishes = (repo: InMemoryRepository) => repo.listAudit().filter((a) => a.action === '發佈班表');

describe('publishDueRosters', () => {
  it('does nothing before the time, publishes at the time', () => {
    const { deps, clock, period, repo } = setup({ at: '2026-12-29T12:59:59+08:00' });
    expect(publishDueRosters(deps)).toEqual({ published: [], blocked: [] });
    expect(period()?.status).toBe('scheduling');
    expect(repo.listAudit()).toEqual([]);
    clock.at(DUE);
    expect(publishDueRosters(deps).published).toEqual([NEXT]);
    expect(period()).toMatchObject({ status: 'published', publishedAt: '2026-12-29T05:00:00Z' });
  });

  it('with the live timetable, no 10-minute run from 12/24 to 12/29 12:50 publishes or writes anything', () => {
    const { deps, clock, repo, period } = setup();
    for (let t = Date.parse('2026-12-24T17:00:00+08:00'); t < Date.parse(DUE); t += 600_000) {
      clock.at(new Date(t).toISOString());
      expect(publishDueRosters(deps)).toEqual({ published: [], blocked: [] });
    }
    expect(period()?.status).toBe('scheduling');
    expect(repo.listAudit()).toEqual([]);
  });

  it('leaves the same data as the 主管 pressing 發佈; only the audit says it was the system', () => {
    const a = setup();
    const b = setup();
    for (const s of [a, b]) s.repo.addRosterSnapshot({ periodId: NEXT, at: '2026-12-28T06:00:00.000Z', action: '藥師排班', actor: owner.email, roster: [], notes: [] }, 10);
    publishRoster(a.deps, owner, NEXT);
    publishDueRosters(b.deps);
    expect(b.repo.listPeriods()).toEqual(a.repo.listPeriods());
    expect(b.repo.listRoster(NEXT, '2027-02-21')).toEqual(a.repo.listRoster(NEXT, '2027-02-21'));
    expect(b.repo.listRosterSnapshots(NEXT)).toEqual([]);
    expect(b.repo.listNoticeKeys()).toEqual(a.repo.listNoticeKeys());
    expect(b.mailer.sent).toEqual([]); // 寄送 Email 通知 = 否
    const [manual] = publishes(a.repo);
    const [auto] = publishes(b.repo);
    expect(auto).toEqual({ ...manual, actor: SYSTEM_ACTOR, detail: `系統自動公佈（預定 12/29（二）13:00）；${manual.detail}` });
  });

  it('runs again (and the 10-minute run after it) without a second publishing', () => {
    const { deps, repo, clock, period, mailer } = setup();
    publishDueRosters(deps);
    const first = period()?.publishedAt;
    clock.at('2026-12-29T13:10:00+08:00');
    expect(publishDueRosters(deps)).toEqual({ published: [], blocked: [] });
    runSchedule(deps, mailer, { appUrl: 'x' });
    expect(publishes(repo)).toHaveLength(1);
    expect(period()?.publishedAt).toBe(first);
  });

  it('a second trigger that already saw it due finds it published inside the lock', () => {
    const { deps, repo } = setup();
    const real = repo.runExclusive.bind(repo);
    vi.spyOn(repo, 'runExclusive').mockImplementationOnce((fn) => {
      publishRoster(deps, owner, NEXT); // the 主管 was a moment faster
      return real(fn);
    });
    expect(publishDueRosters(deps)).toEqual({ published: [], blocked: [] });
    expect(publishes(repo).map((a) => a.actor)).toEqual([owner.email]);
  });

  it('does nothing when the 主管 published earlier', () => {
    const { deps, repo, clock, period } = setup({ at: '2026-12-28T15:00:00+08:00' });
    publishRoster(deps, owner, NEXT);
    clock.at(DUE);
    expect(publishDueRosters(deps)).toEqual({ published: [], blocked: [] });
    expect(period()?.publishedAt).toBe('2026-12-28T07:00:00Z');
    expect(publishes(repo)).toHaveLength(1);
  });

  it('never a second time, even if the status is put back by hand; an old manual test run does not count', () => {
    const { deps, repo, period } = setup({ audit: [{ at: '2026-12-01T00:00:00Z', actor: owner.email, action: '發佈班表', target: NEXT, detail: '' }] });
    expect(publishDueRosters(deps).published).toEqual([NEXT]);
    repo.savePeriod({ ...period()!, status: 'scheduling', publishedAt: null });
    expect(publishDueRosters(deps).published).toEqual([]);
    expect(getDraft(deps, owner, NEXT).autoPublish?.done).toBe(true);
  });

  it.each(['否', '關', 'no'])('is off when 到時自動公佈 = %s', (v) => {
    const { deps, period, repo } = setup({ rules: { '到時自動公佈': v } });
    expect(publishDueRosters(deps)).toEqual({ published: [], blocked: [] });
    expect(period()?.status).toBe('scheduling');
    expect(repo.listAudit()).toEqual([]);
  });

  it('is on when the row is missing or blank', () => {
    expect(publishDueRosters(setup({ rules: { '到時自動公佈': '' } }).deps).published).toEqual([NEXT]);
  });

  it('publishes only the period whose time has come: the next one waits for 2/9 13:00', () => {
    const { deps, clock, period, repo } = setup({ roster: [...fullRoster(NEXT), ...fullRoster(AFTER)] });
    repo.savePeriod({ id: AFTER, startDate: AFTER, endDate: '2027-04-04', status: 'scheduling' });
    expect(publishDueRosters(deps).published).toEqual([NEXT]);
    expect(period(AFTER)?.status).toBe('scheduling');
    clock.at('2027-02-09T12:59:00+08:00');
    expect(publishDueRosters(deps).published).toEqual([]);
    clock.at('2027-02-09T13:01:00+08:00');
    expect(publishDueRosters(deps).published).toEqual([AFTER]);
  });

  it('never publishes a period that has begun, nor while registration is still open', () => {
    expect(publishDueRosters(setup({ at: '2027-01-11T00:00:00+08:00' }).deps).published).toEqual([]);
    expect(publishDueRosters(setup({ rules: { '登記截止（期別第幾天）': '31' } }).deps).published).toEqual([]);
  });

  it('stops for someone on registered leave, says so once, and publishes on the run after it is repaired', () => {
    const { deps, repo, clock, period } = setup({ leaves: [leave('a1', '2027-01-16')] });
    const reason = 'A1 1/16（六）早班：這天已登記指定休假';
    expect(publishDueRosters(deps)).toEqual({ published: [], blocked: [{ periodId: NEXT, reasons: [reason] }] });
    const lock = vi.spyOn(repo, 'runExclusive');
    clock.at('2026-12-29T13:10:00+08:00');
    expect(publishDueRosters(deps).blocked).toHaveLength(1);
    expect(lock).not.toHaveBeenCalled(); // same reason: no write, no lock
    expect(repo.listAudit().filter((a) => a.action === BLOCKED_ACTION)).toEqual([{ at: '2026-12-29T05:00:00Z', actor: SYSTEM_ACTOR, action: BLOCKED_ACTION, target: NEXT, detail: reason }]);
    expect(period()?.status).toBe('scheduling');
    repo.replacePeriodRoster(NEXT, fullRoster(NEXT).filter((e) => !(e.staffId === 'a1' && e.date === '2027-01-16')));
    clock.at('2026-12-30T09:00:00+08:00');
    expect(publishDueRosters(deps).published).toEqual([NEXT]);
  });

  it('stops for 休早班 on 早班, says so once, and publishes on the run after the person moved to 晚班', () => {
    const { deps, repo, clock, period } = setup({ marks: [off('a1', '2027-01-16', 'early')] });
    const reason = 'A1 1/16（六）早班：這天已登記休早班';
    expect(publishDueRosters(deps)).toEqual({ published: [], blocked: [{ periodId: NEXT, reasons: [reason] }] });
    clock.at('2026-12-29T13:10:00+08:00');
    expect(publishDueRosters(deps).blocked).toHaveLength(1);
    expect(repo.listAudit().filter((a) => a.action === BLOCKED_ACTION).map((a) => a.detail)).toEqual([reason]);
    expect(period()?.status).toBe('scheduling');
    repo.replacePeriodRoster(NEXT, fullRoster(NEXT).map((e) => (e.staffId === 'a1' && e.date === '2027-01-16' ? { ...e, shift: 'late' } : e)));
    clock.at('2026-12-29T13:20:00+08:00');
    expect(publishDueRosters(deps).published).toEqual([NEXT]);
  });

  it.each([{ leaves: [leave('a1', '2027-01-16')] }, { marks: [off('a1', '2027-01-16', 'early')] }])('the 主管 may still publish a stopped roster by hand', (o) => {
    const { deps, period } = setup(o);
    publishDueRosters(deps);
    publishRoster(deps, owner, NEXT);
    expect(period()?.status).toBe('published');
  });

  it('never publishes an empty roster, also without a Periods row', () => {
    const { deps, period } = setup({ roster: [] });
    expect(publishDueRosters(deps).blocked).toEqual([{ periodId: NEXT, reasons: [NO_ROSTER] }]);
    expect(period()?.status).toBe('scheduling');
  });
});

describe('the every-minute note', () => {
  const memo = (): DueNote & { v: string | null } => ({ v: null, get() { return this.v; }, set(x) { this.v = x; }, clear() { this.v = null; } });

  it('is written only shortly before the time, and followed at the time', () => {
    const { deps, clock } = setup({ at: '2026-12-29T12:30:00+08:00' });
    const note = memo();
    noteNextDue(deps, note);
    expect(note.v).toBeNull();
    clock.at('2026-12-29T12:50:00+08:00');
    noteNextDue(deps, note);
    expect(note.v).toBe(String(Date.parse(DUE)));
    const run = vi.fn();
    expect(runIfNoted(note, Date.parse(DUE) - 1, run)).toBe(false);
    expect(runIfNoted(note, Date.parse(DUE) + 20_000, run)).toBe(true);
    expect(runIfNoted(note, Date.parse(DUE) + 80_000, run)).toBe(false);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('stays after a failure until the next 10-minute run, and is not written when switched off', () => {
    const { deps, clock } = setup({ at: '2026-12-29T12:50:00+08:00' });
    const note = memo();
    noteNextDue(deps, note);
    expect(() => runIfNoted(note, Date.parse(DUE), () => { throw new Error('lock'); })).toThrow('lock');
    expect(note.v).not.toBeNull();
    clock.at('2026-12-29T13:05:00+08:00');
    noteNextDue(deps, note);
    expect(note.v).toBeNull();
    const off = setup({ at: '2026-12-29T12:50:00+08:00', rules: { '到時自動公佈': '否' } });
    noteNextDue(off.deps, note);
    expect(note.v).toBeNull();
  });
});

describe('autoPublishCheck', () => {
  const check = (o: Parameters<typeof setup>[0], patch: (i: ReturnType<typeof buildSchedulerInput>) => void = () => undefined) => {
    const { deps, repo, period } = setup(o);
    const input = buildSchedulerInput(deps, period()!);
    patch(input);
    return autoPublishCheck(input, repo.listRoster(NEXT, '2027-02-21'));
  };

  it('only registered leave and a shift marked off stop it', () => {
    expect(Object.entries(AUTO_PUBLISH_EFFECT).filter(([, e]) => e === 'block').map(([r]) => r)).toEqual(['onLeave', 'shiftUnavailable']);
  });

  it.each([['designated', '指定休假'], ['special', '特休'], ['annual', '年假']] as const)('%s leave stops it, named with person and day', (type, name) => {
    expect(check({ leaves: [leave('p2', '2027-01-20', 'approved', type)] }).reasons).toEqual([`P2 1/20（三）晚班：這天已登記${name}`]);
  });

  it('leave waiting for approval, rejected or cancelled does not (as in 測試排班)', () => {
    for (const s of ['pending', 'rejected', 'cancelled'] as const) expect(check({ leaves: [leave('p2', '2027-01-20', s, 'special')] }).reasons).toEqual([]);
  });

  it('a shift without a 藥師 and the week / streak rules only remind', () => {
    const c = check({ roster: fullRoster(NEXT).filter((e) => !(e.staffId === 'p1' && e.date === '2027-01-20')) });
    expect(c.reasons).toEqual([]);
    expect(c.noPharmacist).toEqual([{ date: '2027-01-20', shift: 'early' }]);
    expect(c.otherViolations).toBeGreaterThan(0);
    expect(c.gaps).toBe(1);
  });

  // a1 works every 早班, a2 every 晚班.
  it.each([
    ['休早班', 'early', 'a1', '早班', ['A1 1/20（三）早班：這天已登記休早班']],
    ['休早班', 'early', 'a2', '晚班', []],
    ['休晚班', 'late', 'a1', '早班', []],
    ['休晚班', 'late', 'a2', '晚班', ['A2 1/20（三）晚班：這天已登記休晚班']],
  ] as const)('%s (%s): %s on %s', (_name, shift, id, _on, reasons) => {
    const c = check({ marks: [off(id, '2027-01-20', shift)] });
    expect(c.reasons).toEqual(reasons);
    expect(c.otherViolations).toBe(check({}).otherViolations); // never counted a second time as a reminder
  });

  it('whole-day leave and a mark on the same day are one line', () => {
    expect(check({ leaves: [leave('a1', '2027-01-20')], marks: [off('a1', '2027-01-20', 'early')] }).reasons).toEqual(['A1 1/20（三）早班：這天已登記指定休假']);
  });

  it('a mark of another period, or of someone who left before the period or takes no part, does not stop it', () => {
    const mark = off('a1', '2027-01-20', 'early');
    expect(check({ marks: [{ ...mark, periodId: AFTER }] }).reasons).toEqual([]);
    const a1 = (p: Partial<Staff>) => STAFF.map((s) => (s.id === 'a1' ? { ...s, ...p } : s));
    expect(check({ marks: [mark], staff: a1({ endDate: '2026-12-31' }) }).reasons).toEqual([]);
    const s = setup({ marks: [mark], staff: a1({ rostered: false }) });
    expect(publishDueRosters(s.deps).published).toEqual([NEXT]);
  });

  it('a signed-up 加班 shift outranks the mark, as in 測試排班', () => {
    const date = '2027-01-20';
    const c = check({ marks: [off('a1', date, 'early')] }, (i) => {
      i.specialDays = [{ date, kind: 'overtime', note: '', overtimeQuota: 1 }];
      i.overtime = [{ date, shift: 'early', staffId: 'a1' }];
    });
    expect(c.reasons).toEqual([]);
  });

  it('an empty roster has its own reason', () => {
    expect(check({ roster: [] }).reasons).toEqual([NO_ROSTER]);
  });
});

describe('截止後重新排班', () => {
  const at = (hhmm: string) => `2026-12-28T${hhmm}:00Z`;
  const row = (action: string, time: string, detail = ''): AuditEntry => ({ at: time, actor: 'x', action, target: NEXT, detail });
  const close = Date.parse(at('05:00'));

  it('asks for each role until it was planned after 截止; a run taken back does not count', () => {
    expect(rolesNotPlannedSince([row('藥師排班', at('04:59')), row('助理排班', at('04:59'))], close)).toEqual(['pharmacist', 'assistant']);
    const p = row('藥師排班', at('06:00'));
    expect(rolesNotPlannedSince([p], close)).toEqual(['assistant']);
    expect(rolesNotPlannedSince([row('自動排班', at('06:00'))], close)).toEqual([]);
    expect(rolesNotPlannedSince([p, row('退回上一個版本', at('06:05'), '退回到 2026-12-28T06:00:00.000Z「藥師排班」之前（10 格）')], close)).toEqual(['pharmacist', 'assistant']);
  });
});

describe('what people read', () => {
  const page = (s: ReturnType<typeof setup>) => {
    const v = getDraft(s.deps, owner, NEXT);
    return { status: publishStatusText(v, s.clock.now()), html: rosterNotes(v, s.clock.now(), true).slice(1).map((n) => n.html).join(''), v };
  };

  it('排班 page: the time before it, and a reminder to plan again after 截止', () => {
    const p = page(setup({ at: '2026-12-28T14:00:00+08:00' }));
    expect(p.status).toContain('排班中・12/29（二）13:00 自動公佈。');
    expect(p.html).toContain('登記截止後還沒有重新排班（藥師、助理）');
    expect(p.html).not.toContain('不會自動公佈');
    expect(page(setup({ at: '2026-12-28T12:00:00+08:00' })).html).not.toContain('重新排班');
  });

  it('排班 page: who and which day would stop / stopped it', () => {
    const leaves = [leave('a1', '2027-01-16')];
    expect(page(setup({ at: '2026-12-28T14:00:00+08:00', leaves })).html).toContain('照目前的班表，12/29（二）13:00 不會自動公佈');
    const p = page(setup({ at: '2026-12-29T13:05:00+08:00', leaves }));
    expect(p.html).toContain('沒有自動公佈（原定 12/29（二）13:00）');
    expect(p.html).toContain('A1 1/16（六）早班：這天已登記指定休假');
    expect(page(setup({ at: '2026-12-29T13:05:00+08:00', roster: [] })).html).toContain(NO_ROSTER);
  });

  it('排班 page and home: 休晚班 on 晚班 is named among what stops it, not among the reminders', () => {
    const s = setup({ at: '2026-12-28T14:00:00+08:00', marks: [off('a2', '2027-01-16', 'late')] });
    const line = 'A2 1/16（六）晚班：這天已登記休晚班';
    const find = (kind: string) => rosterNotes(getDraft(s.deps, owner, NEXT), s.clock.now(), true).find((n) => n.kind === kind);
    expect(find('willBlock')).toMatchObject({ todo: true, parts: [{ id: line }] });
    expect(find('willBlock')?.html).toContain(line);
    expect(find('reminder')?.html ?? '').not.toContain('休晚班');
    s.clock.at('2026-12-29T13:05:00+08:00');
    expect(find('blocked')?.html).toContain(line);
    expect(getBanners(s.deps, owner).find((b) => b.kind === 'confirming')?.text).toContain(`沒有自動公佈：${line}`);
  });

  it('排班 page: the missing 藥師 is still named after publishing', () => {
    const s = setup({ roster: fullRoster(NEXT).filter((e) => !(e.staffId === 'p1' && e.date === '2027-01-20')) });
    publishDueRosters(s.deps);
    expect(s.period()?.status).toBe('published');
    expect(page(s).html).toContain('沒有藥師：1/20（三）早班');
  });

  it('排班 page: switched off, and an older server', () => {
    const p = page(setup({ rules: { '到時自動公佈': '否' }, leaves: [leave('a1', '2027-01-16')] }));
    expect(p.status).toContain('預定公佈 12/29（二）13:00，要由主管按「發佈」（自動公佈已關閉）');
    expect(p.html).not.toContain('沒有自動公佈');
    const old = { ...p.v, autoPublish: undefined };
    expect(publishStatusText(old, 0)).toContain('預定公佈 12/29（二）13:00。');
    expect(rosterNotes(old, 0, true).map((n) => n.kind)).toEqual(['status']);
  });

  /** The notes as the page hands them over; `at` moves the clock first. */
  const notesAt = (s: ReturnType<typeof setup>, at?: string, canSchedule = true) => {
    if (at) s.clock.at(at);
    return rosterNotes(getDraft(s.deps, owner, NEXT), s.clock.now(), canSchedule);
  };
  const kinds = (notes: ReturnType<typeof notesAt>, only: (n: (typeof notes)[number]) => unknown = () => true) => notes.filter(only).map((n) => n.kind);

  it('the owner\'s screenshot (2026-12-25): status, 提醒 and 登記中 are notes; another day without 藥師 brings the 提醒 back', () => {
    const without = (...dates: string[]) => fullRoster(NEXT).filter((e) => !(e.staffId === 'p1' && dates.includes(e.date)));
    const before = notesAt(setup({ at: '2026-12-25T14:00:00+08:00', roster: without('2027-02-06') }));
    expect(kinds(before)).toEqual(['status', 'reminder', 'registering']);
    expect(kinds(before, (n) => n.todo)).toEqual([]);
    const a = new Announcements(() => null);
    a.setOwner('x|');
    a.setNotes('p', before);
    a.markAllSeen();
    a.settle();
    expect(a.notesInFull()).toEqual([]);
    a.setNotes('p', notesAt(setup({ at: '2026-12-25T15:00:00+08:00', roster: without('2027-02-05', '2027-02-06') })));
    expect(a.notesInFull().map((n) => n.kind)).toEqual(['reminder']);
  });

  it('says what colleagues really see before the publishing (since #138)', () => {
    expect(notesAt(setup({ at: '2026-12-25T14:00:00+08:00' }))[0].html).toContain('發佈前同事只看得到日曆和已登記的預排休，看不到班表。');
  });

  it('what somebody has to do is marked: blocked, not planned again, waiting leave, 發佈 by hand once due', () => {
    const leaves = [leave('a1', '2027-01-16')];
    const todo = (n: { todo?: boolean }) => n.todo;
    const s = setup({ at: '2026-12-28T14:00:00+08:00', leaves });
    expect(kinds(notesAt(s), todo)).toEqual(['willBlock', 'notReplanned']);
    expect(kinds(notesAt(s, '2026-12-29T13:05:00+08:00'), todo)).toEqual(['blocked', 'notReplanned']);
    const draft = { ...getDraft(s.deps, owner, NEXT), pendingLeaves: 2 };
    expect(rosterNotes(draft, s.clock.now(), true).find((n) => n.kind === 'pendingLeaves')).toMatchObject({ todo: true, parts: [{ n: 2 }] });
    const off = setup({ at: '2026-12-29T12:00:00+08:00', rules: { '到時自動公佈': '否' } });
    expect(kinds(notesAt(off), todo)).not.toContain('status');
    expect(kinds(notesAt(off, '2026-12-29T13:05:00+08:00'), todo)).toContain('status');
  });

  it('the 店長 reads who plans and publishes, the 主管 does not', () => {
    const s = setup({ at: '2026-12-25T14:00:00+08:00' });
    expect(kinds(notesAt(s, undefined, false))).toContain('role');
    expect(kinds(notesAt(s))).not.toContain('role');
  });

  it('home banner and week note, before and after the time', () => {
    const s = setup({ at: '2026-12-28T14:00:00+08:00', leaves: [leave('a1', '2027-01-16')] });
    const text = (v: Viewer) => getBanners(s.deps, v).find((b) => b.kind === 'confirming')?.text;
    const week = () => getWeekRoster(s.deps, { week: NEXT, me: 'a1' }).notice;
    expect(text(owner)).toBe('下期（1/11 起）班表尚未發佈，12/29（二）13:00 自動公佈；截止後還沒有重新排班');
    expect(getBanners(s.deps, owner).filter(needsAction)).toHaveLength(1); // marked on every page, as on the 排班 page
    expect(text(colleague)).toBe('下期（1/11 起）班表確認中，預計 12/29（二）13:00 公佈');
    expect(week()).toContain('預計 12/29（二）13:00 公佈');
    s.clock.at('2026-12-29T13:05:00+08:00');
    expect(text(owner)).toContain('沒有自動公佈：A1 1/16（六）早班：這天已登記指定休假');
    expect(getBanners(s.deps, owner).filter(needsAction)).toHaveLength(1);
    expect(text(colleague)).toBe('下期（1/11 起）班表確認中，尚未公佈，請稍後再看');
    expect(week()).toContain('尚未公佈');
  });
});
