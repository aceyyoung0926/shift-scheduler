import { describe, expect, it } from 'vitest';
import {
  FakeIdentityVerifier,
  FixedClock,
  InMemoryRepository,
  MemoryTokenService,
} from '../src/adapters/memory/InMemoryRepository';
import { handleRequest, type ApiResponse } from '../src/app/api';
import { MANAGER_EMAIL_RULE, OWNER_EMAIL_RULE, type LoginResult } from '../src/app/auth';
import type { Banner } from '../src/app/banners';
import type { CancelResult, LeaveDay, LeaveFormAdminView, LeaveFormView } from '../src/app/leaveForms';
import type { Deps } from '../src/app/ports';
import type { LeaveForm, RosterEntry, Staff } from '../src/domain/types';
import { formatLeaveDays, parseLeaveDays } from '../src/gas/SheetRepository';

const PERIOD = '2026-11-30';
const TUE = '2026-12-08';
const WED = '2026-12-09';
const THU = '2026-12-10';

const person = (id: string, extra: Partial<Staff> = {}): Staff => ({
  id,
  name: id.toUpperCase(),
  shortName: id[0],
  role: 'assistant',
  allowedShifts: ['early', 'late'],
  email: `${id}@example.com`,
  startDate: null,
  endDate: null,
  ...extra,
});

const shift = (staffId: string, date: string, s: RosterEntry['shift']): RosterEntry => ({
  periodId: PERIOD,
  date,
  shift: s,
  staffId,
  source: 'auto',
});

function setup() {
  const clock = new FixedClock(TUE);
  clock.at(`${TUE}T09:00:00+08:00`);
  const sixDays = ['2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06', '2026-12-07', TUE].map((d) => shift('a6', d, 'late'));
  const repo = new InMemoryRepository({
    // a3 is the 店長 in person (Rules 店長本人).
    staff: [
      person('a1'),
      person('a2'),
      person('a3'),
      person('a4'),
      person('a5', { allowedShifts: ['late'] }),
      person('a6'),
      person('a7'),
      person('p1', { role: 'pharmacist' }),
    ],
    periods: [{ id: PERIOD, startDate: PERIOD, endDate: '2027-01-10', status: 'published' }],
    roster: [
      shift('a1', TUE, 'early'),
      shift('a1', WED, 'early'),
      shift('a1', THU, 'early'),
      shift('a2', WED, 'late'),
      shift('a3', WED, 'early'),
      ...sixDays,
    ],
    leaves: [
      { id: 'l1', periodId: PERIOD, staffId: 'a7', date: WED, type: 'designated', status: 'active', submittedAt: '', cancelledAt: null },
    ],
    rules: {
      [MANAGER_EMAIL_RULE]: 'boss@example.com',
      [OWNER_EMAIL_RULE]: 'owner@example.com',
      '店長本人（Staff id）': 'a3',
    },
  });
  const deps: Deps = { repo, clock, identity: new FakeIdentityVerifier(), tokens: new MemoryTokenService() };
  const tokens = new Map<string, string>();
  const call = (who: string, action: string, params: Record<string, string> = {}) => {
    if (!tokens.has(who)) {
      tokens.set(who, (handleRequest(deps, { action: 'login', idToken: `${who}@example.com` }) as { data: LoginResult }).data.token);
    }
    return handleRequest(deps, { action, token: tokens.get(who)!, ...params });
  };
  const base = { kind: 'sick', dates: WED, proof: 'no' };
  const submit = (who: string, params: Record<string, string> = {}) => data<LeaveForm>(call(who, 'submitLeaveForm', { ...base, ...params }));
  const slot = (date: string, s: RosterEntry['shift']) =>
    repo
      .listRoster(date, date)
      .filter((e) => e.shift === s)
      .map((e) => e.staffId)
      .sort();
  const audits = () => repo.listAudit().map((a) => a.action);
  /** Submitted by `who`, approved by the 店長. */
  const managerApproved = (who: string, params: Record<string, string> = {}) => {
    const f = submit(who, params);
    return data<LeaveForm>(call('boss', 'reviewLeaveForm', { formId: f.id, decision: 'approve' }));
  };
  return { clock, repo, call, submit, slot, audits, managerApproved };
}

function data<T>(res: ApiResponse): T {
  if (!res.ok) throw new Error(`${res.error.code}: ${res.error.message}`);
  return res.data as T;
}

function error(res: ApiResponse): string {
  if (res.ok) throw new Error('expected an error');
  return res.error.message;
}

describe('filling in a 請假單', () => {
  it('lists only qualified 職務代理人, with rule warnings', () => {
    const { call } = setup();
    const day = data<LeaveDay>(call('a1', 'leaveFormDay', { date: WED }));
    expect(day).toMatchObject({ shifts: ['early'], start: '07:30', end: '16:00' });
    // a2, a3 work that day, a5 does no early shifts, a7 is off, p1 is a pharmacist.
    expect(day.candidates.map((c) => c.staffId)).toEqual(['a4', 'a6']);
    expect(day.candidates.find((c) => c.staffId === 'a4')!.warnings).toEqual([]);
    // a6 has worked six days in a row.
    expect(day.candidates.find((c) => c.staffId === 'a6')!.warnings.length).toBeGreaterThan(0);
  });

  it('takes whole shifts on several days', () => {
    const { submit, audits } = setup();
    const f = submit('a1', { dates: `${THU},${WED}`, substitutes: `${WED}:a4` });
    expect(f).toMatchObject({ status: 'managerPending', date: WED, dayCount: 2, hours: 0, from: null, overdue: false });
    expect(f.days).toEqual([
      { date: WED, shifts: ['early'], substitute: 'a4' },
      { date: THU, shifts: ['early'], substitute: null },
    ]);
    expect(audits()).toEqual(['請假單送出']);
  });

  it('takes whole hours within the shift, converted to days', () => {
    const { submit, call } = setup();
    expect(submit('a1', { kind: 'personal', from: '12:30', to: '15:30' })).toMatchObject({ hours: 3, dayCount: 0.375, from: '12:30', to: '15:30' });
    expect(error(call('a1', 'submitLeaveForm', { kind: 'personal', dates: THU, from: '12:00', to: '13:30', proof: 'no' }))).toMatch('1 小時');
    expect(error(call('a1', 'submitLeaveForm', { kind: 'personal', dates: THU, from: '06:30', to: '08:30', proof: 'no' }))).toMatch('班內');
    expect(error(call('a1', 'submitLeaveForm', { kind: 'personal', dates: THU, from: '07:30', to: '16:00', proof: 'no' }))).toMatch('1 小時');
  });

  it('refuses 特休 by the hour, days off, a second form the same day, and unqualified stand-ins', () => {
    const { submit, call } = setup();
    expect(error(call('a1', 'submitLeaveForm', { kind: 'special', dates: WED, from: '08:30', to: '10:30', proof: 'no' }))).toMatch('特休只能整班');
    expect(error(call('a1', 'submitLeaveForm', { kind: 'sick', dates: '2026-12-11', proof: 'no' }))).toMatch('沒有排班');
    expect(error(call('a1', 'submitLeaveForm', { kind: 'sick', dates: WED, substitutes: `${WED}:p1`, proof: 'no' }))).toMatch('不能代理');
    submit('a1');
    expect(error(call('a1', 'submitLeaveForm', { kind: 'personal', dates: `${WED},${THU}`, proof: 'no' }))).toMatch('已經有一張請假單');
    expect(error(call('a1', 'submitLeaveForm', { kind: 'other', dates: THU, proof: 'no' }))).toMatch('說明原因');
  });

  it('marks a form sent long after the leave started', () => {
    const { submit, clock } = setup();
    clock.at(`${WED}T09:00:00+08:00`);
    expect(submit('a1').overdue).toBe(false);
    clock.at(`2026-12-11T09:00:00+08:00`);
    expect(submit('a1', { dates: THU }).overdue).toBe(true);
  });
});

describe('the 店長 decides', () => {
  it('approval hands the slot to the 職務代理人, marked manual, and sends the form on to the 主管', () => {
    const { submit, call, repo, slot, audits } = setup();
    const f = submit('a1', { dates: `${WED},${THU}`, substitutes: `${WED}:a4` });
    const done = data<LeaveForm>(call('boss', 'reviewLeaveForm', { formId: f.id, decision: 'approve' }));
    expect(done).toMatchObject({ status: 'ownerPending', managerApprovedBy: 'boss@example.com' });
    expect(done.rosterChanges.map((c) => [c.date, c.substitute])).toEqual([
      [WED, 'a4'],
      [THU, null],
    ]);
    expect(slot(WED, 'early')).toEqual(['a3', 'a4']);
    expect(repo.listRoster(WED, WED).find((e) => e.staffId === 'a4')).toMatchObject({ source: 'manual', originalStaffId: 'a1' });
    // No stand-in: the slot is simply gone (a gap).
    expect(slot(THU, 'early')).toEqual([]);
    expect(audits()).toEqual(['請假單送出', '請假單核准']);
    const mine = data<LeaveFormView[]>(call('a1', 'myLeaveForms'));
    expect(mine[0]).toMatchObject({ statusLabel: '店長已核准・待主管核准', can: { withdraw: false } });
  });

  it('rejecting leaves the roster alone; returning sends it back for fixing', () => {
    const { submit, call, slot } = setup();
    const f = submit('a1');
    expect(error(call('boss', 'reviewLeaveForm', { formId: f.id, decision: 'return' }))).toMatch('原因');
    data(call('boss', 'reviewLeaveForm', { formId: f.id, decision: 'return', note: '請附代理人' }));
    const banners = data<Banner[]>(call('a1', 'banners'));
    expect(banners.map((b) => b.text)).toContain('有 1 張請假單被退回，請修改後重送');
    const again = data<LeaveForm>(call('a1', 'resubmitLeaveForm', { formId: f.id, kind: 'sick', dates: WED, substitutes: `${WED}:a4`, proof: 'yes' }));
    expect(again).toMatchObject({ status: 'managerPending' });
    data(call('boss', 'reviewLeaveForm', { formId: f.id, decision: 'reject', note: '人手不足' }));
    expect(slot(WED, 'early')).toEqual(['a1', 'a3']);
  });

  it('refuses approval when the 職務代理人 got a shift that day in the meantime', () => {
    const { submit, call } = setup();
    const f = submit('a1', { substitutes: `${WED}:a4` });
    data(call('boss', 'adminEditRoster', { periodId: PERIOD, date: WED, shift: 'late', to: 'a4' }));
    expect(error(call('boss', 'reviewLeaveForm', { formId: f.id, decision: 'approve' }))).toMatch('已經有班');
  });

  it('the 主管 may act on the 店長\'s level too; colleagues may not', () => {
    const { submit, call, slot } = setup();
    submit('a1');
    expect(data<Banner[]>(call('boss', 'banners')).map((b) => b.text)).toContain('有 1 張請假單待審核');
    const view = data<LeaveFormAdminView>(call('owner', 'adminLeaveForms', { month: '2026-12' }));
    expect(view.pending.map((f) => f.can.decide)).toEqual([true]);
    expect(view.staff.length).toBeGreaterThan(0);
    const id = view.pending[0].id;
    expect(error(call('a2', 'reviewLeaveForm', { formId: id, decision: 'approve' }))).toBeTruthy();
    expect(data<LeaveForm>(call('owner', 'reviewLeaveForm', { formId: id, decision: 'approve' }))).toMatchObject({
      status: 'ownerPending',
      managerApprovedBy: 'owner@example.com',
    });
    expect(slot(WED, 'early')).toEqual(['a3']);
    const out = data<CancelResult>(call('owner', 'adminCancelLeaveForm', { formId: id }));
    expect(out.form.status).toBe('voided');
    expect(slot(WED, 'early')).toEqual(['a1', 'a3']);
    const filed = data<LeaveForm>(call('owner', 'adminFileLeaveForm', { staffId: 'a1', kind: 'personal', dates: THU, proof: 'no' }));
    expect(filed).toMatchObject({ proxy: true, status: 'ownerPending' });
    expect(slot(THU, 'early')).toEqual([]);
  });

  it('a 店長代填 form is approved at once and changes the roster', () => {
    const { call, slot } = setup();
    const f = data<LeaveForm>(call('boss', 'adminFileLeaveForm', { staffId: 'a1', kind: 'personal', dates: WED, substitutes: `${WED}:a6`, proof: 'no' }));
    expect(f).toMatchObject({ proxy: true, status: 'ownerPending' });
    expect(slot(WED, 'early')).toEqual(['a3', 'a6']);
  });

  it("the 店長本人's own form skips the 店長 and leaves the roster for the 主管", () => {
    const { submit, call, slot } = setup();
    const f = submit('a3');
    expect(f.status).toBe('ownerPending');
    expect(slot(WED, 'early')).toEqual(['a1', 'a3']);
    expect(error(call('boss', 'reviewLeaveForm', { formId: f.id, decision: 'approve' }))).toMatch('主管');
    expect(data<LeaveForm>(call('a3', 'withdrawLeaveForm', { formId: f.id })).status).toBe('withdrawn');
  });

  it('partial hours never change the roster', () => {
    const { submit, call, slot } = setup();
    const f = submit('a1', { kind: 'personal', from: '13:00', to: '15:00' });
    expect(data<LeaveForm>(call('boss', 'reviewLeaveForm', { formId: f.id, decision: 'approve' })).rosterChanges).toEqual([]);
    expect(slot(WED, 'early')).toEqual(['a1', 'a3']);
  });
});

describe('withdrawing and 取消請假', () => {
  it('the applicant may withdraw only before the 店長 approves', () => {
    const { submit, call } = setup();
    const f = submit('a1');
    const g = submit('a1', { dates: THU });
    expect(data<LeaveForm>(call('a1', 'withdrawLeaveForm', { formId: f.id })).status).toBe('withdrawn');
    data(call('boss', 'reviewLeaveForm', { formId: g.id, decision: 'approve' }));
    expect(error(call('a1', 'withdrawLeaveForm', { formId: g.id }))).toMatch('找店長');
  });

  it('cancelling before the leave starts puts the roster back', () => {
    const { submit, call, slot, repo } = setup();
    const f = submit('a1', { dates: `${WED},${THU}`, substitutes: `${WED}:a4` });
    data(call('boss', 'reviewLeaveForm', { formId: f.id, decision: 'approve' }));
    expect(error(call('a1', 'adminCancelLeaveForm', { formId: f.id }))).toBeTruthy();
    const out = data<CancelResult>(call('boss', 'adminCancelLeaveForm', { formId: f.id, note: '病好了' }));
    expect(out.warnings).toEqual([]);
    expect(out.form.status).toBe('voided');
    expect(slot(WED, 'early')).toEqual(['a1', 'a3']);
    expect(slot(THU, 'early')).toEqual(['a1']);
    expect(repo.listRoster(WED, WED).find((e) => e.staffId === 'a1')).toMatchObject({ source: 'auto' });
  });

  it('a slot changed by hand since is left alone, with a warning', () => {
    const { submit, call, slot, clock } = setup();
    const f = submit('a1', { dates: `${WED},${THU}`, substitutes: `${WED}:a4` });
    data(call('boss', 'reviewLeaveForm', { formId: f.id, decision: 'approve' }));
    clock.at(`${TUE}T10:00:00+08:00`);
    data(call('boss', 'adminEditRoster', { periodId: PERIOD, date: WED, shift: 'early', from: 'a4', to: 'a6' }));
    data(call('boss', 'adminEditRoster', { periodId: PERIOD, date: THU, shift: 'early', to: 'a4' }));
    const out = data<CancelResult>(call('boss', 'adminCancelLeaveForm', { formId: f.id }));
    expect(out.warnings).toHaveLength(2);
    expect(slot(WED, 'early')).toEqual(['a3', 'a6']);
    expect(slot(THU, 'early')).toEqual(['a4']);
  });

  it('refuses once the leave has started', () => {
    const { submit, call, clock } = setup();
    const f = submit('a1');
    data(call('boss', 'reviewLeaveForm', { formId: f.id, decision: 'approve' }));
    clock.at(`${WED}T07:30:00+08:00`);
    expect(error(call('boss', 'adminCancelLeaveForm', { formId: f.id }))).toMatch('已經開始');
    const view = data<LeaveFormAdminView>(call('boss', 'adminLeaveForms', { month: '2026-12' }));
    expect(view.forms[0]).toMatchObject({ cancellable: [], can: { cancel: false } });
  });

  it('splits a form once it has started: the days ahead are taken off (拆單)', () => {
    const { submit, call, clock, slot, repo, audits } = setup();
    const f = submit('a1', { dates: `${WED},${THU}`, substitutes: `${WED}:a4` });
    data(call('boss', 'reviewLeaveForm', { formId: f.id, decision: 'approve' }));
    clock.at(`${WED}T08:00:00+08:00`);
    const view = data<LeaveFormAdminView>(call('boss', 'adminLeaveForms', { month: '2026-12' }));
    expect(view.forms.find((x) => x.id === f.id)!.cancellable).toEqual([THU]);
    expect(error(call('boss', 'adminCancelLeaveForm', { formId: f.id, dates: WED }))).toMatch('已經開始');

    const out = data<CancelResult>(call('boss', 'adminCancelLeaveForm', { formId: f.id, note: '提早回來' }));
    expect(out.form).toMatchObject({ id: f.id, status: 'ownerPending', date: WED, dayCount: 1 });
    expect(out.form.days.map((d) => d.date)).toEqual([WED]);
    expect(out.form.rosterChanges.map((c) => c.date)).toEqual([WED]);
    expect(out.split).toMatchObject({ status: 'voided', splitFrom: f.id, dayCount: 1, note: '提早回來' });
    expect(out.split!.days.map((d) => d.date)).toEqual([THU]);
    // THU back on the roster, WED still with the stand-in.
    expect(slot(THU, 'early')).toEqual(['a1']);
    expect(slot(WED, 'early')).toEqual(['a3', 'a4']);
    expect(repo.listLeaveForms(WED, THU)).toHaveLength(2);
    expect(audits()).toContain('取消請假（拆單）');
  });

  it('takes off chosen days before the leave starts', () => {
    const { submit, call, slot } = setup();
    const f = submit('a1', { dates: `${WED},${THU}` });
    data(call('boss', 'reviewLeaveForm', { formId: f.id, decision: 'approve' }));
    const out = data<CancelResult>(call('boss', 'adminCancelLeaveForm', { formId: f.id, dates: WED }));
    expect(out.form.days.map((d) => d.date)).toEqual([THU]);
    expect(out.form.date).toBe(THU);
    expect(slot(WED, 'early')).toEqual(['a1', 'a3']);
    expect(slot(THU, 'early')).toEqual([]);
    expect(error(call('boss', 'adminCancelLeaveForm', { formId: f.id, dates: '2026-12-11' }))).toMatch('沒有');
  });
});

describe('the 主管 decides (V4)', () => {
  it('approves with the Rules defaults of the type and puts the form on the payroll tab', () => {
    const { managerApproved, call, repo, audits } = setup();
    const f = managerApproved('a1');
    expect(data<Banner[]>(call('owner', 'banners')).map((b) => b.text)).toContain('有 1 張請假單待審核');
    expect(data<Banner[]>(call('boss', 'banners')).map((b) => b.text)).not.toContain('有 1 張請假單待審核');
    const view = data<LeaveFormAdminView>(call('owner', 'adminLeaveForms', { month: '2026-12' }));
    expect(view.pending[0]).toMatchObject({ id: f.id, can: { decide: true }, defaults: { pay: 'half', deductAttendance: true } });
    expect(view.payDefaults!.personal).toEqual({ pay: 'none', deductAttendance: true });
    expect(view.payDefaults!.other).toEqual({ pay: null, deductAttendance: null });
    expect(repo.listLeavePayroll()).toEqual([]);

    const done = data<LeaveForm>(call('owner', 'reviewLeaveForm', { formId: f.id, decision: 'approve' }));
    expect(done).toMatchObject({ status: 'approved', pay: 'half', deductAttendance: true, ownerApprovedBy: 'owner@example.com' });
    expect(done.ownerApprovedAt).toBeTruthy();
    expect(audits()).toContain('請假單主管核准');
    expect(repo.listLeavePayroll()).toEqual([
      {
        formId: f.id, staffId: 'a1', month: '2026-12', kind: 'sick', firstDate: WED, lastDate: WED, from: null, to: null,
        wholeDays: 1, hours: 0, days: 1, pay: 'half', deductAttendance: true, ownerApprovedAt: done.ownerApprovedAt,
      },
    ]);
  });

  it('only the 主管 decides that level; the type, pay and 全勤 may be changed; no 駁回', () => {
    const { managerApproved, call } = setup();
    const f = managerApproved('a1');
    expect(error(call('boss', 'reviewLeaveForm', { formId: f.id, decision: 'approve' }))).toMatch('主管');
    expect(error(call('owner', 'reviewLeaveForm', { formId: f.id, decision: 'reject', note: 'x' }))).toMatch('沒有駁回');
    // 其他 has no default: the 主管 must choose.
    expect(error(call('owner', 'reviewLeaveForm', { formId: f.id, decision: 'approve', kind: 'other' }))).toMatch('請選擇');
    expect(error(call('owner', 'reviewLeaveForm', { formId: f.id, decision: 'approve', pay: 'lots' }))).toMatch('工資');
    const done = data<LeaveForm>(
      call('owner', 'reviewLeaveForm', { formId: f.id, decision: 'approve', kind: 'other', pay: 'none', deduct: 'yes', note: '曠職' }),
    );
    expect(done).toMatchObject({ kind: 'other', pay: 'none', deductAttendance: true, note: '曠職' });
    // 特休 cannot be partial hours.
    const g = managerApproved('a1', { kind: 'personal', dates: THU, from: '08:00', to: '10:00' });
    expect(error(call('owner', 'reviewLeaveForm', { formId: g.id, decision: 'approve', kind: 'special' }))).toMatch('特休');
  });

  it('a form the 主管 returns goes straight back to the 主管; its days stay as the roster has them', () => {
    const { managerApproved, call, slot } = setup();
    const f = managerApproved('a1', { substitutes: `${WED}:a4` });
    data(call('owner', 'reviewLeaveForm', { formId: f.id, decision: 'return', note: '應為事假' }));
    const mine = data<LeaveFormView[]>(call('a1', 'myLeaveForms'));
    expect(mine[0]).toMatchObject({ status: 'returned', returnedBy: 'owner', can: { resubmit: true, withdraw: false } });
    expect(error(call('a1', 'withdrawLeaveForm', { formId: f.id }))).toBeTruthy();
    // The roster still has the stand-in; asking for other days changes nothing.
    const again = data<LeaveForm>(call('a1', 'resubmitLeaveForm', { formId: f.id, kind: 'personal', dates: THU, proof: 'yes', reason: '家裡有事' }));
    expect(again).toMatchObject({ status: 'ownerPending', kind: 'personal', date: WED });
    expect(slot(WED, 'early')).toEqual(['a3', 'a4']);
    expect(data<LeaveForm>(call('owner', 'reviewLeaveForm', { formId: f.id, decision: 'approve' }))).toMatchObject({
      status: 'approved',
      pay: 'none',
    });
  });

  it("the 店長本人's own form changes the roster at the 主管's approval", () => {
    const { submit, call, slot } = setup();
    const f = submit('a3', { kind: 'personal', substitutes: `${WED}:a4` });
    expect(slot(WED, 'early')).toEqual(['a1', 'a3']);
    const done = data<LeaveForm>(call('owner', 'reviewLeaveForm', { formId: f.id, decision: 'approve' }));
    expect(done).toMatchObject({ status: 'approved', managerApprovedAt: null });
    expect(done.rosterChanges.map((c) => c.substitute)).toEqual(['a4']);
    expect(slot(WED, 'early')).toEqual(['a1', 'a4']);
    // 取消請假 puts it back.
    data(call('boss', 'adminCancelLeaveForm', { formId: f.id }));
    expect(slot(WED, 'early')).toEqual(['a1', 'a3']);
  });

  it('the 主管 may change an approved form; 主管最後核准時間 moves', () => {
    const { managerApproved, call, clock, repo, audits } = setup();
    const f = managerApproved('a1');
    const first = data<LeaveForm>(call('owner', 'reviewLeaveForm', { formId: f.id, decision: 'approve' }));
    clock.at(`${TUE}T15:00:00+08:00`);
    expect(error(call('boss', 'changeLeaveForm', { formId: f.id, pay: 'full' }))).toMatch('主管');
    const view = data<LeaveFormAdminView>(call('owner', 'adminLeaveForms', { month: '2026-12' }));
    expect(view.forms.find((x) => x.id === f.id)!.can.edit).toBe(true);
    const changed = data<LeaveForm>(call('owner', 'changeLeaveForm', { formId: f.id, pay: 'full', deduct: 'no' }));
    expect(changed).toMatchObject({ kind: 'sick', pay: 'full', deductAttendance: false });
    expect(changed.ownerApprovedAt! > first.ownerApprovedAt!).toBe(true);
    expect(repo.listLeavePayroll()[0]).toMatchObject({ pay: 'full', deductAttendance: false, ownerApprovedAt: changed.ownerApprovedAt });
    expect(audits()).toContain('請假單主管修改');
  });

  it('the 店長 and the applicant do not see pay and 全勤', () => {
    const { managerApproved, call } = setup();
    const f = managerApproved('a1');
    data(call('owner', 'reviewLeaveForm', { formId: f.id, decision: 'approve' }));
    const boss = data<LeaveFormAdminView>(call('boss', 'adminLeaveForms', { month: '2026-12' }));
    expect(boss.forms[0]).toMatchObject({ status: 'approved', pay: null, deductAttendance: null, ownerApprovedAt: null, defaults: null });
    expect(boss.payDefaults).toBeNull();
    expect(data<LeaveFormView[]>(call('a1', 'myLeaveForms'))[0]).toMatchObject({ pay: null, deductAttendance: null });
  });
});

describe('the LeavePayroll tab', () => {
  it('cuts a form spanning two months, keeps partial hours, and drops cancelled forms', () => {
    const { call, repo, managerApproved } = setup();
    for (const d of ['2026-12-31', '2027-01-01', '2027-01-02']) data(call('boss', 'adminEditRoster', { periodId: PERIOD, date: d, shift: 'early', to: 'a2' }));
    const f = managerApproved('a2', { kind: 'personal', dates: '2026-12-31,2027-01-01,2027-01-02' });
    const g = managerApproved('a1', { kind: 'personal', dates: THU, from: '08:00', to: '11:00' });
    data(call('owner', 'reviewLeaveForm', { formId: f.id, decision: 'approve' }));
    data(call('owner', 'reviewLeaveForm', { formId: g.id, decision: 'approve' }));
    const rows = repo.listLeavePayroll().map((r) => [r.formId, r.month, r.firstDate, r.lastDate, r.wholeDays, r.hours, r.days, r.from, r.pay]);
    expect(rows).toEqual([
      [g.id, '2026-12', THU, THU, 0, 3, 0.375, '08:00', 'none'],
      [f.id, '2026-12', '2026-12-31', '2026-12-31', 1, 0, 1, null, 'none'],
      [f.id, '2027-01', '2027-01-01', '2027-01-02', 2, 0, 2, null, 'none'],
    ]);
    // Taking off 1/2 (拆單) leaves 12/31 and 1/1; cancelling the hours removes that row.
    data(call('boss', 'adminCancelLeaveForm', { formId: f.id, dates: '2027-01-02' }));
    data(call('boss', 'adminCancelLeaveForm', { formId: g.id }));
    expect(repo.listLeavePayroll().map((r) => [r.formId, r.month, r.lastDate, r.days])).toEqual([
      [f.id, '2026-12', '2026-12-31', 1],
      [f.id, '2027-01', '2027-01-01', 1],
    ]);
  });
});

describe('LeaveForms sheet cell', () => {
  it('round-trips the days with their stand-ins', () => {
    const days = [
      { date: WED, shifts: ['early' as const], substitute: 's03' },
      { date: THU, shifts: ['early' as const, 'late' as const], substitute: null },
    ];
    expect(formatLeaveDays(days)).toBe('2026-12-09 早→s03, 2026-12-10 早晚');
    expect(parseLeaveDays(formatLeaveDays(days))).toEqual(days);
  });
});

describe('statutory leave types (#62)', () => {
  it('offers the new types with their Rules defaults and the exact payroll names', () => {
    const { managerApproved, call, repo } = setup();
    const view = () => data<LeaveFormAdminView>(call('owner', 'adminLeaveForms', { month: '2026-12' }));
    const managerSide = managerApproved('a1', { kind: 'familyCare', dates: WED, from: '08:00', to: '10:00' });
    expect(managerSide).toMatchObject({ kind: 'familyCare', hours: 2 });
    const d = view().payDefaults!;
    expect(d.familyCare).toEqual({ pay: 'none', deductAttendance: false });
    expect(d.menstrual).toEqual({ pay: 'half', deductAttendance: false });
    expect(d.occupational).toEqual({ pay: 'full', deductAttendance: false });
    expect(d.prenatal).toEqual({ pay: 'full', deductAttendance: false });
    expect(d.paternity).toEqual({ pay: 'full', deductAttendance: false });
    expect(d.pregnancyRest).toEqual({ pay: 'half', deductAttendance: false });
    data(call('owner', 'reviewLeaveForm', { formId: managerSide.id, decision: 'approve' }));
    expect(repo.listLeavePayroll()[0]).toMatchObject({ kind: 'familyCare', pay: 'none', deductAttendance: false });
  });

  it('protected types can never be set to 扣全勤, even if Rules says so; pay may still change', () => {
    const { managerApproved, call, repo } = setup();
    (repo as unknown as { data: { rules: Record<string, string> } }).data.rules['請假預設：特休'] = '發給・扣';
    const f = managerApproved('a1', { kind: 'menstrual' });
    expect(error(call('owner', 'reviewLeaveForm', { formId: f.id, decision: 'approve', deduct: 'yes' }))).toMatch('不能扣全勤');
    // Changing the type to a protected one with 扣 is refused too.
    expect(error(call('owner', 'reviewLeaveForm', { formId: f.id, decision: 'approve', kind: 'special', deduct: 'yes' }))).toMatch('不能扣全勤');
    const done = data<LeaveForm>(call('owner', 'reviewLeaveForm', { formId: f.id, decision: 'approve', kind: 'special', pay: 'none' }));
    expect(done).toMatchObject({ kind: 'special', pay: 'none', deductAttendance: false });
    expect(error(call('owner', 'changeLeaveForm', { formId: f.id, deduct: 'yes' }))).toMatch('不能扣全勤');
    // Unprotected types may still be deducted.
    const g = managerApproved('a1', { kind: 'personal', dates: THU });
    expect(data<LeaveForm>(call('owner', 'reviewLeaveForm', { formId: g.id, decision: 'approve', deduct: 'yes' }))).toMatchObject({
      deductAttendance: true,
    });
  });
});
