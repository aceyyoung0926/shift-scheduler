import { describe, expect, it } from 'vitest';
import { FakeIdentityVerifier, FixedClock, InMemoryRepository, MemoryTokenService } from '../src/adapters/memory/InMemoryRepository';
import { handleRequest, type ApiResponse } from '../src/app/api';
import { MANAGER_EMAIL_RULE, OWNER_EMAIL_RULE, type LoginResult } from '../src/app/auth';
import type { BatchResult, RegistrationView } from '../src/app/leave';
import type { Deps, RequirementRow } from '../src/app/ports';
import type { PreLeaveView } from '../src/app/preLeave';
import { defaultRequirementRows } from '../src/app/requirements';
import { autoSchedule } from '../src/app/rosterAdmin';
import type { ShiftCode, SpecialDay, Staff } from '../src/domain/types';
import { myDaysHtml, shiftOffRefusal } from '../web/src/leavePage';

// Fictional people. Registration for 2027-01-11 .. 2027-02-21 is open 12/7 12:00 – 12/21 12:00.
const NEXT = '2027-01-11';
const MON = '2027-01-11';
const TUE = '2027-01-12';
const WED = '2027-01-13';
const THU = '2027-01-14';
const FRI = '2027-01-15';
const HOLIDAY = '2027-01-20';
const EVE = '2027-02-05';
const OT = '2027-02-06';

const person = (id: string, role: Staff['role'], allowedShifts: ShiftCode[] = ['early', 'late']): Staff => ({
  id, name: id.toUpperCase(), shortName: id[0], role, allowedShifts, email: `${id}@example.com`, startDate: null, endDate: null,
});
const SPECIAL: SpecialDay[] = [
  { date: HOLIDAY, kind: 'holiday', note: '假日', overtimeQuota: 0 },
  { date: EVE, kind: 'earlyOnly', note: '除夕', overtimeQuota: 0 },
  { date: OT, kind: 'overtime', note: '初一', overtimeQuota: 3 },
];
const SMALL: RequirementRow[] = defaultRequirementRows().map((r) => ({ ...r, min: 1, ideal: 1 }));

function setup(rules: Record<string, string> = {}) {
  const clock = new FixedClock('2026-12-08');
  clock.at('2026-12-08T09:00:00+08:00');
  const repo = new InMemoryRepository({
    staff: [
      person('p1', 'pharmacist'), person('p2', 'pharmacist'), person('p3', 'pharmacist'),
      person('a1', 'assistant'), person('a2', 'assistant'), person('a3', 'assistant'), person('a4', 'assistant'),
      person('ae', 'assistant', ['early']), person('al', 'assistant', ['late']),
      { ...person('gone', 'assistant'), endDate: '2026-12-01' },
      { ...person('out', 'assistant'), rostered: false },
    ],
    periods: [{ id: '2026-11-30', startDate: '2026-11-30', endDate: '2027-01-10', status: 'published' }],
    roster: [],
    specialDays: SPECIAL,
    requirements: SMALL,
    rules: { [MANAGER_EMAIL_RULE]: 'boss@example.com', [OWNER_EMAIL_RULE]: 'owner@example.com', ...rules },
  });
  const deps: Deps = { repo, clock, identity: new FakeIdentityVerifier(), tokens: new MemoryTokenService() };
  const tokens = new Map<string, string>();
  const login = (who: string) => handleRequest(deps, { action: 'login', idToken: `${who}@example.com` });
  const call = (who: string, action: string, params: Record<string, string> = {}) => {
    if (!tokens.has(who)) tokens.set(who, (login(who) as { data: LoginResult }).data.token);
    return handleRequest(deps, { action, token: tokens.get(who)!, ...params });
  };
  const batch = (res: ApiResponse) => {
    if (!res.ok) return res.error.code;
    return (res.data as BatchResult[]).map((r) => (r.ok ? 'OK' : r.code)).join(',');
  };
  const off = (who: string, dates: string, shift: ShiftCode) => batch(call(who, 'registerShiftOffs', { dates, off: shift }));
  const cancel = (who: string, marks: string) => batch(call(who, 'cancelShiftOffs', { marks }));
  const boss = (staffId: string, date: string, mark: string) => call('boss', 'adminSetPreLeave', { periodId: NEXT, staffId, date, mark });
  const view = (who: string) => (call(who, 'registration') as { data: RegistrationView }).data;
  const day = (who: string, date: string) => view(who).days.find((d) => d.date === date)!;
  const rows = () => repo.listUnavailability('2027-01-01', '2027-12-31').map((u) => `${u.staffId} ${u.date} ${u.shift}`);
  return { clock, repo, deps, login, call, batch, off, cancel, boss, view, day, rows };
}

describe('休早班 / 休晚班 use the 預排休 rows', () => {
  it('休早班 = 不排早班 (lateOnly), 休晚班 = 不排晚班 (earlyOnly)', () => {
    const { off, repo, call } = setup();
    expect(off('a1', WED, 'early')).toBe('OK');
    expect(off('a2', WED, 'late')).toBe('OK');
    expect(repo.listUnavailability(WED, WED)).toEqual([
      { periodId: NEXT, staffId: 'a1', date: WED, shift: 'early' },
      { periodId: NEXT, staffId: 'a2', date: WED, shift: 'late' },
    ]);
    const grid = (call('boss', 'adminPreLeave', { periodId: NEXT }) as { data: PreLeaveView }).data;
    const cell = (id: string) => grid.people.find((p) => p.staffId === id)!.cells[2];
    expect(cell('a1')).toEqual({ kind: 'only', shift: 'late' });
    expect(cell('a2')).toEqual({ kind: 'only', shift: 'early' });
  });

  it('is no leave: no approval, no 指定休假 day, no whole-day place, and a full day can still be chosen', () => {
    const { off, call, view, day, batch } = setup();
    call('p1', 'registerLeaves', { dates: WED, type: 'designated' });
    expect(off('p2', WED, 'early')).toBe('OK');
    expect(day('p2', WED)).toMatchObject({ taken: 1, full: true, mine: null, shiftOff: { mine: { off: ['early'], own: true } } });
    expect(view('p2')).toMatchObject({ designatedUsed: 0, shiftOff: { used: 1, cap: 3 } });
    expect(batch(call('p3', 'registerLeaves', { dates: WED, type: 'designated' }))).toBe('FULL'); // unchanged
  });

  it('registers and cancels several days at once, with an audit row each', () => {
    const { off, cancel, rows, repo, view } = setup();
    expect(off('a1', `${THU},${WED}`, 'early')).toBe('OK,OK');
    expect(cancel('a1', `${WED}:early,${THU}:early`)).toBe('OK,OK');
    expect(rows()).toEqual([]);
    expect(view('a1').shiftOff!.used).toBe(0);
    expect(repo.listAudit().map((a) => [a.actor, a.action, a.target, a.detail])).toEqual([
      ['a1@example.com', '登記單班休', `a1 ${WED}`, '休早班'],
      ['a1@example.com', '登記單班休', `a1 ${THU}`, '休早班'],
      ['a1@example.com', '取消單班休', `a1 ${WED}`, '休早班'],
      ['a1@example.com', '取消單班休', `a1 ${THU}`, '休早班'],
    ]);
  });
});

describe('caps', () => {
  it('3 per person and period, both kinds and the 店長\'s together; the earliest days go through', () => {
    const { off, boss, view, cancel } = setup();
    boss('a1', MON, 'earlyOnly');
    expect(off('a1', TUE, 'early')).toBe('OK');
    expect(off('a1', `${THU},${WED}`, 'late')).toBe('OK,FULL');
    expect(view('a1').shiftOff).toMatchObject({ used: 3, cap: 3 });
    expect(cancel('a1', `${TUE}:early`)).toBe('OK');
    expect(off('a1', THU, 'late')).toBe('OK');
  });

  it('one pharmacist and two assistants per shift and day; the two shifts count apart', () => {
    const { off } = setup();
    expect(off('p1', WED, 'early')).toBe('OK');
    expect(off('p2', WED, 'early')).toBe('FULL');
    expect(off('p2', WED, 'late')).toBe('OK');
    expect(off('a1', WED, 'early')).toBe('OK');
    expect(off('a2', WED, 'early')).toBe('OK');
    expect(off('a3', WED, 'early')).toBe('FULL');
    expect(off('a3', WED, 'late')).toBe('OK');
  });

  it('never stop the 店長, whose marks count for the next colleague', () => {
    const { off, boss } = setup();
    for (const d of [MON, TUE, WED, THU]) expect(boss('p1', d, 'lateOnly').ok).toBe(true);
    expect(boss('p2', MON, 'lateOnly').ok).toBe(true);
    expect(off('p3', MON, 'early')).toBe('FULL');
  });

  it('come from Rules; a missing or bad value means the default', () => {
    const { off, view } = setup({ '每期單班休上限': '1', '單班休每日每班上限：藥師': '2', '單班休每日每班上限：助理': 'x' });
    expect(off('p1', WED, 'early')).toBe('OK');
    expect(off('p2', WED, 'early')).toBe('OK');
    expect(off('p1', THU, 'early')).toBe('FULL');
    expect(view('a1').days[0].shiftOff!.cap).toBe(2);
  });

  it('a lowered cap leaves existing choices alone', () => {
    const { off, repo, rows, view, cancel } = setup();
    off('a1', `${WED},${THU}`, 'early');
    repo.setRule('每期單班休上限', '1');
    expect(rows()).toHaveLength(2);
    expect(view('a1').shiftOff).toMatchObject({ used: 2, cap: 1 });
    expect(cancel('a1', `${WED}:early`)).toBe('OK');
  });
});

describe('who may choose what', () => {
  it('a one-shift person has no options, a reason, and is refused by the server', () => {
    const { view, off, rows } = setup();
    expect(view('ae').shiftOff).toMatchObject({ options: [], note: '你只上早班，沒有休早班、休晚班可選；要休請選全天休。' });
    expect(view('al').shiftOff!.note).toContain('你只上晚班');
    for (const who of ['ae', 'al']) for (const s of ['early', 'late'] as const) expect(off(who, WED, s)).toBe('FORBIDDEN');
    expect(rows()).toEqual([]);
  });

  it('only one\'s own rows: a staff id in the request is ignored, another person\'s mark cannot be cancelled', () => {
    const { call, off, cancel, rows } = setup();
    off('a2', WED, 'early');
    call('a1', 'registerShiftOffs', { dates: THU, off: 'late', staffId: 'a3' });
    expect(cancel('a1', `${WED}:early`)).toBe('NOT_FOUND');
    expect(rows()).toEqual([`a2 ${WED} early`, `a1 ${THU} late`]);
  });

  it('a mark of the 店長 is shown to the person and cannot be taken back by them', () => {
    const { boss, day, cancel, rows, off } = setup();
    boss('a1', WED, 'lateOnly');
    expect(day('a1', WED).shiftOff!.mine).toEqual({ off: ['early'], own: false });
    expect(cancel('a1', `${WED}:early`)).toBe('FORBIDDEN');
    // the colleague's own mark changed by the 店長 becomes the 店長's
    off('a1', THU, 'early');
    boss('a1', THU, 'earlyOnly');
    expect(cancel('a1', `${THU}:early`)).toBe('NOT_FOUND');
    expect(cancel('a1', `${THU}:late`)).toBe('FORBIDDEN');
    expect(rows()).toHaveLength(2);
    // and what the 店長 clears is free again
    boss('a1', THU, '');
    expect(off('a1', THU, 'early')).toBe('OK');
    expect(cancel('a1', `${THU}:early`)).toBe('OK');
  });

  it('colleagues see counts of their role, and who (owner 2026-12-25), not when or by whom it was set', () => {
    const { off, call } = setup();
    off('a2', WED, 'early');
    const res = call('a1', 'registration') as { data: RegistrationView };
    expect(res.data.days.find((d) => d.date === WED)!.shiftOff).toEqual({
      mine: null, taken: { early: 1, late: 0 }, cap: 2, who: { early: [{ name: 'A2', role: 'assistant', isMe: false }], late: [] },
    });
    expect(JSON.stringify(res)).not.toContain('a2');
    expect(call('a1', 'dayRegistrations', { date: WED })).toMatchObject({ data: [] });
  });

  it('same window, account and acting rules as 指定休假', () => {
    const { clock, off, cancel, login, call, rows, repo } = setup();
    expect(login('gone')).toMatchObject({ ok: false, error: { code: 'NOT_ON_LIST' } });
    expect(off('out', WED, 'early')).toBe('FORBIDDEN');
    expect(off('owner', WED, 'early')).toBe('FORBIDDEN');
    expect(off('a1', '2027-02-22', 'early')).toBe('INVALID_DATE');
    expect(off('a1', 'nonsense', 'early')).toBe('INVALID_DATE');
    expect(call('a1', 'registerShiftOffs', { dates: WED, off: 'both' }).ok).toBe(false);
    // 模擬使用者: with the target's rights, both people on record; the person may then cancel it
    expect(call('owner', 'registerShiftOffs', { dates: WED, off: 'early', actAs: 'a1' }).ok).toBe(true);
    expect(repo.listAudit().at(-1)).toMatchObject({ actor: 'owner@example.com 模擬 a1@example.com', target: `a1 ${WED}` });
    expect(call('boss', 'registerShiftOffs', { dates: WED, off: 'early', actAs: 'a2' }).ok).toBe(false);
    clock.at('2026-12-21T12:00:00+08:00');
    expect(off('a1', THU, 'early')).toBe('CLOSED');
    expect(cancel('a1', `${WED}:early`)).toBe('CLOSED');
    expect(rows()).toEqual([`a1 ${WED} early`]);
  });
});

describe('one day, one mark', () => {
  it('refuses a day with leave (pending too), the same or the other shift', () => {
    const { off, call, rows } = setup();
    call('a1', 'registerLeaves', { dates: WED, type: 'designated' });
    call('a1', 'registerLeaves', { dates: THU, type: 'special' }); // 待核准
    expect(off('a1', `${WED},${THU}`, 'early')).toBe('ALREADY,ALREADY');
    expect(off('a1', FRI, 'early')).toBe('OK');
    expect(off('a1', FRI, 'early')).toBe('ALREADY');
    expect(off('a1', FRI, 'late')).toBe('ALREADY');
    expect(rows()).toEqual([`a1 ${FRI} early`]);
  });

  it('special days: none on 加班日 and 只開早班, normal on a 國定假日', () => {
    const { off } = setup();
    for (const d of [OT, EVE]) for (const s of ['early', 'late'] as const) expect(off('a1', d, s)).toBe('INVALID_DATE');
    expect(off('a1', HOLIDAY, 'late')).toBe('OK');
  });

  it('whole-day leave replaces the mark and never fails because of it (an old cached page sends exactly this)', () => {
    const { off, boss, call, batch, rows, repo, view } = setup();
    off('a1', WED, 'early');
    off('a2', WED, 'early');
    boss('a1', THU, 'earlyOnly');
    expect(batch(call('a1', 'registerLeaves', { dates: `${WED},${THU}`, type: 'designated' }))).toBe('OK,OK');
    expect(rows()).toEqual([`a2 ${WED} early`]);
    expect(view('a1')).toMatchObject({ designatedUsed: 2, shiftOff: { used: 0 } });
    expect(repo.listAudit().filter((a) => a.action === '取消單班休').map((a) => a.detail)).toEqual(['休早班（改登記全天休）', '休晚班（改登記全天休）']);
  });

  it('a refused whole-day leave keeps the mark', () => {
    const { off, call, batch, rows } = setup();
    call('p1', 'registerLeaves', { dates: WED, type: 'designated' });
    off('p2', WED, 'early');
    expect(batch(call('p2', 'registerLeaves', { dates: WED, type: 'designated' }))).toBe('FULL');
    expect(rows()).toEqual([`p2 ${WED} early`]);
  });

  it('休假管理 and 預排休 leave replace it too, with one audit row', () => {
    const { off, boss, call, rows, repo } = setup();
    off('a1', `${WED},${THU}`, 'early');
    call('boss', 'adminRegisterLeaves', { staffId: 'a1', dates: WED, type: 'designated', periodId: NEXT });
    boss('a1', THU, 'designated');
    expect(rows()).toEqual([]);
    expect(repo.listAudit().filter((a) => a.target === `a1 ${THU}`).map((a) => a.action)).toEqual(['登記單班休', '店長代登記', '預排休：取消只上單一班']);
  });

  it('a day holding both (old data) counts and shows as leave only', () => {
    const { repo, view, day, off } = setup();
    repo.addUnavailability([{ periodId: NEXT, staffId: 'p1', date: WED, shift: 'early' }]);
    repo.addLeaves([{ id: 'L', periodId: NEXT, staffId: 'p1', date: WED, type: 'designated', status: 'approved', submittedAt: '', cancelledAt: null }]);
    expect(day('p1', WED).shiftOff).toMatchObject({ mine: null, taken: { early: 0 } });
    expect(view('p1').shiftOff!.used).toBe(0);
    expect(off('p2', WED, 'early')).toBe('OK');
  });
});

describe('the roster respects it', () => {
  it('auto-schedule never puts the person on that shift', () => {
    const { off, deps, clock } = setup();
    for (const [who, d, s] of [['a1', WED, 'early'], ['a2', WED, 'late'], ['p1', THU, 'early'], ['p2', THU, 'late']] as const) expect(off(who, d, s)).toBe('OK');
    clock.at('2026-12-22T09:00:00+08:00');
    const owner = { email: 'owner@example.com', staffId: null, name: '主管', isAdmin: true, isOwner: true, titles: { manager: '店長', owner: '主管' } };
    const draft = autoSchedule(deps, owner, NEXT, { maxIterations: 200 });
    const placed = (id: string, d: string) => deps.repo.listRoster(d, d).filter((e) => e.staffId === id).map((e) => e.shift);
    expect(placed('a1', WED)).not.toContain('early');
    expect(placed('a2', WED)).not.toContain('late');
    expect(placed('p1', THU)).not.toContain('early');
    expect(placed('p2', THU)).not.toContain('late');
    expect(draft.violations.filter((v) => v.rule === 'shiftUnavailable')).toEqual([]);
    const cell = draft.grid.shifts[0].rows.find((r) => r.staffId === 'a1')!.cells[2];
    expect(cell).toEqual({ kind: 'unavailable' });
  });
});

describe('page texts', () => {
  it('lists the own days in three groups with the count', () => {
    const { off, boss, call, view } = setup();
    call('a1', 'registerLeaves', { dates: MON, type: 'designated' });
    call('a1', 'registerLeaves', { dates: TUE, type: 'special' });
    off('a1', WED, 'early');
    boss('a1', THU, 'earlyOnly');
    const text = myDaysHtml(view('a1')).replace(/<[^>]+>/g, '').replace(/\s+/g, ' ');
    expect(text).toContain('全天休 2 天：1/11（指定休假）、1/12（特休・待核准）');
    expect(text).toContain('休早班 1 次：1/13');
    expect(text).toContain('休晚班 1 次：1/14（店長設定）');
    expect(text).toContain('已用 2 / 3 次');
  });

  it('a one-shift person sees the sentence instead of the two choices', () => {
    const text = myDaysHtml(setup().view('ae')).replace(/<[^>]+>/g, '');
    expect(text).toContain('要休請選全天休');
    expect(text).not.toContain('已用');
  });

  it('stops a pick beyond the cap beforehand, and works against an older server', () => {
    const { off, view } = setup();
    off('a1', WED, 'early');
    const v = view('a1');
    const thu = v.days.find((d) => d.date === THU)!;
    expect(shiftOffRefusal(v, thu, 'late', 1)).toBe('');
    expect(shiftOffRefusal(v, thu, 'late', 2)).toContain('每期最多 3 次');
    expect(shiftOffRefusal(v, v.days.find((d) => d.date === EVE)!, 'early')).toContain('請選全天休');
    const old = { ...v, shiftOff: undefined, days: v.days.map((d) => ({ ...d, shiftOff: undefined })) };
    expect(myDaysHtml(old)).toContain('全天休');
    expect(shiftOffRefusal(old, old.days[0], 'early')).not.toBe('');
  });
});
