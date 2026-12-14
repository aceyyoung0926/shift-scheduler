import { describe, expect, it } from 'vitest';
import {
  FakeIdentityVerifier,
  FixedClock,
  InMemoryRepository,
  MemoryPhotoStore,
  MemoryTokenService,
  RecordingMailer,
} from '../src/adapters/memory/InMemoryRepository';
import type { AttendanceView } from '../src/app/attendance';
import { handleRequest, type ApiResponse } from '../src/app/api';
import { MANAGER_EMAIL_RULE, OWNER_EMAIL_RULE, type LoginResult } from '../src/app/auth';
import type { Banner } from '../src/app/banners';
import type { PeriodGrid } from '../src/app/getPeriodGrid';
import type { WeekRoster } from '../src/app/getWeekRoster';
import type { LeaveDay, LeaveFormView } from '../src/app/leaveForms';
import { publishNotices, runSchedule } from '../src/app/notify';
import type { RegistrationView } from '../src/app/leave';
import type { Deps } from '../src/app/ports';
import type { TimeBankView } from '../src/app/timeBank';
import { ruleCutoffs } from '../src/app/visibility';
import type { YearStats } from '../src/app/yearStats';
import type { AttendanceForm, LeaveForm, LeaveRequest, RosterEntry, Staff } from '../src/domain/types';
import { RULE_DEFAULTS } from '../src/app/rules';

// Today is 2027-01-12. OLD period 2026-11-30..2027-01-10 is the earlier (test) period, NEW starts 2027-01-11.
// Both are published. Colleagues must not see anything before the Rules cutoffs; the 店長 and the 主管 see all.
const OLD = '2026-11-30';
const NEW = '2027-01-11';
const DEC = '2026-12-08'; // old, before any cutoff
const JAN5 = '2027-01-05'; // between 2027-01-01 and 2027-01-11
const JAN6 = '2027-01-06';
const JAN12 = '2027-01-12';
const JAN14 = '2027-01-14';
const JPEG = 'aGVsbG8=';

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

const shift = (staffId: string, date: string, periodId = date >= NEW ? NEW : OLD, s: RosterEntry['shift'] = 'early'): RosterEntry => ({
  periodId,
  date,
  shift: s,
  staffId,
  source: 'auto',
});

const leaveRow = (staffId: string, date: string): LeaveRequest => ({
  id: `${staffId}-${date}`,
  periodId: date >= NEW ? NEW : OLD,
  staffId,
  date,
  type: 'designated',
  status: 'approved',
  submittedAt: '2026-12-01T00:00:00Z',
  cancelledAt: null,
});

const stamp = '2027-01-12T09:00:00Z';
const leaveForm = (id: string, staffId: string, date: string, status: LeaveForm['status'] = 'returned'): LeaveForm => ({
  id,
  staffId,
  kind: 'sick',
  date,
  days: [{ date, shifts: ['early'], substitute: null }],
  from: null,
  to: null,
  hours: 0,
  dayCount: 1,
  reason: '',
  hasProof: true,
  status,
  returnedBy: status === 'returned' ? 'manager' : null,
  overdue: false,
  proxy: false,
  submittedAt: stamp,
  updatedAt: stamp,
  decidedBy: null,
  decidedAt: null,
  note: '',
  managerApprovedBy: null,
  managerApprovedAt: null,
  rosterChanges: [],
  pay: null,
  deductAttendance: null,
  ownerApprovedBy: null,
  ownerApprovedAt: null,
});

const attForm = (id: string, staffId: string, date: string, status: AttendanceForm['status'] = 'returned'): AttendanceForm => ({
  id,
  staffId,
  date,
  shifts: ['early'],
  shiftStart: '07:30',
  shiftEnd: '16:00',
  lateArrival: '07:45',
  lateMinutes: 15,
  earlyLeave: null,
  earlyMinutes: 0,
  makeupDate: null,
  makeupFrom: null,
  makeupTo: null,
  makeupMinutes: 0,
  reasonKind: 'traffic',
  reason: '',
  hasProof: true,
  status,
  returnedBy: status === 'returned' ? 'manager' : null,
  overdue: false,
  proxy: false,
  submittedAt: stamp,
  updatedAt: stamp,
  decidedBy: null,
  decidedAt: null,
  note: '',
});

function setup(rules: Record<string, string> = {}) {
  const clock = new FixedClock('2027-01-12');
  clock.at('2027-01-12T09:00:00+08:00');
  const repo = new InMemoryRepository({
    staff: [person('a1', { timeBank: true }), person('a2'), person('a3')],
    periods: [
      { id: OLD, startDate: OLD, endDate: '2027-01-10', status: 'published' },
      { id: NEW, startDate: NEW, endDate: '2027-02-21', status: 'published' },
    ],
    roster: [
      shift('a1', DEC),
      shift('a1', JAN5),
      shift('a1', JAN12),
      shift('a1', JAN14),
      shift('a1', '2026-12-20'),
      shift('a2', JAN5, OLD, 'late'),
      shift('a3', JAN5),
      shift('a2', JAN12),
    ],
    leaves: [leaveRow('a2', JAN5), leaveRow('a3', DEC), leaveRow('a2', JAN14)],
    unavailability: [{ periodId: OLD, staffId: 'a3', date: JAN6, shift: 'late' }],
    attendance: [attForm('att-old', 'a1', DEC), attForm('att-jan5', 'a1', JAN5), attForm('att-new', 'a1', JAN12)],
    leaveForms: [leaveForm('lv-old', 'a1', DEC), leaveForm('lv-jan5', 'a1', JAN5), leaveForm('lv-new', 'a1', JAN12)],
    punches: [
      { staffId: 'a1', date: JAN5, clockIn: '07:28', clockOut: '15:30' },
      { staffId: 'a1', date: JAN12, clockIn: '07:28', clockOut: '15:30' },
    ],
    proofs: [
      { id: 'pr-old', formType: 'leave', formId: 'lv-old', staffId: 'a1', fileId: 'f1', uploadedAt: stamp, uploadedBy: 'a1@example.com', deletedAt: null, deletedReason: null },
      { id: 'pr-new', formType: 'leave', formId: 'lv-new', staffId: 'a1', fileId: 'f2', uploadedAt: stamp, uploadedBy: 'a1@example.com', deletedAt: null, deletedReason: null },
    ],
    rules: {
      [MANAGER_EMAIL_RULE]: 'boss@example.com',
      [OWNER_EMAIL_RULE]: 'owner@example.com',
      '預存時數起算日': '2027-01-01',
      '寄送 Email 通知': '是',
      ...rules,
    },
  });
  const photos = new MemoryPhotoStore();
  const mailer = new RecordingMailer();
  const deps: Deps = { repo, clock, identity: new FakeIdentityVerifier(), tokens: new MemoryTokenService(), photos, mailer, appUrl: 'https://example.github.io/shift-scheduler/' };
  const tokens = new Map<string, string>();
  const call = (who: string, action: string, params: Record<string, string> = {}) => {
    if (!tokens.has(who)) {
      const email = who === 'boss' ? 'boss@example.com' : `${who}@example.com`;
      tokens.set(who, (handleRequest(deps, { action: 'login', idToken: email }) as { data: LoginResult }).data.token);
    }
    return handleRequest(deps, { action, token: tokens.get(who)!, ...params });
  };
  const get = <T>(who: string, action: string, params: Record<string, string> = {}) => data<T>(call(who, action, params));
  return { clock, repo, deps, mailer, call, get };
}

function data<T>(res: ApiResponse): T {
  if (!res.ok) throw new Error(`${res.error.code}: ${res.error.message}`);
  return res.data as T;
}
const code = (res: ApiResponse) => (res.ok ? 'OK' : res.error.code);

const BOTH_1_1 = { '員工可見班表起日': '2027-01-01', '員工可見請假起日': '2027-01-11' };

describe('the two Rules cutoffs', () => {
  it('both default to 2027-01-11, also when the cells are blank or unreadable, and are seeded by setupSheets', () => {
    expect(RULE_DEFAULTS['員工可見班表起日']).toBe('2027-01-11');
    expect(RULE_DEFAULTS['員工可見請假起日']).toBe('2027-01-11');
    expect(ruleCutoffs(setup({ '員工可見班表起日': '', '員工可見請假起日': 'soon' }).deps)).toEqual({ roster: '2027-01-11', leave: '2027-01-11', forms: '2027-01-11' });
    expect(ruleCutoffs(setup({ '員工可見班表起日': '2027/01/01' }).deps).roster).toBe('2027-01-01');
  });
});

describe('week roster', () => {
  const names = (w: WeekRoster) => w.days.flatMap((d) => [...d.early, ...d.late].map((p) => `${d.date}:${p.id}`));

  it('shows colleagues nothing before the roster cutoff, however the week is asked for; managers see all', () => {
    const { get } = setup({ '員工可見班表起日': '2027-01-11', '員工可見請假起日': '2027-01-11' });
    const old = get<WeekRoster>('a1', 'weekRoster', { week: JAN5 });
    expect(names(old)).toEqual([]);
    expect(old.me?.shifts).toEqual([]);
    expect(old.days.every((d) => d.hidden)).toBe(true);
    expect(names(get<WeekRoster>('a1', 'weekRoster', { week: DEC }))).toEqual([]);
    expect(names(get<WeekRoster>('boss', 'weekRoster', { week: JAN5 }))).toContain(`${JAN5}:a1`);
    expect(names(get<WeekRoster>('owner', 'weekRoster', { week: DEC }))).toContain(`${DEC}:a1`);
    const next = get<WeekRoster>('a1', 'weekRoster', { week: JAN12 });
    expect(names(next)).toContain(`${JAN12}:a1`);
    expect(next.days.some((d) => d.hidden)).toBe(false);
  });

  it('a week that straddles the cutoff hides only the days before it', () => {
    const { get } = setup();
    const w = get<WeekRoster>('a1', 'weekRoster', { week: JAN12 }); // Mon 1/11 .. Sun 1/17: no straddle with 1/11
    expect(w.days[0].hidden).toBeUndefined();
    const s = setup({ '員工可見班表起日': '2027-01-13', '員工可見請假起日': '2027-01-13' });
    const mid = s.get<WeekRoster>('a1', 'weekRoster', { week: JAN12 });
    expect(mid.days.map((d) => !!d.hidden)).toEqual([true, true, false, false, false, false, false]);
    expect(names(mid)).not.toContain(`${JAN12}:a1`);
  });

  it('the roster cutoff alone lowers the visible roster days; leave stays out of them', () => {
    const { get } = setup(BOTH_1_1);
    const w = get<WeekRoster>('a1', 'weekRoster', { week: JAN5 });
    expect(names(w)).toContain(`${JAN5}:a1`);
    // the roster shows who works, never who is on leave: a2 is on leave 1/5 and simply is not listed
    expect(w.days.find((d) => d.date === JAN5)!.early.map((p) => p.id)).toEqual(['a1', 'a3']);
    expect(JSON.stringify(w)).not.toMatch(/leave|休/);
  });
});

describe('period grid and stats', () => {
  it('colleagues cannot open, list or ask by id for a period wholly before the roster cutoff', () => {
    const { call, get } = setup({ '員工可見班表起日': '2027-01-11', '員工可見請假起日': '2027-01-11' });
    const grid = get<PeriodGrid>('a1', 'periodGrid');
    expect(grid.period.id).toBe(NEW);
    expect(grid.periods.map((p) => p.id)).toEqual([NEW]);
    expect(code(call('a1', 'periodGrid', { periodId: OLD }))).toBe('NOT_FOUND');
    expect(get<PeriodGrid>('boss', 'periodGrid', { periodId: OLD }).dates[0].date).toBe(OLD);
  });

  it('lowering only the roster cutoff shows those days, with no leave or 不排 marker before the leave cutoff', () => {
    const { get } = setup(BOTH_1_1);
    const grid = get<PeriodGrid>('a1', 'periodGrid', { periodId: OLD });
    expect(grid.dates[0].date).toBe('2027-01-01');
    expect(grid.period.startDate).toBe('2027-01-01');
    expect(grid.periods.find((p) => p.id === OLD)!.startDate).toBe('2027-01-01');
    const i5 = grid.dates.findIndex((d) => d.date === JAN5);
    const cells = (shiftIdx: number, id: string) => grid.shifts[shiftIdx].rows.find((r) => r.staffId === id)!.cells[i5];
    expect(cells(0, 'a1')).toEqual({ kind: 'on' });
    expect(cells(0, 'a2')).toEqual({ kind: 'off' }); // on leave that day, shown as simply not on shift
    const i6 = grid.dates.findIndex((d) => d.date === JAN6);
    expect(grid.shifts[1].rows.find((r) => r.staffId === 'a3')!.cells[i6]).toEqual({ kind: 'off' }); // not the "不排" mark
    expect(JSON.stringify(grid)).not.toContain('"leave"');
    expect(JSON.stringify(grid.stats)).not.toContain(DEC);
    // the 店長 still sees the markers
    const boss = get<PeriodGrid>('boss', 'periodGrid', { periodId: OLD });
    expect(boss.shifts[0].rows.find((r) => r.staffId === 'a2')!.cells[boss.dates.findIndex((d) => d.date === JAN5)]).toMatchObject({ kind: 'leave' });
  });

  it('leave markers appear once both cutoffs allow them', () => {
    const { get } = setup({ '員工可見班表起日': '2027-01-01', '員工可見請假起日': '2027-01-01' });
    const grid = get<PeriodGrid>('a1', 'periodGrid', { periodId: OLD });
    expect(grid.shifts[0].rows.find((r) => r.staffId === 'a2')!.cells[grid.dates.findIndex((d) => d.date === JAN5)]).toMatchObject({ kind: 'leave' });
  });

  it('year stats count only what the colleague may see', () => {
    const approveAll = (s: ReturnType<typeof setup>) =>
      s.repo.updateAttendance(s.repo.listAttendance('2026-01-01', '2027-12-31').map((f) => ({ ...f, status: 'approved' as const })));
    const openS = setup();
    approveAll(openS);
    const open = openS.get<YearStats>('a1', 'yearStats', { year: '2027' });
    expect(open.rows[0].totalDays).toBe(3);
    expect(open.attendance[0].lateCount).toBe(2);

    const s = setup({ '員工可見班表起日': '2027-01-11', '員工可見請假起日': '2027-01-11' });
    approveAll(s);
    const hidden = s.get<YearStats>('a1', 'yearStats', { year: '2027' });
    expect(hidden.rows[0].totalDays).toBe(2);
    expect(hidden.attendance[0].lateCount).toBe(1); // only the form dated 1/12
    expect(s.get<YearStats>('a1', 'yearStats', { year: '2026' }).rows[0].totalDays).toBe(0);
    expect(s.get<YearStats>('boss', 'yearStats', { year: '2027' }).rows.find((r) => r.staffId === 'a1')!.totalDays).toBe(3);
  });
});

describe('leave registration and overtime', () => {
  it('a colleague cannot ask for a day outside the registration window, nor cancel old leave by id', () => {
    const { call, get } = setup();
    expect(code(call('a2', 'dayRegistrations', { date: JAN5 }))).toBe('INVALID_DATE');
    expect(code(call('a2', 'dayOvertime', { date: JAN5 }))).toBe('INVALID_DATE');
    expect(code(call('a2', 'cancelLeave', { leaveId: `a2-${JAN5}` }))).toBe('NOT_FOUND');
    expect(code(call('a2', 'registerLeave', { date: JAN5 }))).not.toBe('OK');
    const view = get<RegistrationView>('a2', 'registration');
    expect(view.days.every((d) => d.date >= '2027-01-11')).toBe(true);
  });

  it('the registration calendar leaves out days before the leave cutoff', () => {
    const { get } = setup({ '員工可見請假起日': '2027-03-01', '員工可見班表起日': '2027-03-01' });
    const view = get<RegistrationView>('a2', 'registration');
    expect(view.days.every((d) => d.date >= '2027-03-01')).toBe(true);
  });
});

describe('請假單', () => {
  it('lists, opens and changes only what is dated from the leave cutoff on', () => {
    const { call, get } = setup(BOTH_1_1);
    expect(get<LeaveFormView[]>('a1', 'myLeaveForms').map((f) => f.id)).toEqual(['lv-new']);
    // old date: day lookup, submit, and by-id changes
    expect(code(call('a1', 'leaveFormDay', { date: DEC }))).toBe('INVALID_DATE');
    expect(code(call('a1', 'leaveFormDay', { date: JAN5 }))).toBe('INVALID_DATE'); // roster cutoff 1/1 is not enough: leave cutoff is 1/11
    expect(code(call('a1', 'submitLeaveForm', { kind: 'sick', dates: JAN5 }))).toBe('INVALID_DATE');
    expect(code(call('a1', 'withdrawLeaveForm', { formId: 'lv-old' }))).toBe('NOT_FOUND');
    expect(code(call('a1', 'withdrawLeaveForm', { formId: 'lv-jan5' }))).toBe('NOT_FOUND');
    expect(code(call('a1', 'resubmitLeaveForm', { formId: 'lv-old', kind: 'sick', dates: JAN14 }))).toBe('NOT_FOUND');
    expect(code(call('a1', 'withdrawLeaveForm', { formId: 'lv-new' }))).toBe('OK');
    expect(get<LeaveDay>('a1', 'leaveFormDay', { date: JAN12 }).date).toBe(JAN12);
  });

  it('a resubmit cannot move a form onto an old date', () => {
    const { call } = setup(BOTH_1_1);
    expect(code(call('a1', 'resubmitLeaveForm', { formId: 'lv-new', kind: 'sick', dates: DEC }))).toBe('INVALID_DATE');
  });

  it('the 店長 and the 主管 still see every form', () => {
    const { get } = setup();
    expect(get<{ forms: LeaveFormView[] }>('boss', 'adminLeaveForms', { month: '2026-12' }).forms.map((f) => f.id)).toContain('lv-old');
    expect(get<LeaveFormView[]>('a1', 'myLeaveForms')).toHaveLength(3); // no cutoff in force
  });
});

describe('出勤異常', () => {
  it('lists, opens and changes only what is dated from the cutoff on', () => {
    const { call, get } = setup(BOTH_1_1);
    expect(get<AttendanceView[]>('a1', 'myAttendance').map((f) => f.id)).toEqual(['att-new']);
    expect(code(call('a1', 'attendanceDay', { date: DEC }))).toBe('INVALID_DATE');
    expect(code(call('a1', 'attendanceDay', { date: JAN5 }))).toBe('INVALID_DATE');
    expect(code(call('a1', 'submitAttendance', { date: JAN5, late: '07:45', reasonKind: 'traffic' }))).toBe('INVALID_DATE');
    expect(code(call('a1', 'withdrawAttendance', { formId: 'att-old' }))).toBe('NOT_FOUND');
    expect(code(call('a1', 'resubmitAttendance', { formId: 'att-old', date: JAN12, late: '07:45', reasonKind: 'traffic' }))).toBe('NOT_FOUND');
    expect(code(call('a1', 'resubmitAttendance', { formId: 'att-new', date: DEC, late: '07:45', reasonKind: 'traffic' }))).toBe('INVALID_DATE');
    expect(get<{ enabled?: boolean }>('a1', 'attendanceDay', { date: JAN12 })).toBeTruthy();
  });

  it('the home banner does not count a returned old form', () => {
    const open = setup().get<Banner[]>('a1', 'banners').find((b) => b.kind === 'returned');
    expect(open?.text).toContain('3');
    const { get } = setup(BOTH_1_1);
    const texts = get<Banner[]>('a1', 'banners').filter((b) => b.kind === 'returned').map((b) => b.text);
    expect(texts.join()).toContain('1 張出勤異常');
    expect(texts.join()).toContain('1 張請假單');
  });
});

describe('證明照片', () => {
  it('colleagues cannot fetch, add or remove a photo of a form before the cutoff, even by id', () => {
    const { call, get, deps } = setup(BOTH_1_1);
    const store = deps.photos!;
    void store;
    const res = call('a1', 'proofPhoto', { proofId: 'pr-old' });
    expect(code(res)).toBe('NOT_FOUND');
    expect(res.ok ? '' : res.error.message).toBe('找不到這張照片');
    expect(code(call('a1', 'removeProof', { proofId: 'pr-old' }))).toBe('NOT_FOUND');
    expect(code(call('a1', 'addProof', { formType: 'leave', formId: 'lv-old', mimeType: 'image/jpeg', data: JPEG }))).toBe('NOT_FOUND');
    // the 店長 gets past the date check (the photo file itself is not in the fake store)
    const boss = call('boss', 'proofPhoto', { proofId: 'pr-old' });
    expect(boss.ok ? '' : boss.error.message).toBe('雲端硬碟找不到這張照片');
    void get;
  });
});

describe('預存時數', () => {
  it('lists ledger lines only from the cutoff on; the 店長 sees them all', () => {
    const { get } = setup(BOTH_1_1);
    const dates = (v: TimeBankView) => v.account!.lines.map((l) => l.date);
    expect(dates(get<TimeBankView>('a1', 'myTimeBank')).every((d) => d >= '2027-01-11')).toBe(true);
    const open = setup();
    expect(dates(open.get<TimeBankView>('a1', 'myTimeBank'))).toContain(JAN5);
    const all = get<{ accounts: { lines: { date: string }[] }[] }>('boss', 'adminTimeBank');
    expect(all.accounts[0].lines.map((l) => l.date)).toContain(JAN5);
  });
});

describe('emails', () => {
  it('a colleague is not mailed about a form dated before the cutoff; the 店長 still is', () => {
    const { call, mailer } = setup(BOTH_1_1);
    // the 店長 files an old late arrival for a1: a1 would normally hear that it is approved
    expect(code(call('boss', 'adminFileAttendance', { staffId: 'a1', date: '2026-12-20', late: '07:45', reasonKind: 'traffic' }))).toBe('OK');
    expect(mailer.sent.filter((m) => m.to === 'a1@example.com')).toEqual([]);
    expect(code(call('boss', 'adminFileAttendance', { staffId: 'a1', date: JAN14, late: '07:45', reasonKind: 'traffic' }))).toBe('OK');
    expect(mailer.sent.filter((m) => m.to === 'a1@example.com')).toHaveLength(1);
  });

  it('a roster or registration notice for a period before the cutoff is never produced', () => {
    const { deps, repo } = setup({ '員工可見班表起日': '2027-01-11', '員工可見請假起日': '2027-01-11' });
    const old = repo.listPeriods().find((p) => p.id === OLD)!;
    expect(publishNotices(deps, old, 'https://example.github.io/shift-scheduler/')).toEqual([]);
    expect(publishNotices(deps, repo.listPeriods().find((p) => p.id === NEW)!, 'https://example.github.io/shift-scheduler/').length).toBeGreaterThan(0);
    void runSchedule;
  });
});
