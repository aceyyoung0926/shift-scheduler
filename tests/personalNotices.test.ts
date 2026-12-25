import { describe, expect, it, vi } from 'vitest';
import { FakeIdentityVerifier, FixedClock, InMemoryRepository, MemoryTokenService, RecordingMailer } from '../src/adapters/memory/InMemoryRepository';
import { handleRequest, type ApiResponse } from '../src/app/api';
import { MANAGER_EMAIL_RULE, OWNER_EMAIL_RULE, type LoginResult } from '../src/app/auth';
import type { Banner } from '../src/app/banners';
import type { Deps } from '../src/app/ports';
import type { LeaveForm, LeaveRequest, PersonalNotice, RosterEntry, Staff } from '../src/domain/types';
import { announcementOf } from '../web/src/announcements';

// What the 店長 / the 主管 did to one person's leave, forms and published shifts shows on that person's home page:
// theirs only, merged, never a draft, never by mail. a3 is the 店長 in person.

const OUT = '2027-01-11'; // published
const DRAFT = '2027-02-22';
const TUE = '2027-01-12';
const WED = '2027-01-13';
const FRI = '2027-01-15';

const person = (id: string): Staff => ({ id, name: id.toUpperCase(), shortName: id[0], role: 'assistant', allowedShifts: ['early', 'late'], email: `${id}@example.com`, startDate: null, endDate: null });
const shift = (staffId: string, date: string, s: 'early' | 'late', periodId = OUT): RosterEntry => ({ periodId, date, shift: s, staffId, source: 'auto' });
const data = <T>(res: ApiResponse): T => {
  if (!res.ok) throw new Error(`${res.error.code}: ${res.error.message}`);
  return res.data as T;
};

function setup(opts: { leaves?: LeaveRequest[]; notices?: PersonalNotice[] } = {}) {
  const clock = new FixedClock('2027-01-11');
  const at = (hhmm: string, day = '2027-01-11') => clock.at(`${day}T${hhmm}:00+08:00`);
  at('09:00');
  const repo = new InMemoryRepository({
    staff: ['a1', 'a2', 'a3', 'a4', 'a5'].map(person),
    periods: [
      { id: OUT, startDate: OUT, endDate: '2027-02-21', status: 'published' },
      { id: DRAFT, startDate: DRAFT, endDate: '2027-04-04', status: 'registering' },
    ],
    roster: [shift('a1', TUE, 'early'), shift('a1', FRI, 'early'), shift('a2', TUE, 'late'), shift('a3', WED, 'early'), shift('a1', '2027-02-23', 'early', DRAFT), shift('a2', '2027-02-23', 'late', DRAFT)],
    leaves: opts.leaves,
    personalNotices: opts.notices,
    rules: { [MANAGER_EMAIL_RULE]: 'boss@example.com', [OWNER_EMAIL_RULE]: 'owner@example.com', '店長本人（Staff id）': 'a3', '寄送 Email 通知': '否' },
  });
  const mailer = new RecordingMailer();
  const deps: Deps = { repo, clock, identity: new FakeIdentityVerifier(), tokens: new MemoryTokenService(), mailer, appUrl: 'https://x/' };
  const tokens = new Map<string, string>();
  const call = (who: string, action: string, params: Record<string, string> = {}) => {
    if (!tokens.has(who)) tokens.set(who, data<LoginResult>(handleRequest(deps, { action: 'login', idToken: `${who}@example.com` })).token);
    return handleRequest(deps, { action, token: tokens.get(who)!, ...params });
  };
  const does = <T>(who: string, action: string, params: Record<string, string> = {}) => data<T>(call(who, action, params));
  const told = (who: string) => data<Banner[]>(call(who, 'banners')).filter((b) => b.kind === 'personal');
  const texts = (who: string) => told(who).map((b) => b.text);
  const edit = (who: string, date: string, s: string, from: string, to: string, periodId = OUT) => does(who, 'adminEditRoster', { periodId, date, shift: s, from, to });
  return { repo, at, call, does, told, texts, edit, mailer };
}

describe('已公佈的班表', () => {
  it('tells who was swapped out and who came in, and nobody else', () => {
    const s = setup();
    s.edit('boss', TUE, 'early', 'a1', 'a4');
    expect(s.texts('a1')).toEqual(['店長 1/11 改了你的班表：1/12（二）早班換下，這天沒有班']);
    expect(s.texts('a4')).toEqual(['店長 1/11 改了你的班表：1/12（二）換上早班']);
    expect(['a2', 'boss', 'owner'].map(s.texts)).toEqual([[], [], []]);
    expect(s.told('a1')[0].opens).toBeNull();
    expect(s.mailer.sent).toEqual([]);
  });

  it('a batch, and more changes the same day, stay one message with the end result of each day', () => {
    const s = setup();
    s.does('owner', 'adminApplyRosterChanges', { periodId: OUT, ops: JSON.stringify([{ date: TUE, shift: 'early', from: 'a1' }, { date: TUE, shift: 'late', to: 'a1' }, { date: FRI, shift: 'early', from: 'a1' }]) });
    expect(s.texts('a1')).toEqual(['主管 1/11 改了你的班表：1/12（二）早班 → 晚班；1/15（五）早班換下，這天沒有班']);
    s.at('14:00');
    s.does('owner', 'adminApplyRosterChanges', { periodId: OUT, ops: JSON.stringify([{ date: FRI, shift: 'late', to: 'a1' }]) });
    expect(s.texts('a1')).toEqual(['主管 1/11 改了你的班表：1/12（二）早班 → 晚班；1/15（五）早班 → 晚班']);
  });

  it('a slip put right within minutes is not told; hours later it is', () => {
    const s = setup();
    s.edit('boss', TUE, 'early', 'a1', '');
    s.at('09:05');
    s.edit('boss', TUE, 'early', '', 'a1');
    expect(s.texts('a1')).toEqual([]);
    s.at('15:00');
    s.edit('boss', FRI, 'early', 'a1', '');
    s.at('17:00');
    s.edit('boss', FRI, 'early', '', 'a1');
    expect(s.texts('a1')).toEqual(['店長 1/11 改了你的班表：1/15（五）改過又改回早班']);
  });

  it('a draft tells nobody, and nothing of it is even written down', () => {
    const s = setup();
    const write = vi.spyOn(s.repo, 'addPersonalNotices');
    s.edit('boss', '2027-02-23', 'early', 'a1', 'a4', DRAFT);
    s.does('owner', 'adminApplyRosterChanges', { periodId: DRAFT, ops: JSON.stringify([{ date: '2027-02-23', shift: 'late', from: 'a2' }]) });
    s.does('owner', 'adminRestoreRoster', { periodId: DRAFT });
    expect(write).not.toHaveBeenCalled();
    expect(['a1', 'a2', 'a4'].flatMap(s.texts)).toEqual([]);
  });

  it('a period taken back to a draft hides what was said about its shifts', () => {
    const s = setup();
    s.edit('boss', TUE, 'early', 'a1', 'a4');
    s.repo.savePeriod({ id: OUT, startDate: OUT, endDate: '2027-02-21', status: 'scheduling' });
    expect(s.texts('a4')).toEqual([]);
  });

  it('days before 員工可見班表起日 stay hidden', () => {
    const s = setup();
    s.repo.setRule('員工可見班表起日', '2027-01-14');
    s.edit('boss', TUE, 'early', 'a1', 'a4');
    expect(s.texts('a4')).toEqual([]);
  });
});

describe('休假登記', () => {
  it('代登記, 代取消 and a changed kind; one 店長 action of several days is one message', () => {
    const s = setup();
    s.does('boss', 'adminRegisterLeaves', { periodId: DRAFT, staffId: 'a1', dates: '2027-03-02,2027-03-01', type: 'special' });
    expect(s.texts('a1')).toEqual(['店長 1/11 改了你的休假登記：3/1（一）登記特休；3/2（二）登記特休']);
    expect(s.told('a1')[0].opens).toBe('leave');
    s.at('16:00');
    const id = s.repo.listLeaves('2027-03-01', '2027-03-01')[0].id;
    s.does('boss', 'adminCancelLeaves', { periodId: DRAFT, leaveIds: id });
    s.does('boss', 'adminSetPreLeave', { periodId: DRAFT, staffId: 'a1', date: '2027-03-02', mark: 'annual' });
    expect(s.texts('a1')).toEqual(['店長 1/11 改了你的休假登記：3/1（一）登記後又取消；3/2（二）登記年假']);
    s.at('10:00', '2027-01-12');
    s.does('owner', 'adminSetPreLeave', { periodId: DRAFT, staffId: 'a1', date: '2027-03-02', mark: 'lateOnly' });
    expect(s.texts('a1')[0]).toBe('主管 1/12 改了你的休假登記：3/2（二）年假 → 休早班');
    expect(s.texts('a2')).toEqual([]);
  });

  it('退回休假 is told; 核准 and what people do themselves are not', () => {
    const s = setup({
      leaves: ['2027-03-01', '2027-03-02'].map((date, i): LeaveRequest => ({ id: `w${i}`, periodId: DRAFT, staffId: 'a1', date, type: 'special', status: 'pending', submittedAt: '2027-01-10T00:00:00Z', cancelledAt: null })),
    });
    s.does('boss', 'adminRejectLeaves', { periodId: DRAFT, leaveIds: 'w0' });
    s.does('boss', 'adminApproveLeaves', { periodId: DRAFT, leaveIds: 'w1' });
    expect(s.texts('a1')).toEqual(['店長 1/11 改了你的休假登記：3/1（一）退回特休申請']);
    // The 店長's own day, by the 店長: no message to oneself. By the 主管: told.
    s.does('boss', 'adminRegisterLeaves', { periodId: DRAFT, staffId: 'a3', dates: '2027-03-01', type: 'special' });
    expect(s.texts('boss')).toEqual([]);
    s.does('owner', 'adminRegisterLeaves', { periodId: DRAFT, staffId: 'a3', dates: '2027-03-02', type: 'special' });
    expect(s.texts('boss')).toEqual(['主管 1/11 改了你的休假登記：3/2（二）登記特休']);
  });
});

describe('補排年假 of a draft', () => {
  const annual = (id: string, periodId: string, date: string, auto: boolean): LeaveRequest => ({ id, periodId, staffId: 'a1', date, type: 'annual', status: 'approved', submittedAt: '2027-01-10T00:00:00Z', cancelledAt: null, ...(auto ? { auto } : {}) });

  it('代取消 or another mark in its place tells nobody, and nothing is written down', () => {
    const days = ['2027-03-01', '2027-03-02', '2027-03-03', '2027-03-04'];
    const s = setup({ leaves: days.map((d, i) => annual(`f${i}`, DRAFT, d, true)) });
    const write = vi.spyOn(s.repo, 'addPersonalNotices');
    s.does('owner', 'adminCancelLeaves', { periodId: DRAFT, leaveIds: 'f0' });
    s.does('owner', 'adminSetPreLeave', { periodId: DRAFT, staffId: 'a1', date: days[1], mark: '' });
    s.does('boss', 'adminSetPreLeave', { periodId: DRAFT, staffId: 'a1', date: days[2], mark: 'special' });
    s.does('boss', 'adminSetPreLeave', { periodId: DRAFT, staffId: 'a1', date: days[3], mark: 'lateOnly' });
    const active = s.repo.listLeaves(days[0], days[3]).filter((l) => l.status === 'approved');
    expect(active.map((l) => [l.date, l.type])).toEqual([[days[2], 'special']]);
    expect(write).not.toHaveBeenCalled();
    expect(s.texts('a1')).toEqual([]);
    // A 代登記 afterwards is a registration like any other.
    s.does('boss', 'adminRegisterLeaves', { periodId: DRAFT, staffId: 'a1', dates: days[0], type: 'special' });
    expect(s.texts('a1')).toEqual(['店長 1/11 改了你的休假登記：3/1（一）登記特休']);
  });

  it('in one batch, only the 年假 somebody registered is told', () => {
    const s = setup({ leaves: [annual('f0', DRAFT, '2027-03-01', true), annual('r0', DRAFT, '2027-03-02', false)] });
    s.does('owner', 'adminCancelLeaves', { periodId: DRAFT, leaveIds: 'f0,r0' });
    expect(s.texts('a1')).toEqual(['主管 1/11 改了你的休假登記：3/2（二）取消年假']);
  });

  it('once the period is published it is told', () => {
    const s = setup({ leaves: [annual('f0', OUT, '2027-01-19', true)] });
    s.does('owner', 'adminCancelLeaves', { periodId: OUT, leaveIds: 'f0' });
    expect(s.texts('a1')).toEqual(['主管 1/11 改了你的休假登記：1/19（二）取消年假']);
  });
});

describe('請假單', () => {
  it('駁回: with the reason, to the applicant only', () => {
    const s = setup();
    const f = s.does<LeaveForm>('a1', 'submitLeaveForm', { kind: 'personal', dates: TUE, reason: '辦事' });
    s.does('boss', 'reviewLeaveForm', { formId: f.id, decision: 'reject', note: '人手不足' });
    expect(s.texts('a1')).toEqual(['店長 1/11 駁回你的請假單：1/12 事假 1 天，原因：人手不足']);
    expect(s.told('a1')[0].opens).toBe('leaveForms');
    expect(['a2', 'a4'].flatMap(s.texts)).toEqual([]);
    expect(JSON.stringify(s.repo.listPersonalNotices('a1'))).not.toContain('人手不足'); // not copied out of the form
  });

  it('代填 and 取消請假 tell the applicant and the 代理人, each their own side', () => {
    const s = setup();
    const f = s.does<LeaveForm>('owner', 'adminFileLeaveForm', { staffId: 'a1', kind: 'sick', dates: TUE, substitutes: `${TUE}:a4` });
    expect(s.texts('a1')).toEqual(['主管 1/11 代填了你的請假單：1/12 病假 1 天']);
    expect(s.texts('a4')).toEqual(['主管 1/11 改了你的班表：1/12（二）換上早班']);
    s.at('15:00');
    s.does('boss', 'adminCancelLeaveForm', { formId: f.id, note: '改期' });
    expect(s.texts('a1')[0]).toBe('店長 1/11 取消你的請假：1/12 病假 1 天，原因：改期，班表改回 1/12 早班');
    expect(s.texts('a4')).toContain('店長 1/11 改了你的班表：1/12（二）早班換下，這天沒有班');
  });

  it('核准 tells the 代理人, not the applicant', () => {
    const s = setup();
    const f = s.does<LeaveForm>('a1', 'submitLeaveForm', { kind: 'personal', dates: TUE, substitutes: `${TUE}:a4` });
    s.does('boss', 'reviewLeaveForm', { formId: f.id, decision: 'approve' });
    expect(s.texts('a1')).toEqual([]);
    expect(s.texts('a4')).toHaveLength(1);
  });
});

describe('the messages themselves', () => {
  it('two weeks, at most 10 days written out, and the same text = the same announcement', () => {
    const many = Array.from({ length: 13 }, (_, i): PersonalNotice => ({ at: `2027-01-11T00:0${i % 10}:00.000Z`, staffId: 'a1', kind: 'shift', date: `2027-01-${12 + i}`, from: '早班', to: '', by: 'manager', formId: '' }));
    const s = setup({ notices: [...many, { ...many[0], at: '2026-12-20T00:00:00.000Z', by: 'owner' }] });
    const [b, ...rest] = s.told('a1');
    expect(rest).toEqual([]);
    expect(b.text.endsWith('；還有 3 天也有改')).toBe(true);
    expect(announcementOf(b)).toEqual(announcementOf(s.told('a1')[0]));
  });

  it('a notice that cannot be written does not undo the change; reading costs one tab, and none for the 主管', () => {
    const s = setup();
    const quiet = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    s.repo.addPersonalNotices = () => { throw new Error('sheet'); };
    s.edit('boss', TUE, 'early', 'a1', 'a4');
    expect(s.repo.listRoster(TUE, TUE).map((e) => e.staffId).sort()).toEqual(['a2', 'a4']);
    quiet.mockRestore();
    const read = vi.spyOn(s.repo, 'listPersonalNotices');
    s.told('owner');
    expect(read).not.toHaveBeenCalled();
    s.told('a1');
    expect(read).toHaveBeenCalledTimes(1);
  });
});
