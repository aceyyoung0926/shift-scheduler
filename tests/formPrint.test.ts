import { describe, expect, it, vi } from 'vitest';
import {
  FakeIdentityVerifier,
  FixedClock,
  InMemoryRepository,
  MemoryTokenService,
} from '../src/adapters/memory/InMemoryRepository';
import { handleRequest, type ApiResponse } from '../src/app/api';
import type { AttendanceAdminView, AttendanceView } from '../src/app/attendance';
import { MANAGER_EMAIL_RULE, OWNER_EMAIL_RULE, type LoginResult } from '../src/app/auth';
import type { SignOff } from '../src/app/formPrint';
import type { LeaveFormAdminView, LeaveFormView } from '../src/app/leaveForms';
import type { Deps } from '../src/app/ports';
import type { AttendanceForm, LeaveForm, RosterEntry, Staff } from '../src/domain/types';

// V8 #35: what the printed forms carry: 電子簽核紀錄 and the 請假 自…至… times.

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

const shift = (staffId: string, date: string, s: RosterEntry['shift']): RosterEntry => ({ periodId: PERIOD, date, shift: s, staffId, source: 'auto' });

function setup(ownerName = '王主管') {
  const clock = new FixedClock(TUE);
  clock.at(`${TUE}T09:00:00+08:00`);
  const repo = new InMemoryRepository({
    // a3 is the 店長 in person; a1 is in 時段組 B (early 08:00–16:30).
    staff: [person('a1', { timeGroup: 'B' }), person('a2'), person('a3'), person('a4')],
    periods: [{ id: PERIOD, startDate: PERIOD, endDate: '2027-01-10', status: 'published' }],
    roster: [shift('a1', WED, 'early'), shift('a1', THU, 'late'), shift('a3', WED, 'early'), shift('a2', WED, 'late')],
    shiftTimes: [{ group: 'B', shift: 'early', start: '08:00', end: '16:30' }],
    rules: {
      [MANAGER_EMAIL_RULE]: 'boss@example.com',
      [OWNER_EMAIL_RULE]: 'owner@example.com',
      '店長本人（Staff id）': 'a3',
      '主管姓名': ownerName,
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
  const leaveAs = (who: string, id: string) =>
    data<LeaveFormAdminView>(call(who, 'adminLeaveForms', { month: '2026-12' })).forms.find((f) => f.id === id)!;
  const attendanceAs = (who: string, id: string) =>
    data<AttendanceAdminView>(call(who, 'adminAttendance', { month: '2026-12' })).forms.find((f) => f.id === id)!;
  return { clock, call, leaveAs, attendanceAs, repo };
}

function data<T>(res: ApiResponse): T {
  if (!res.ok) throw new Error(`${res.error.code}: ${res.error.message}`);
  return res.data as T;
}

const lines = (trail: SignOff[]) => trail.map((t) => [t.level, t.role, t.name, t.action, t.note].filter(Boolean).join(' '));

describe('請假單 print data', () => {
  it('records each level with role, name, time and action', () => {
    const { clock, call, leaveAs } = setup();
    const f = data<LeaveForm>(call('a1', 'submitLeaveForm', { kind: 'sick', dates: `${WED},${THU}`, reason: '發燒' }));
    clock.at(`${TUE}T10:00:00+08:00`);
    call('boss', 'reviewLeaveForm', { formId: f.id, decision: 'approve' });
    clock.at(`${TUE}T11:00:00+08:00`);
    data(call('owner', 'reviewLeaveForm', { formId: f.id, decision: 'approve' }));

    const v = leaveAs('owner', f.id);
    expect(lines(v.print.trail)).toEqual(['applicant 申請人 A1 送出申請', 'manager 店長 A3 核准', 'owner 主管 王主管 核准']);
    expect(v.print.trail.map((t) => t.at)).toEqual(['2026-12-08T01:00:00Z', '2026-12-08T02:00:00Z', '2026-12-08T03:00:00Z']);
    // 自 the first day's early start in a1's 時段組 至 the last day's late end.
    expect(v.print).toMatchObject({ from: '08:00', to: '23:00' });

    // The applicant prints the same record (pay stays hidden).
    const mine = data<LeaveFormView[]>(call('a1', 'myLeaveForms')).find((x) => x.id === f.id)!;
    expect(lines(mine.print.trail)).toEqual(lines(v.print.trail));
    expect(mine.pay).toBeNull();
  });

  it('partial hours print the hours filled in', () => {
    const { call, leaveAs } = setup();
    const f = data<LeaveForm>(call('a1', 'submitLeaveForm', { kind: 'personal', dates: WED, from: '13:00', to: '16:00', reason: '辦事' }));
    expect(leaveAs('boss', f.id).print).toMatchObject({ from: '13:00', to: '16:00' });
  });

  it('a 代填 form says so in both boxes', () => {
    const { call, leaveAs } = setup();
    const f = data<LeaveForm>(call('boss', 'adminFileLeaveForm', { staffId: 'a1', kind: 'sick', dates: WED, reason: '電話請假' }));
    expect(lines(leaveAs('boss', f.id).print.trail)).toEqual(['applicant 申請人 A1 由店長代填', 'manager 店長 A3 代填・核准']);
  });

  it('the 店長本人 skips the 店長 box; a 主管 return goes in the 主管 box with its reason', () => {
    const { call, leaveAs } = setup('');
    const f = data<LeaveForm>(call('a3', 'submitLeaveForm', { kind: 'sick', dates: WED, reason: '看醫生' }));
    data(call('owner', 'reviewLeaveForm', { formId: f.id, decision: 'return', note: '請附證明' }));
    expect(lines(leaveAs('owner', f.id).print.trail)).toEqual([
      'applicant 申請人 A3 送出申請',
      'manager 店長 A3 本人申請，直送主管',
      // Rules 主管姓名 blank: the role only.
      'owner 主管 退回修改 請附證明',
    ]);
  });

  it('the 主管 standing in at the 店長 level signs the 店長 box', () => {
    const { call, leaveAs } = setup();
    const f = data<LeaveForm>(call('a1', 'submitLeaveForm', { kind: 'sick', dates: WED, reason: '發燒' }));
    data(call('owner', 'reviewLeaveForm', { formId: f.id, decision: 'reject', note: '當天人手不足' }));
    expect(lines(leaveAs('owner', f.id).print.trail)).toEqual(['applicant 申請人 A1 送出申請', 'manager 主管 王主管 駁回 當天人手不足']);
  });

  it('withdrawn and cancelled forms end with that action', () => {
    const { call, leaveAs } = setup();
    const w = data<LeaveForm>(call('a1', 'submitLeaveForm', { kind: 'sick', dates: WED, reason: '發燒' }));
    data(call('a1', 'withdrawLeaveForm', { formId: w.id }));
    expect(lines(leaveAs('boss', w.id).print.trail).at(-1)).toBe('applicant 申請人 A1 撤回');

    const c = data<LeaveForm>(call('a1', 'submitLeaveForm', { kind: 'sick', dates: THU, reason: '發燒' }));
    data(call('boss', 'reviewLeaveForm', { formId: c.id, decision: 'approve' }));
    data(call('boss', 'adminCancelLeaveForm', { formId: c.id, note: '已康復' }));
    expect(lines(leaveAs('boss', c.id).print.trail).at(-1)).toBe('manager 店長 A3 取消請假 已康復');
  });
});

describe('出勤異常 print data', () => {
  const late = { date: WED, late: '08:10', reasonKind: 'traffic', reason: '塞車' };

  it('applicant then the 店長 decision', () => {
    const { call, attendanceAs } = setup();
    const f = data<AttendanceForm>(call('a1', 'submitAttendance', late));
    data(call('boss', 'reviewAttendance', { formId: f.id, decision: 'approve' }));
    expect(lines(attendanceAs('boss', f.id).trail)).toEqual(['applicant 申請人 A1 送出申請', 'manager 店長 A3 核准']);
    const mine = data<AttendanceView[]>(call('a1', 'myAttendance')).find((x) => x.id === f.id)!;
    expect(lines(mine.trail)).toEqual(lines(attendanceAs('boss', f.id).trail));
  });

  it('a colleague form the 主管 approved is signed in the 主管 box', async () => {
    const { attendanceFormPage } = await import('../web/src/formPrint');
    const { call, attendanceAs } = setup();
    const f = data<AttendanceForm>(call('a1', 'submitAttendance', late));
    expect(attendanceFormPage(attendanceAs('boss', f.id))).toContain('狀態：待店長或主管核准');
    data(call('owner', 'reviewAttendance', { formId: f.id, decision: 'approve', proofSeen: 'yes' }));
    const view = attendanceAs('boss', f.id);
    expect(lines(view.trail)).toEqual(['applicant 申請人 A1 送出申請', 'owner 主管 王主管 核准']);
    const page = attendanceFormPage(view);
    expect(page).toContain('—（由主管審核）');
    expect(page).toContain('（主管已看過證明）');
  });

  it('the 店長本人 form is decided in the 主管 box', () => {
    const { call, attendanceAs } = setup();
    const f = data<AttendanceForm>(call('a3', 'submitAttendance', { ...late, late: '07:40' }));
    data(call('owner', 'reviewAttendance', { formId: f.id, decision: 'approve' }));
    expect(lines(attendanceAs('owner', f.id).trail)).toEqual([
      'applicant 申請人 A3 送出申請',
      'manager 店長 A3 本人申請，直送主管',
      'owner 主管 王主管 核准',
    ]);
  });

  it('代填 and void', () => {
    const { call, attendanceAs } = setup();
    const f = data<AttendanceForm>(call('boss', 'adminFileAttendance', { staffId: 'a1', ...late }));
    expect(lines(attendanceAs('boss', f.id).trail)).toEqual(['applicant 申請人 A1 由店長代填', 'manager 店長 A3 代填・核准']);
    data(call('boss', 'voidAttendance', { formId: f.id, note: '填錯日期' }));
    expect(lines(attendanceAs('boss', f.id).trail)).toEqual(['applicant 申請人 A1 由店長代填', 'manager 店長 A3 作廢 填錯日期']);
  });
});

describe('printed pages (web)', () => {
  it('請假單: paper fields, ticked type, sign-off boxes, pay for the 主管 only', async () => {
    const { leaveFormPage } = await import('../web/src/formPrint');
    const { clock, call, leaveAs } = setup();
    const f = data<LeaveForm>(call('a1', 'submitLeaveForm', { kind: 'sick', dates: `${WED},${THU}`, substitutes: '', reason: '發燒 <38度>' }));
    clock.at(`${TUE}T10:00:00+08:00`);
    call('boss', 'reviewLeaveForm', { formId: f.id, decision: 'approve' });
    data(call('owner', 'reviewLeaveForm', { formId: f.id, decision: 'approve' }));

    const owner = leaveFormPage(leaveAs('owner', f.id));
    for (const text of ['員 工 請 假 單', '填表日期 2026 年 12 月 8 日', '請假人姓名', '職務代理人姓名', '■病假', '□事假', '□休假']) expect(owner).toContain(text);
    expect(owner).toContain('自 2026 年 12 月 9 日 08:00');
    expect(owner).toContain('至 2026 年 12 月 10 日 23:00');
    expect(owner).toContain('共計 2 日');
    expect(owner).toContain('發燒 &#60;38度&#62;');
    expect(owner).toContain('2026/12/08 10:00');
    expect(owner).toContain('主管 王主管');
    // Rules 病假 default: 折半・扣.
    expect(owner).toContain('■折半發給');
    expect(owner).toContain('■扣全勤');
    // Final: no status mark.
    expect(owner).not.toContain('pf-status');

    const manager = leaveFormPage(leaveAs('boss', f.id));
    expect(manager).not.toContain('■折半發給');
    expect(manager).toContain('主管 王主管');
  });

  it('請假單 not final carries its status', async () => {
    const { leaveFormPage } = await import('../web/src/formPrint');
    const { call, leaveAs } = setup();
    const f = data<LeaveForm>(call('a1', 'submitLeaveForm', { kind: 'personal', dates: WED, from: '13:00', to: '16:00', reason: '辦事' }));
    const page = leaveFormPage(leaveAs('boss', f.id));
    expect(page).toContain('狀態：待店長核准');
    expect(page).toContain('共計 0.375 日（3 小時）');
    expect(page).toContain('自 2026 年 12 月 9 日 13:00');
  });

  it('出勤異常申請表: rows, minutes, sign-offs', async () => {
    const { attendanceFormPage } = await import('../web/src/formPrint');
    const { call, attendanceAs } = setup();
    const f = data<AttendanceForm>(call('a1', 'submitAttendance', { date: WED, late: '08:10', reasonKind: 'traffic', reason: '塞車' }));
    data(call('boss', 'reviewAttendance', { formId: f.id, decision: 'approve' }));
    const page = attendanceFormPage(attendanceAs('boss', f.id));
    for (const text of ['出勤異常（遲到／早退／補時數）申請表', '員工姓名', '■遲到', '□早退', '□申請補時數（補服工時）', '交通：塞車', '店長 A3', '共計 0 小時 10 分'])
      expect(page).toContain(text);
    // a1's 時段組 B starts at 08:00.
    expect(page).toContain('<td>08:00</td><td>08:10</td>');
    expect(page).toContain('□有');
    expect(page).toContain('■無');
  });

  it('photo page lists each photo or why it is missing', async () => {
    const { photoPage } = await import('../web/src/formPrint');
    const html = photoPage('A1 請假單', ['data:image/jpeg;base64,AAA', new Error('照片已刪除')]);
    expect(html).toContain('<img src="data:image/jpeg;base64,AAA"');
    expect(html).toContain('證明照片 2：照片已刪除');
  });
});

describe('代填: who filled it in', () => {
  it('請假單: 主管 and 店長 each under their own title, also after 取消請假 and 拆單', () => {
    const { clock, call, leaveAs } = setup();
    const file = (who: string, dates: string) => data<LeaveForm>(call(who, 'adminFileLeaveForm', { staffId: 'a1', kind: 'personal', dates }));
    const byOwner = file('owner', `${WED},${THU}`);
    expect(leaveAs('boss', byOwner.id).proxyBy).toBe('owner');
    expect(lines(leaveAs('boss', byOwner.id).print.trail)).toEqual(['applicant 申請人 A1 由主管代填', 'manager 主管 王主管 代填・核准']);
    const out = data<{ split: LeaveForm }>(call('boss', 'adminCancelLeaveForm', { formId: byOwner.id, dates: WED }));
    expect(leaveAs('boss', out.split.id).proxyBy).toBe('owner');
    clock.at(`${TUE}T10:00:00+08:00`);
    const byBoss = file('boss', WED);
    expect(leaveAs('owner', byBoss.id).proxyBy).toBe('manager');
    data(call('owner', 'adminCancelLeaveForm', { formId: byBoss.id }));
    expect(leaveAs('owner', byBoss.id).proxyBy).toBe('manager');
  });

  it("the 店長本人's form (approved later) is read from the AuditLog; without a row it stays 由店長代填", async () => {
    const { leaveFormPage } = await import('../web/src/formPrint');
    const { clock, call, leaveAs, repo } = setup();
    const f = data<LeaveForm>(call('owner', 'adminFileLeaveForm', { staffId: 'a3', kind: 'personal', dates: WED }));
    expect(leaveAs('owner', f.id).proxyBy).toBe('owner');
    clock.at(`${TUE}T10:00:00+08:00`);
    data(call('owner', 'reviewLeaveForm', { formId: f.id, decision: 'approve' }));
    expect(leaveFormPage(leaveAs('owner', f.id))).toContain('<span>由主管代填</span>');
    repo.listAuditsOf = () => [];
    expect(leaveAs('owner', f.id).proxyBy).toBeUndefined();
    expect(leaveFormPage(leaveAs('owner', f.id))).toContain('<span>由店長代填</span>');
  });

  it('出勤異常: the same, also once voided by someone else', () => {
    const { clock, call, attendanceAs, repo } = setup();
    const f = data<AttendanceForm>(call('owner', 'adminFileAttendance', { staffId: 'a1', date: WED, late: '08:10', reasonKind: 'traffic' }));
    const reads = vi.spyOn(repo, 'listAuditsOf');
    expect(attendanceAs('boss', f.id).proxyBy).toBe('owner');
    expect(reads).not.toHaveBeenCalled(); // the form itself tells: no AuditLog read
    clock.at(`${TUE}T10:00:00+08:00`);
    data(call('boss', 'voidAttendance', { formId: f.id, note: '填錯日期' }));
    expect(attendanceAs('boss', f.id).proxyBy).toBe('owner');
    expect(lines(attendanceAs('boss', f.id).trail)[0]).toBe('applicant 申請人 A1 由主管代填');
  });
});
