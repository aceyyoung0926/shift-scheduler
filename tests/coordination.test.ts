import { describe, expect, it } from 'vitest';
import { FakeIdentityVerifier, FixedClock, InMemoryRepository, MemoryTokenService, RecordingMailer } from '../src/adapters/memory/InMemoryRepository';
import { handleRequest, type ApiResponse } from '../src/app/api';
import { MANAGER_EMAIL_RULE, OWNER_EMAIL_RULE, type LoginResult } from '../src/app/auth';
import { publishDueRosters } from '../src/app/autoPublish';
import type { Banner } from '../src/app/banners';
import { settleCoordinations, type CoordinationResult, type CoordinationView } from '../src/app/coordination';
import type { RegistrationView } from '../src/app/leave';
import type { LeaveOverview } from '../src/app/leaveAdmin';
import type { Deps } from '../src/app/ports';
import { coordinationHours, loadRules } from '../src/app/rules';
import type { LeaveRequest, Staff } from '../src/domain/types';
import { announcementOf, needsAction } from '../web/src/announcements';
import { askedHtml, escalatedHtml, mineHtml, ongoingOn, requestHtml } from '../web/src/coordinationHtml';
import { isWriteAction } from '../web/src/offline';
import { hiding } from './hiding';

// Next period 2027-01-11 .. 2027-02-21; registration 12/7 12:00 – 12/21 12:00. Weekday caps: 1 藥師, 2 助理.
const WED = '2027-01-13';
const THU = '2027-01-14';
const NOW = '2026-12-08T09:00:00+08:00';
const CLOSE = '2026-12-21T12:00:00+08:00';

const person = (id: string, role: Staff['role'], more: Partial<Staff> = {}): Staff => ({
  id, name: id.toUpperCase(), shortName: id[0], role, allowedShifts: ['early', 'late'], email: `${id}@example.com`, startDate: null, endDate: null, ...more,
});

function setup(o: { rules?: Record<string, string>; leaves?: LeaveRequest[] } = {}) {
  const clock = new FixedClock('2026-12-08');
  clock.at(NOW);
  const repo = new InMemoryRepository({
    staff: [
      person('p1', 'pharmacist'), person('p2', 'pharmacist'),
      ...['a1', 'a2', 'a3', 'a4', 'a5'].map((id) => person(id, 'assistant')),
      person('x1', 'assistant', { rostered: false }),
    ],
    periods: [
      { id: '2026-11-30', startDate: '2026-11-30', endDate: '2027-01-10', status: 'published' },
      { id: '2027-01-11', startDate: '2027-01-11', endDate: '2027-02-21', status: 'registering' },
    ],
    roster: [],
    leaves: o.leaves,
    rules: { [MANAGER_EMAIL_RULE]: 'boss@example.com', [OWNER_EMAIL_RULE]: 'owner@example.com', '店長本人（Staff id）': 'p1', ...o.rules },
  });
  const deps: Deps = { repo, clock, identity: new FakeIdentityVerifier(), tokens: new MemoryTokenService(), mailer: new RecordingMailer(), appUrl: 'https://example.com/' };
  const tokens = new Map<string, string>();
  const call = (who: string, action: string, params: Record<string, string> = {}): ApiResponse => {
    if (!tokens.has(who)) {
      const res = handleRequest(deps, { action: 'login', idToken: `${who}@example.com` });
      tokens.set(who, (res as { data: LoginResult }).data.token);
    }
    return handleRequest(deps, { action, token: tokens.get(who)!, ...params });
  };
  const data = <T>(res: ApiResponse): T => {
    if (!res.ok) throw new Error(`${res.error.code} ${res.error.message}`);
    return res.data as T;
  };
  const register = (who: string, date = WED, type = 'designated') => data<LeaveRequest>(call(who, 'registerLeave', { date, type }));
  const ask = (who: string, date = WED, more: Record<string, string> = {}) => call(who, 'requestCoordination', { date, ...more });
  const view = (who: string) => data<RegistrationView>(call(who, 'registration')).coordination as CoordinationView;
  const answer = (who: string, value: string, id = repo.listCoordinations().slice(-1)[0].id) => call(who, 'answerCoordination', { coordinationId: id, answer: value });
  const decide = (who: string, decision: string, id = repo.listCoordinations().slice(-1)[0].id) => call(who, 'adminDecideCoordination', { coordinationId: id, decision });
  const escalated = (who = 'boss') => data<LeaveOverview>(call(who, 'adminLeaveOverview')).coordination!;
  const banners = (who: string) => data<Banner[]>(call(who, 'banners')).map((b) => b.text).filter((t) => t.includes('協調'));
  const off = (date = WED) => repo.listLeaves(date, date).filter((l) => ['active', 'pending', 'approved'].includes(l.status)).map((l) => l.staffId).sort();
  const actions = () => repo.listAudit().map((a) => a.action);
  /** a1 and a2 hold Wednesday's two places. */
  const full = () => (register('a1'), register('a2'));
  return { deps, repo, clock, call, data, register, ask, view, answer, decide, escalated, banners, off, actions, full };
}
const code = (res: ApiResponse) => (res.ok ? 'OK' : res.error.code);
const result = (res: ApiResponse) => (res as { data: CoordinationResult }).data;

describe('發協調需求', () => {
  it('asks every colleague of the role who holds a place, and nobody else', () => {
    const { ask, full, register, view, repo, actions } = setup();
    full();
    register('p1');
    expect(result(ask('a3', WED, { message: '  拜託了  ' }))).toEqual({ status: 'asking', asked: 2, unreached: [] });
    expect(repo.listCoordinations()[0]).toMatchObject({ staffId: 'a3', message: '拜託了', asks: [{ staffId: 'a1', answer: 'waiting' }, { staffId: 'a2', answer: 'waiting' }] });
    expect(view('a1').asked).toHaveLength(1);
    expect(view('p1').asked).toEqual([]);
    expect(view('a4').asked).toEqual([]);
    expect(actions().slice(-1)).toEqual(['協調：發出需求']);
  });

  it('shows the asked colleague a name, a day, the kind of leave and the words, nothing else', () => {
    const { ask, full, view } = setup();
    full();
    ask('a3', WED, { type: 'special', message: 'hi' });
    expect(Object.keys(view('a1').asked[0]).sort()).toEqual(['date', 'expiresAt', 'free', 'id', 'message', 'name', 'type']);
    expect(view('a1').asked[0].type).toBe('special');
  });

  it('hides from the asked a kind that rosters hide, but not from the applicant', () => {
    const { ask, full, view } = setup();
    full();
    ask('a3', WED, { type: 'special' });
    hiding('special', () => {
      expect(view('a1').asked[0].type).toBeNull();
      expect(JSON.stringify(view('a1').asked)).not.toContain('special');
      expect(view('a3').mine[0].type).toBe('special');
    });
  });

  it('is refused while places are left, on an own leave day, outside the window, twice for a day, and for an account that is never stopped', () => {
    const { ask, full, clock } = setup();
    expect(code(ask('a3'))).toBe('INVALID_INPUT');
    full();
    expect(code(ask('a1'))).toBe('ALREADY');
    expect(code(ask('x1'))).toBe('INVALID_INPUT');
    expect(code(ask('a3', '2027-03-01'))).toBe('INVALID_DATE');
    expect(code(ask('owner'))).toBe('FORBIDDEN');
    expect(code(ask('a3'))).toBe('OK');
    expect(code(ask('a3'))).toBe('ALREADY');
    clock.at(CLOSE);
    expect(code(ask('a4'))).toBe('CLOSED');
  });

  it('two people may ask for the same day', () => {
    const { ask, full, view } = setup();
    full();
    ask('a3');
    ask('a4');
    expect(view('a1').asked.map((c) => c.name)).toEqual(['A3', 'A4']);
  });

  it('goes straight to the 店長 when only 自動分配年假 holds the places', () => {
    const auto: LeaveRequest = { id: 'auto', periodId: '2027-01-11', staffId: 'p2', date: WED, type: 'annual', status: 'approved', submittedAt: '2026-12-01T00:00:00Z', cancelledAt: null, auto: true };
    const { ask, view, escalated, actions } = setup({ leaves: [auto] });
    expect(result(ask('p1'))).toEqual({ status: 'escalated', asked: 0, unreached: [] });
    expect(view('p2').asked).toEqual([]);
    expect(escalated('owner')).toMatchObject([{ staffId: 'p1', reason: '沒有可以詢問的同事', taken: 1, cap: 1 }]);
    expect(actions().slice(-2)).toEqual(['協調：發出需求', '協調：轉店長／主管']);
  });

  it('never stores a message the Sheet would read as a formula', () => {
    const { ask, full, repo } = setup();
    full();
    ask('a3', WED, { message: ' ==IMPORTXML("x")' + 'z'.repeat(200) });
    expect(repo.listCoordinations()[0].message).toMatch(/^IMPORTXML/);
    expect(repo.listCoordinations()[0].message).toHaveLength(100);
  });
});

describe('一位同事同意', () => {
  it('takes that leave away, registers the applicant and ends the other questions', () => {
    const { ask, full, answer, off, view, repo, actions, banners } = setup();
    full();
    ask('a3');
    expect(result(answer('a2', 'agree'))).toEqual({ status: 'agreed', leaveStatus: 'active' });
    expect(off()).toEqual(['a1', 'a3']);
    expect(repo.listCoordinations()[0]).toMatchObject({ status: 'agreed', asks: [{ answer: 'closed' }, { answer: 'agreed' }] });
    expect(view('a1').asked).toEqual([]);
    expect(code(answer('a1', 'agree'))).toBe('CLOSED');
    expect(off()).toEqual(['a1', 'a3']);
    expect(actions().slice(-3)).toEqual(['協調：讓出休假', '協調：登記休假', '協調：同意']);
    expect(banners('a3')).toEqual(['1/13 休假協調：有同事同意，已幫你登記']);
  });

  it('keeps the approval rules: 特休 and days past the period cap stay pending', () => {
    const { ask, full, answer, banners, register } = setup({ rules: { '每期指定休假上限': '1' } });
    full();
    ask('a3', WED, { type: 'special' });
    expect(result(answer('a1', 'agree')).leaveStatus).toBe('pending');
    expect(banners('a3')).toEqual(['1/13 休假協調：有同事同意，已幫你登記，還要店長核准']);
    register('a4', THU);
    ask('a4');
    expect(result(answer('a2', 'agree')).leaveStatus).toBe('pending');
  });

  it('two applicants, one holder: the place is given once', () => {
    const { ask, register, answer, off, repo } = setup();
    register('p2');
    register('a1');
    register('a2');
    ask('a3');
    ask('a4');
    const [first, second] = repo.listCoordinations();
    expect(code(answer('a1', 'agree', first.id))).toBe('OK');
    expect(code(answer('a1', 'agree', second.id))).toBe('CLOSED'); // a1 has no leave left to give
    expect(off()).toEqual(['a2', 'a3', 'p2']);
    expect(code(answer('a2', 'agree', second.id))).toBe('OK');
    expect(off()).toEqual(['a3', 'a4', 'p2']);
  });

  it('a place that came free is not given away by swapping: nobody loses a day for nothing', () => {
    const { ask, register, call, answer, off, view, banners } = setup();
    const mine = register('a1');
    register('a2');
    ask('a3');
    call('a1', 'cancelLeave', { leaveId: mine.id });
    expect(view('a3').mine[0]).toMatchObject({ status: 'asking', free: true, waiting: 1 });
    expect(banners('a3')).toEqual(['1/13 休假協調：現在有空名額，可以直接登記']);
    expect(code(answer('a2', 'agree'))).toBe('INVALID_INPUT');
    expect(off()).toEqual(['a2']); // and it is not taken automatically
    register('a4'); // first come, first served
    expect(code(answer('a2', 'agree'))).toBe('OK');
    expect(off()).toEqual(['a3', 'a4']);
  });

  it('works on a day the 店長 filled past its cap: one for one', () => {
    const { ask, full, call, answer, off } = setup();
    full();
    call('boss', 'adminRegisterLeaves', { staffId: 'a5', dates: WED });
    expect(result(ask('a3')).asked).toBe(3);
    expect(code(answer('a5', 'agree'))).toBe('OK');
    expect(off()).toEqual(['a1', 'a2', 'a3']);
  });
});

describe('沒有人同意', () => {
  it('goes to the 店長 / 主管 only after everyone refused', () => {
    const { ask, full, answer, escalated, banners, view, actions } = setup();
    full();
    ask('a3');
    expect(result(answer('a1', 'refuse')).status).toBe('asking');
    expect(escalated()).toEqual([]);
    expect(view('a3').mine[0]).toMatchObject({ asked: 2, refused: 1, waiting: 1 });
    expect(result(answer('a2', 'refuse')).status).toBe('escalated');
    expect(actions().slice(-2)).toEqual(['協調：不同意', '協調：轉店長／主管']);
    expect(escalated()).toMatchObject([{ name: 'A3', reason: '同事都不同意', taken: 2, cap: 2 }]);
    expect(banners('boss')).toEqual(['有 1 筆協調不成待處理']);
    expect(banners('owner')).toEqual(['有 1 筆協調不成待處理']);
    expect(banners('a3')).toEqual(['1/13 休假協調：同事都不同意，已轉給店長／主管處理']);
  });

  it.each(['boss', 'owner'])('%s approves: registered past the cap and approved', (who) => {
    const { ask, full, answer, decide, off, repo, banners } = setup();
    full();
    ask('a3');
    expect(code(decide(who, 'approve'))).toBe('INVALID_INPUT'); // still asking
    answer('a1', 'refuse');
    answer('a2', 'refuse');
    expect(result(decide(who, 'approve'))).toEqual({ status: 'approved', leaveStatus: 'approved' });
    expect(off()).toEqual(['a1', 'a2', 'a3']);
    expect(repo.listAudit().slice(-2).map((a) => a.action)).toEqual(['店長代登記', '協調：店長／主管同意']);
    expect(code(decide('owner', 'decline'))).toBe('CLOSED'); // one decision counts
    expect(banners('a3')).toEqual(['1/13 休假協調：店長／主管同意，已幫你登記']);
  });

  it('declined: nothing is registered; the result shows for three days', () => {
    const { ask, full, answer, decide, off, banners, clock } = setup();
    full();
    ask('a3');
    answer('a1', 'refuse');
    answer('a2', 'refuse');
    expect(result(decide('boss', 'decline')).status).toBe('declined');
    expect(off()).toEqual(['a1', 'a2']);
    expect(banners('a3')).toEqual(['1/13 休假協調：店長／主管不同意，沒有登記']);
    clock.advanceDays(4);
    expect(banners('a3')).toEqual([]);
  });

  it('no answer within the time counts as no: 24 hours by default, Rules may change it', () => {
    const { ask, full, clock, answer, escalated, banners } = setup();
    full();
    ask('a3');
    answer('a1', 'refuse');
    clock.at('2026-12-09T08:59:59+08:00');
    expect(banners('a2')).toEqual(['有 1 筆協調需求等你回覆']);
    expect(escalated()).toEqual([]);
    clock.at('2026-12-09T09:00:00+08:00');
    expect(banners('a2')).toEqual([]);
    expect(code(answer('a2', 'agree'))).toBe('CLOSED');
    expect(escalated()[0].answers).toEqual([{ name: 'A1', answer: 'refused' }, { name: 'A2', answer: 'expired' }]);

    const short = setup({ rules: { '協調回覆時限（小時）': '2' } });
    short.full();
    short.ask('a3');
    expect(short.repo.listCoordinations()[0].expiresAt).toBe('2026-12-08T03:00:00Z');
    for (const bad of ['', '0', '-3', '一天']) expect(coordinationHours(loadRules(setup({ rules: { '協調回覆時限（小時）': bad } }).repo))).toBe(24);
  });

  it('the end of registration comes first when it is nearer; the 店長 may still approve after it', () => {
    const { ask, full, clock, answer, escalated, decide, off, view } = setup();
    full();
    clock.at('2026-12-21T09:00:00+08:00');
    ask('a3');
    clock.at(CLOSE);
    expect(code(answer('a1', 'agree'))).toBe('CLOSED');
    expect(view('a3').mine[0]).toMatchObject({ status: 'escalated', free: false });
    expect(escalated()).toHaveLength(1);
    expect(code(decide('boss', 'approve'))).toBe('OK');
    expect(off()).toEqual(['a1', 'a2', 'a3']);
  });

  it('a colleague who gave up the day meanwhile is not waited for', () => {
    const { ask, register, call, answer, escalated } = setup();
    const mine = register('a1');
    register('a2');
    ask('a3');
    call('a1', 'cancelLeave', { leaveId: mine.id });
    register('a4');
    expect(code(answer('a1', 'agree'))).toBe('CLOSED');
    expect(result(answer('a2', 'refuse')).status).toBe('escalated'); // a4 was never asked
    expect(escalated()[0].answers.map((a) => a.answer)).toEqual(['gone', 'refused']);
  });

  it("the 店長 does not decide the 店長本人's own request", () => {
    const { ask, register, answer, decide, escalated } = setup();
    register('p2');
    ask('boss');
    answer('p2', 'refuse');
    expect(escalated('boss')).toEqual([]);
    expect(code(decide('boss', 'approve'))).toBe('FORBIDDEN');
    expect(code(decide('owner', 'approve'))).toBe('OK');
  });
});

describe('權限', () => {
  it('only an asked colleague answers, once; only the applicant withdraws; only 店長 / 主管 decide', () => {
    const { ask, full, answer, call, decide, repo } = setup();
    full();
    ask('a3');
    const { id } = repo.listCoordinations()[0];
    for (const who of ['a3', 'a4', 'p1']) expect(code(answer(who, 'agree'))).toBe('FORBIDDEN');
    expect(code(answer('owner', 'agree'))).toBe('FORBIDDEN');
    expect(code(call('a1', 'withdrawCoordination', { coordinationId: id }))).toBe('FORBIDDEN');
    expect(code(decide('a1', 'approve'))).toBe('FORBIDDEN');
    expect(code(answer('a1', 'maybe'))).toBe('INVALID_INPUT');
    expect(code(answer('a1', 'refuse'))).toBe('OK');
    expect(code(answer('a1', 'agree'))).toBe('ALREADY');
    expect(code(answer('a1', 'agree', 'nope'))).toBe('NOT_FOUND');
  });

  it('變身: works as the acted-as person, both names in the AuditLog', () => {
    const { ask, full, call, repo } = setup();
    full();
    ask('a3');
    const { id } = repo.listCoordinations()[0];
    expect(code(call('owner', 'answerCoordination', { actAs: 'a4', coordinationId: id, answer: 'agree' }))).toBe('FORBIDDEN');
    expect(code(call('owner', 'answerCoordination', { actAs: 'a1', coordinationId: id, answer: 'agree' }))).toBe('OK');
    expect(repo.listAudit().slice(-1)[0]).toMatchObject({ actor: 'owner@example.com 模擬 a1@example.com', action: '協調：同意' });
    expect(code(call('boss', 'answerCoordination', { actAs: 'a1', coordinationId: id, answer: 'agree' }))).toBe('FORBIDDEN');
  });
});

describe('撤回與結束', () => {
  it('withdrawing ends it, also after it went to the 店長; the day can be asked for again', () => {
    const { ask, full, answer, call, repo, view, escalated } = setup();
    full();
    ask('a3');
    const [{ id }] = repo.listCoordinations();
    expect(code(call('a3', 'withdrawCoordination', { coordinationId: id }))).toBe('OK');
    expect(view('a1').asked).toEqual([]);
    expect(view('a3').mine).toEqual([]);
    expect(code(answer('a1', 'agree', id))).toBe('CLOSED');
    expect(code(ask('a3'))).toBe('OK');
    answer('a1', 'refuse');
    answer('a2', 'refuse');
    const again = repo.listCoordinations()[1].id;
    expect(again).not.toBe(id);
    expect(code(call('a3', 'withdrawCoordination', { coordinationId: again }))).toBe('OK');
    expect(escalated()).toEqual([]);
  });

  it('ends when the applicant takes a free place, and stays ended when they cancel it', () => {
    const { ask, register, call, clock, view, repo } = setup();
    const mine = register('a1');
    register('a2');
    ask('a3');
    call('a1', 'cancelLeave', { leaveId: mine.id });
    clock.at('2026-12-08T10:00:00+08:00');
    const own = register('a3');
    expect(view('a2').asked).toEqual([]);
    call('a3', 'cancelLeave', { leaveId: own.id });
    expect(view('a2').asked).toEqual([]);
    expect(repo.listCoordinations()[0].status).toBe('asking'); // worked out when read, stored by the trigger
  });

  it('the trigger stores what time changed, with an AuditLog row, once', () => {
    const { ask, full, clock, deps, repo, actions } = setup();
    full();
    ask('a3');
    expect(settleCoordinations(deps)).toBe(0);
    clock.at('2026-12-09T10:00:00+08:00');
    expect(settleCoordinations(deps)).toBe(1);
    expect(repo.listCoordinations()[0]).toMatchObject({ status: 'escalated', reason: 'expired' });
    expect(repo.listAudit().slice(-1)[0]).toMatchObject({ actor: '系統（額滿協調）', action: '協調：轉店長／主管', target: `a3 ${WED}` });
    expect(settleCoordinations(deps)).toBe(0);
    expect(actions().filter((a) => a === '協調：轉店長／主管')).toHaveLength(1);
  });

  it('an open request does not stop the automatic publishing, which ends it', () => {
    const { ask, full, clock, deps, repo, decide, escalated, banners, off } = setup();
    full();
    ask('a3');
    repo.replacePeriodRoster('2027-01-11', [{ periodId: '2027-01-11', date: '2027-01-12', shift: 'early', staffId: 'a3', source: 'auto' }]);
    clock.at('2026-12-28T12:00:00+08:00');
    expect(publishDueRosters(deps).published).toEqual(['2027-01-11']);
    expect(escalated()).toEqual([]);
    expect(code(decide('boss', 'approve'))).toBe('CLOSED');
    expect(off()).toEqual(['a1', 'a2']);
    expect(settleCoordinations(deps)).toBe(1);
    expect(repo.listCoordinations()[0]).toMatchObject({ status: 'ended', reason: 'published' });
    expect(banners('a3')).toEqual(['1/13 休假協調：班表已公佈，需求已結束，沒有登記']);
  });

  it('tells the 店長 when the draft roster has the applicant working that day', () => {
    const { ask, full, answer, repo, escalated } = setup();
    full();
    ask('a3');
    answer('a1', 'refuse');
    answer('a2', 'refuse');
    expect(escalated()[0].onRoster).toBe(false);
    repo.replacePeriodRoster('2027-01-11', [{ periodId: '2027-01-11', date: WED, shift: 'early', staffId: 'a3', source: 'auto' }]);
    expect(escalated()[0].onRoster).toBe(true);
  });
});

describe('the pages', () => {
  const asked = { id: 'C1', date: WED, name: '小<鹿', message: '拜託"了', expiresAt: '2026-12-09T01:00:00Z', free: false };
  const mine = { id: 'C2', date: WED, type: 'designated' as const, status: 'asking' as const, reason: null, expiresAt: '2026-12-09T01:00:00Z', asked: 2, refused: 1, waiting: 1, unreached: [], free: false };

  it('agreeing takes a second tap that says the own leave is cancelled', () => {
    const view = { hours: 24, mine: [], asked: [asked] };
    const first = askedHtml(view, '', false);
    expect(first).toContain('data-co-confirm="agree:C1"');
    expect(first).not.toContain('data-co-agree');
    expect(first).not.toContain('小<鹿');
    const second = askedHtml(view, 'agree:C1', false);
    expect(second).toContain('data-co-agree="C1"');
    expect(second).toContain('你 1/13（三）的休假會取消');
    expect(askedHtml({ ...view, asked: [{ ...asked, free: true }] }, '', false)).not.toContain('data-co-confirm');
  });

  it('names the kind of leave; without one (hidden, older server) the request reads as before', () => {
    const html = (type?: 'special' | null) => askedHtml({ hours: 24, mine: [], asked: [{ ...asked, type }] }, '', false);
    expect(html('special')).toContain('假別：<small class="kind lv-special">特休</small>');
    for (const none of [html(null), html(undefined), askedHtml({ hours: 24, mine: [], asked: [asked] }, '', false)]) {
      expect(none).toContain('休假，但這天已額滿');
      expect(none).toContain('data-co-confirm="agree:C1"');
      expect(none).not.toMatch(/假別|undefined|null/);
    }
  });

  it('an older server (no field) shows nothing new', () => {
    expect([askedHtml(undefined, '', false), mineHtml(undefined, false), escalatedHtml(undefined, '', false)]).toEqual(['', '', '']);
    expect(ongoingOn(undefined, WED)).toBeUndefined();
  });

  it('a full day offers the request once, and only for a whole-day kind', () => {
    const { full, call, data } = setup();
    full();
    const day = () => data<RegistrationView>(call('a3', 'registration')).days.find((d) => d.date === WED)!;
    const view = { hours: 24, mine: [], asked: [] };
    expect(requestHtml(day(), view, 'designated', '"x', false)).toContain('data-co-request="2027-01-13"');
    expect(requestHtml(day(), view, 'special', '', false)).toContain('同事會看到你的名字、日期、假別和下面這句話');
    expect(requestHtml(day(), view, null, '', false)).not.toContain('data-co-request');
    expect(requestHtml(day(), { ...view, mine: [mine] }, 'designated', '', false)).toContain('你已經發出協調需求');
  });

  it('the reminders count as something to do, a result does not; all three writes need the network', () => {
    const waiting: Banner = { kind: 'pending', text: '有 2 筆協調需求等你回覆', opens: 'leave' };
    expect(needsAction(waiting)).toBe(true);
    expect(announcementOf(waiting).n).toBe(2);
    expect(needsAction({ kind: 'coordination', text: '1/13 休假協調：有同事同意，已幫你登記', opens: 'leave' })).toBe(false);
    for (const a of ['requestCoordination', 'answerCoordination', 'withdrawCoordination', 'adminDecideCoordination']) expect(isWriteAction(a)).toBe(true);
  });
});
