import { describe, expect, it } from 'vitest';
import {
  FakeIdentityVerifier,
  FixedClock,
  InMemoryRepository,
  MemoryTokenService,
} from '../src/adapters/memory/InMemoryRepository';
import { handleRequest, type ApiResponse } from '../src/app/api';
import type { AttendanceAdminView, AttendanceView } from '../src/app/attendance';
import { MANAGER_EMAIL_RULE, OWNER_EMAIL_RULE, type LoginResult } from '../src/app/auth';
import type { Banner } from '../src/app/banners';
import type { Deps } from '../src/app/ports';
import type { AttendanceForm, RosterEntry, Staff } from '../src/domain/types';

const PERIOD = '2026-11-30';
const TUE = '2026-12-08';

const person = (id: string): Staff => ({
  id,
  name: id.toUpperCase(),
  shortName: id[0],
  role: 'assistant',
  allowedShifts: ['early', 'late'],
  email: `${id}@example.com`,
  startDate: null,
  endDate: null,
});

const shift = (staffId: string, date: string, s: RosterEntry['shift']): RosterEntry => ({
  periodId: PERIOD,
  date,
  shift: s,
  staffId,
  source: 'auto',
});

function setup(opts: { status?: 'published' | 'scheduling' } = {}) {
  const clock = new FixedClock(TUE);
  clock.at(`${TUE}T09:00:00+08:00`);
  const repo = new InMemoryRepository({
    // a3 is the 店長 in person (Rules 店長本人).
    staff: [person('a1'), person('a2'), person('a3')],
    periods: [{ id: PERIOD, startDate: PERIOD, endDate: '2027-01-10', status: opts.status ?? 'published' }],
    roster: [
      shift('a1', TUE, 'early'),
      shift('a2', TUE, 'late'),
      shift('a3', TUE, 'early'),
      shift('a1', '2026-12-09', 'early'),
      shift('a1', '2026-12-10', 'early'),
      shift('a1', '2026-12-10', 'late'),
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
      const email = `${who}@example.com`;
      tokens.set(who, (handleRequest(deps, { action: 'login', idToken: email }) as { data: LoginResult }).data.token);
    }
    return handleRequest(deps, { action, token: tokens.get(who)!, ...params });
  };
  const base = { date: TUE, reasonKind: 'traffic', proof: 'no' };
  const submit = (who: string, params: Record<string, string>) => data<AttendanceForm>(call(who, 'submitAttendance', { ...base, ...params }));
  const audits = () => repo.listAudit().map((a) => a.action);
  return { clock, repo, call, submit, audits, base };
}

function data<T>(res: ApiResponse): T {
  if (!res.ok) throw new Error(`${res.error.code}: ${res.error.message}`);
  return res.data as T;
}

function error(res: ApiResponse): string {
  if (res.ok) throw new Error('expected an error');
  return res.error.code;
}

describe('submitting an attendance exception', () => {
  it('fills in the published shift of the day', () => {
    const { call } = setup();
    expect(data(call('a1', 'attendanceDay', { date: TUE }))).toEqual({ date: TUE, shifts: ['early'], start: '07:30', end: '16:00' });
    expect(data(call('a1', 'attendanceDay', { date: '2026-12-10' }))).toMatchObject({ shifts: ['early', 'late'], start: '07:30', end: '23:00' });
    expect(data(call('a1', 'attendanceDay', { date: '2026-12-11' }))).toMatchObject({ shifts: [], start: null });
  });

  it('works out late, early and make-up minutes', () => {
    const { submit } = setup();
    const f = submit('a1', { late: '07:45', early: '15:30', makeupDate: '2026-12-09', makeupFrom: '16:30', makeupTo: '17:15' });
    expect(f).toMatchObject({
      status: 'managerPending',
      lateMinutes: 15,
      earlyMinutes: 30,
      makeupDate: '2026-12-09',
      makeupMinutes: 45,
      shiftStart: '07:30',
      shiftEnd: '16:00',
      overdue: false,
      proxy: false,
    });
  });

  it('refuses late / early on a day without a shift, but takes make-up time on any day', () => {
    const { call, submit } = setup();
    expect(error(call('a1', 'submitAttendance', { date: '2026-12-11', late: '08:00', reasonKind: 'traffic', proof: 'no' }))).toBe('INVALID_INPUT');
    expect(submit('a1', { date: '2026-12-11', makeupFrom: '10:00', makeupTo: '11:00' }).makeupMinutes).toBe(60);
  });

  it('uses only published rosters', () => {
    const { call } = setup({ status: 'scheduling' });
    expect(error(call('a1', 'submitAttendance', { date: TUE, late: '08:00', reasonKind: 'traffic', proof: 'no' }))).toBe('INVALID_INPUT');
  });

  it('reads shift times from the Shifts tab', () => {
    const { repo, submit } = setup();
    (repo as unknown as { data: { shiftTimes: unknown } }).data.shiftTimes = [{ shift: 'early', start: '08:00', end: '17:00' }];
    expect(submit('a1', { late: '08:20' }).lateMinutes).toBe(20);
  });

  describe('time groups (時段組)', () => {
    const groupTimes = [
      { group: '', shift: 'early', start: '07:30', end: '16:00' },
      { group: '', shift: 'late', start: '15:00', end: '23:00' },
      { group: 'B', shift: 'early', start: '08:00', end: '16:30' },
      { group: 'B', shift: 'late', start: '14:30', end: '22:30' },
    ];
    function grouped(groups: Record<string, string>) {
      const ctx = setup();
      const data = (ctx.repo as unknown as { data: { shiftTimes: unknown; staff: Staff[] } }).data;
      data.shiftTimes = groupTimes.map((t) => ({ ...t }));
      data.staff = data.staff.map((s) => ({ ...s, timeGroup: groups[s.id] ?? '' }));
      return ctx;
    }

    it('gives each person the times of their own group on the same shift', () => {
      const { call, submit } = grouped({ a1: 'B' });
      expect(data<{ start: string; end: string }>(call('a1', 'attendanceDay', { date: TUE }))).toMatchObject({ start: '08:00', end: '16:30' });
      expect(data<{ start: string; end: string }>(call('a3', 'attendanceDay', { date: TUE }))).toMatchObject({ start: '07:30', end: '16:00' });
      const b = submit('a1', { late: '08:20', early: '16:00' });
      expect(b).toMatchObject({ shiftStart: '08:00', shiftEnd: '16:30', lateMinutes: 20, earlyMinutes: 30 });
      const d = submit('a3', { late: '08:20', early: '15:30' });
      expect(d).toMatchObject({ shiftStart: '07:30', shiftEnd: '16:00', lateMinutes: 50, earlyMinutes: 30 });
    });

    it('uses the group for the late shift too', () => {
      const { submit } = grouped({ a2: 'B' });
      expect(submit('a2', { late: '15:00' })).toMatchObject({ shiftStart: '14:30', lateMinutes: 30 });
    });

    it('falls back to the default group when the group is blank, unknown or misses a shift', () => {
      const { submit } = grouped({ a1: 'Z', a3: '' });
      expect(submit('a1', { late: '08:00' })).toMatchObject({ shiftStart: '07:30', lateMinutes: 30 });
      expect(submit('a3', { late: '08:00' })).toMatchObject({ shiftStart: '07:30', lateMinutes: 30 });
      // Group C defines only the late shift: its early shift uses the default group.
      const c = grouped({ a1: 'C' });
      (c.repo as unknown as { data: { shiftTimes: unknown[] } }).data.shiftTimes.push({ group: 'C', shift: 'late', start: '16:00', end: '23:30' });
      expect(c.submit('a1', { late: '08:00' })).toMatchObject({ shiftStart: '07:30' });
    });

    it('falls back to the built-in times when the Shifts tab has no default rows', () => {
      const { repo, submit } = grouped({});
      (repo as unknown as { data: { shiftTimes: unknown } }).data.shiftTimes = [{ group: 'B', shift: 'early', start: '08:00', end: '16:30' }];
      expect(submit('a1', { late: '08:00' })).toMatchObject({ shiftStart: '07:30', lateMinutes: 30 });
    });
  });

  it('validates the input', () => {
    const { call, base } = setup();
    const bad = (p: Record<string, string>) => error(call('a1', 'submitAttendance', { ...base, ...p }));
    expect(bad({})).toBe('INVALID_INPUT'); // nothing filled in
    expect(bad({ late: '07:00' })).toBe('INVALID_INPUT'); // before the shift starts
    expect(bad({ late: '8 點' })).toBe('INVALID_INPUT');
    expect(bad({ early: '17:00' })).toBe('INVALID_INPUT'); // after the shift ends
    expect(bad({ late: '10:00', early: '09:00' })).toBe('INVALID_INPUT');
    expect(bad({ makeupFrom: '17:00', makeupTo: '16:00' })).toBe('INVALID_INPUT');
    expect(bad({ late: '08:00', reasonKind: 'other' })).toBe('INVALID_INPUT'); // 其他 needs a reason
    expect(bad({ late: '08:00', reasonKind: 'weather' })).toBe('INVALID_INPUT');
  });

  it('refuses a second late arrival for the same day, but not after a withdrawal', () => {
    const { call, submit } = setup();
    const f = submit('a1', { late: '08:00' });
    expect(error(call('a1', 'submitAttendance', { date: TUE, late: '08:10', reasonKind: 'traffic', proof: 'no' }))).toBe('ALREADY');
    data(call('a1', 'withdrawAttendance', { formId: f.id }));
    expect(submit('a1', { late: '08:10' }).lateMinutes).toBe(40);
  });

  it('marks forms sent more than the time limit after the exception started', () => {
    const { clock, repo, submit } = setup();
    clock.at('2026-12-09T07:30:00+08:00'); // exactly 24 h after the 12/8 early shift started
    expect(submit('a1', { late: '08:00' }).overdue).toBe(false);
    clock.at('2026-12-09T07:31:00+08:00');
    expect(submit('a2', { late: '15:30' }).overdue).toBe(false); // late shift started 15:00
    clock.at('2026-12-09T15:01:00+08:00');
    expect(submit('a3', { late: '08:00' }).overdue).toBe(true);
    // the limit lives in Rules
    (repo as unknown as { data: { rules: Record<string, string> } }).data.rules['申請時限（小時）'] = '48';
    expect(submit('a1', { date: '2026-12-09', late: '08:00' }).overdue).toBe(false);
  });

  it('the 店長 account files as the 店長本人 (to the 主管); the 主管 account files nothing', () => {
    const { call, base } = setup();
    const f = data<AttendanceForm>(call('boss', 'submitAttendance', { ...base, late: '08:00' }));
    expect([f.staffId, f.status]).toEqual(['a3', 'ownerPending']);
    expect(error(call('owner', 'submitAttendance', { ...base, late: '08:00' }))).toBe('FORBIDDEN');
  });
});

describe('reviewing', () => {
  it('the 店長 approves; approval is final', () => {
    const { call, submit, audits } = setup();
    const f = submit('a1', { late: '08:00' });
    const approved = data<AttendanceForm>(call('boss', 'reviewAttendance', { formId: f.id, decision: 'approve' }));
    expect(approved).toMatchObject({ status: 'approved', decidedBy: 'boss@example.com' });
    expect(error(call('boss', 'reviewAttendance', { formId: f.id, decision: 'reject' }))).toBe('ALREADY');
    expect(error(call('a1', 'withdrawAttendance', { formId: f.id }))).toBe('INVALID_INPUT');
    expect(audits()).toEqual(['出勤異常送出', '出勤異常核准']);
  });

  it('a returned form needs a reason, and comes back fixed', () => {
    const { call, submit, audits } = setup();
    const f = submit('a1', { late: '08:00' });
    expect(error(call('boss', 'reviewAttendance', { formId: f.id, decision: 'return' }))).toBe('INVALID_INPUT');
    data(call('boss', 'reviewAttendance', { formId: f.id, decision: 'return', note: '到達時間不對' }));
    const mine = data<AttendanceView[]>(call('a1', 'myAttendance'));
    expect(mine[0]).toMatchObject({ status: 'returned', note: '到達時間不對', can: { resubmit: true, withdraw: true } });

    // someone else cannot resubmit it
    expect(error(call('a2', 'resubmitAttendance', { formId: f.id, date: TUE, late: '08:20', reasonKind: 'traffic', proof: 'no' }))).toBe('FORBIDDEN');
    const again = data<AttendanceForm>(call('a1', 'resubmitAttendance', { formId: f.id, date: TUE, late: '08:20', reasonKind: 'traffic', proof: 'yes' }));
    expect(again).toMatchObject({ status: 'managerPending', lateMinutes: 50, submittedAt: f.submittedAt });
    expect(audits()).toEqual(['出勤異常送出', '出勤異常退回修改', '出勤異常重送']);
  });

  it('the 店長 may reject', () => {
    const { call, submit } = setup();
    const f = submit('a1', { late: '08:00' });
    expect(data<AttendanceForm>(call('boss', 'reviewAttendance', { formId: f.id, decision: 'reject' })).status).toBe('rejected');
  });

  it('colleagues cannot review, not even their own', () => {
    const { call, submit } = setup();
    const f = submit('a1', { late: '08:00' });
    for (const who of ['a1', 'a2']) expect(error(call(who, 'reviewAttendance', { formId: f.id, decision: 'approve' }))).toBe('FORBIDDEN');
  });

  it('the 主管 approves, edits and voids a colleague\'s form, recorded as the 主管', () => {
    const { call, submit, repo } = setup();
    const f = submit('a1', { late: '08:00' });
    expect(data<AttendanceForm>(call('owner', 'reviewAttendance', { formId: f.id, decision: 'approve' }))).toMatchObject({ status: 'approved', decidedBy: 'owner@example.com' });
    const view = data<AttendanceAdminView>(call('boss', 'adminAttendance')).forms[0];
    expect(view.trail.at(-1)).toMatchObject({ level: 'owner', role: '主管', action: '核准' });
    expect(view.can).toMatchObject({ decide: false, edit: true, void: true }); // the 店長 may still change it
    data(call('owner', 'editAttendance', { formId: f.id, date: TUE, late: '08:10', reasonKind: 'traffic' }));
    expect(data<AttendanceForm>(call('owner', 'voidAttendance', { formId: f.id, note: '重複' })).status).toBe('voided');
    expect(repo.listAudit().map((a) => `${a.actor} ${a.action}`)).toEqual([
      'a1@example.com 出勤異常送出', 'owner@example.com 出勤異常核准', 'owner@example.com 出勤異常修改', 'owner@example.com 出勤異常作廢',
    ]);
  });

  it('the 主管 rejects, or returns: resent, it waits for either of them again', () => {
    const { call, submit } = setup();
    const f = submit('a1', { late: '08:00' });
    data(call('owner', 'reviewAttendance', { formId: f.id, decision: 'return', note: '時間不對' }));
    const again = data<AttendanceForm>(call('a1', 'resubmitAttendance', { formId: f.id, date: TUE, late: '08:20', reasonKind: 'traffic' }));
    expect(again.status).toBe('managerPending');
    for (const who of ['boss', 'owner']) expect(data<AttendanceAdminView>(call(who, 'adminAttendance')).pending.map((x) => x.id)).toEqual([f.id]);
    expect(data<AttendanceForm>(call('owner', 'reviewAttendance', { formId: f.id, decision: 'reject' })).status).toBe('rejected');
  });

  it('whoever comes second reads that it was handled and by whom; nothing is written twice', () => {
    const { call, submit, audits, repo } = setup();
    const message = (res: ApiResponse) => (res.ok ? '' : `${res.error.code} ${res.error.message}`);
    const f = submit('a1', { late: '08:00', makeupFrom: '16:30', makeupTo: '17:00' });
    data(call('owner', 'reviewAttendance', { formId: f.id, decision: 'approve', seenUpdate: f.updatedAt }));
    const second = call('boss', 'reviewAttendance', { formId: f.id, decision: 'reject', seenUpdate: f.updatedAt });
    expect(message(second)).toBe('ALREADY 這張申請單已處理（主管・已核准），請看最新內容');
    expect(audits()).toEqual(['出勤異常送出', '出勤異常核准']);
    expect(repo.listTimeBankAdjustments()).toEqual([]); // a form never touches the 預存時數 account

    // Both opened the approved form: the second change is refused, also within the same second.
    const seen = data<AttendanceAdminView>(call('boss', 'adminAttendance')).forms[0].updatedAt;
    const edit = { formId: f.id, date: TUE, reasonKind: 'traffic', seenUpdate: seen };
    data(call('boss', 'editAttendance', { ...edit, late: '08:10' }));
    expect(message(call('owner', 'editAttendance', { ...edit, late: '08:20' }))).toContain('ALREADY 這張申請單已處理過');
    expect(message(call('owner', 'voidAttendance', { formId: f.id, note: 'x', seenUpdate: seen }))).toContain('ALREADY 這張申請單已處理過');
    data(call('boss', 'voidAttendance', { formId: f.id, note: 'x' }));
    expect(message(call('owner', 'voidAttendance', { formId: f.id, note: 'x' }))).toBe('ALREADY 這張申請單已處理（店長・已作廢），請看最新內容');
  });

  it('nobody decides on content they have not seen: fixed and resent meanwhile, or withdrawn', () => {
    const { call, submit } = setup();
    const f = submit('a1', { late: '08:00' });
    data(call('boss', 'reviewAttendance', { formId: f.id, decision: 'return', note: 'x' }));
    data(call('a1', 'resubmitAttendance', { formId: f.id, date: TUE, late: '08:20', reasonKind: 'traffic' }));
    expect(error(call('owner', 'reviewAttendance', { formId: f.id, decision: 'approve', seenUpdate: f.updatedAt }))).toBe('ALREADY');
    data(call('a1', 'withdrawAttendance', { formId: f.id }));
    expect(error(call('owner', 'reviewAttendance', { formId: f.id, decision: 'approve' }))).toBe('ALREADY');
  });

  it('the 店長 never decides their own, even one filed before Rules named them', () => {
    const { repo, call, submit } = setup();
    const rules = (repo as unknown as { data: { rules: Record<string, string> } }).data.rules;
    delete rules['店長本人（Staff id）'];
    const f = submit('a3', { late: '08:00' });
    expect(f.status).toBe('managerPending');
    rules['店長本人（Staff id）'] = 'a3';
    expect(error(call('boss', 'reviewAttendance', { formId: f.id, decision: 'approve' }))).toBe('FORBIDDEN');
    expect(data<AttendanceAdminView>(call('boss', 'adminAttendance')).pending).toEqual([]);
    expect(data<AttendanceForm>(call('owner', 'reviewAttendance', { formId: f.id, decision: 'approve' })).status).toBe('approved');
  });

  it('says who a form waits for', () => {
    const { call, submit } = setup();
    submit('a1', { late: '08:00' });
    submit('a3', { late: '08:00' });
    expect(data<AttendanceView[]>(call('a1', 'myAttendance'))[0].statusLabel).toBe('待店長或主管核准');
    expect(data<AttendanceView[]>(call('a3', 'myAttendance'))[0].statusLabel).toBe('待主管核准');
  });

  it('the 店長本人\'s own form goes to the 主管, who may approve, return or reject', () => {
    const { call, submit } = setup();
    const f = submit('a3', { late: '08:00' });
    expect(f.status).toBe('ownerPending');
    expect(error(call('boss', 'reviewAttendance', { formId: f.id, decision: 'approve' }))).toBe('FORBIDDEN');

    data(call('owner', 'reviewAttendance', { formId: f.id, decision: 'return', note: '請附證明' }));
    const again = data<AttendanceForm>(call('a3', 'resubmitAttendance', { formId: f.id, date: TUE, late: '08:00', reasonKind: 'traffic', proof: 'yes' }));
    expect(again.status).toBe('ownerPending'); // back to the 主管 who returned it
    expect(data<AttendanceForm>(call('owner', 'reviewAttendance', { formId: f.id, decision: 'approve' })).status).toBe('approved');
    // once approved, only the 主管 may change it
    expect(error(call('boss', 'voidAttendance', { formId: f.id, note: 'x' }))).toBe('FORBIDDEN');
    expect(data<AttendanceForm>(call('owner', 'voidAttendance', { formId: f.id, note: '重複' })).status).toBe('voided');
  });

  it('lists what waits for each reviewer and shows a banner', () => {
    const { call, submit } = setup();
    submit('a1', { late: '08:00' });
    submit('a3', { late: '08:00' });
    const boss = data<AttendanceAdminView>(call('boss', 'adminAttendance'));
    expect(boss.pending.map((f) => f.staffId)).toEqual(['a1']);
    expect(boss.pending[0].can.decide).toBe(true);
    expect(boss.forms).toHaveLength(2);
    expect(boss.staff.map((s) => s.staffId)).toEqual(['a1', 'a2', 'a3']);
    const owner = data<AttendanceAdminView>(call('owner', 'adminAttendance', { month: '2026-12' }));
    expect(owner.pending.map((f) => f.staffId).sort()).toEqual(['a1', 'a3']);
    expect(owner.pending.every((f) => f.can.decide)).toBe(true);
    expect(owner.staff.map((s) => s.staffId)).toEqual(['a1', 'a2', 'a3']);
    expect(data<AttendanceAdminView>(call('boss', 'adminAttendance', { month: '2026-11' })).forms).toEqual([]);
    expect(error(call('a1', 'adminAttendance'))).toBe('FORBIDDEN');

    const bannerText = (who: string) => data<Banner[]>(call(who, 'banners')).map((b) => b.text);
    expect(bannerText('boss')).toContain('有 1 張出勤異常申請待審核');
    expect(bannerText('owner')).toContain('有 2 張出勤異常申請待審核');
  });

  it('tells a colleague when a form came back', () => {
    const { call, submit } = setup();
    const f = submit('a1', { late: '08:00' });
    data(call('boss', 'reviewAttendance', { formId: f.id, decision: 'return', note: '寫清楚' }));
    expect(data<Banner[]>(call('a1', 'banners'))).toContainEqual({
      kind: 'returned',
      text: '有 1 張出勤異常申請被退回，請修改後重送',
      opens: 'attendance',
    });
  });
});

describe('withdrawing, editing and voiding', () => {
  it('the applicant withdraws before approval, only their own', () => {
    const { call, submit, audits } = setup();
    const f = submit('a1', { late: '08:00' });
    expect(error(call('a2', 'withdrawAttendance', { formId: f.id }))).toBe('FORBIDDEN');
    expect(data<AttendanceForm>(call('a1', 'withdrawAttendance', { formId: f.id })).status).toBe('withdrawn');
    expect(audits()).toEqual(['出勤異常送出', '出勤異常撤回']);
  });

  it('the 店長 edits or voids an approved form, with an audit line', () => {
    const { call, submit, repo, audits } = setup();
    const f = submit('a1', { late: '08:00' });
    expect(error(call('boss', 'editAttendance', { formId: f.id, date: TUE, late: '08:10', reasonKind: 'traffic', proof: 'no' }))).toBe('INVALID_INPUT');
    data(call('boss', 'reviewAttendance', { formId: f.id, decision: 'approve' }));
    const edited = data<AttendanceForm>(call('boss', 'editAttendance', { formId: f.id, date: TUE, late: '08:10', reasonKind: 'traffic', proof: 'no' }));
    expect(edited).toMatchObject({ status: 'approved', lateMinutes: 40 });
    expect(error(call('boss', 'voidAttendance', { formId: f.id }))).toBe('INVALID_INPUT'); // needs a reason
    expect(data<AttendanceForm>(call('boss', 'voidAttendance', { formId: f.id, note: '填錯人' })).status).toBe('voided');
    expect(audits()).toEqual(['出勤異常送出', '出勤異常核准', '出勤異常修改', '出勤異常作廢']);
    expect(repo.listAudit()[2].detail).toBe('a1 12/8 遲到 30 分 → 12/8 遲到 40 分');
  });
});

describe('代填 by the 店長', () => {
  it('is approved at once and marked', () => {
    const { call, base, audits } = setup();
    const f = data<AttendanceForm>(call('boss', 'adminFileAttendance', { ...base, staffId: 'a1', early: '15:30' }));
    expect(f).toMatchObject({ status: 'approved', proxy: true, decidedBy: 'boss@example.com', earlyMinutes: 30 });
    expect(audits()).toEqual(['出勤異常代填']);
  });

  it('goes to the 主管 when it is the 店長本人\'s own', () => {
    const { call, base } = setup();
    const f = data<AttendanceForm>(call('boss', 'adminFileAttendance', { ...base, staffId: 'a3', late: '08:00' }));
    expect(f).toMatchObject({ status: 'ownerPending', proxy: true, decidedBy: null });
  });

  it('lets the 主管 fill in too, but not a colleague, and needs a known colleague', () => {
    const { call, base } = setup();
    expect(data<AttendanceForm>(call('owner', 'adminFileAttendance', { ...base, staffId: 'a1', late: '08:00' }))).toMatchObject({ status: 'approved', proxy: true, decidedBy: 'owner@example.com' });
    expect(error(call('a2', 'adminFileAttendance', { ...base, staffId: 'a1', late: '08:00' }))).toBe('FORBIDDEN');
    expect(error(call('boss', 'adminFileAttendance', { ...base, staffId: 'zz', late: '08:00' }))).toBe('INVALID_INPUT');
    expect(data(call('boss', 'adminAttendanceDay', { staffId: 'a2', date: TUE }))).toMatchObject({ shifts: ['late'] });
  });

  it('without a 店長本人 row every form goes to the 店長', () => {
    const { repo, submit } = setup();
    delete (repo as unknown as { data: { rules: Record<string, string> } }).data.rules['店長本人（Staff id）'];
    expect(submit('a3', { late: '08:00' }).status).toBe('managerPending');
  });
});
