import { coordinationNoticeKey } from '../app/coordinationMail';
import { addDays, datesFrom, mondayOf, weekdayIndex } from '../domain/dates';
import type { AttendanceForm, Coordination, IsoDate, LeaveForm, LeaveKind, LeaveRequest, LeaveType, Period, Punch, RosterEntry, ShiftCode, ShiftUnavailability, SpecialDay, Staff } from '../domain/types';
import type { MemoryData } from '../adapters/memory/InMemoryRepository';

// Obviously fictional staff for demos and the T1 tracer bullet. The repo is
// public: never replace these with real people.
const PHARMACISTS = [
  ['白熊', '熊'],
  ['灰狼', '狼'],
  ['紅狐', '狐'],
] as const;
const ASSISTANTS = [
  ['小鹿', '鹿'],
  ['小兔', '兔'],
  ['小貓', '貓'],
  ['小狗', '狗'],
  ['小羊', '羊'],
  ['小馬', '馬'],
  ['小豬', '豬'],
  ['小雞', '雞'],
  ['小鴨', '鴨'],
] as const;

export const DEMO_STAFF: Staff[] = [
  ...PHARMACISTS.map(([name, shortName], i): Staff => ({
    id: `p${i + 1}`,
    name,
    shortName,
    role: 'pharmacist',
    allowedShifts: ['early', 'late'],
    email: `pharmacist${i + 1}@example.com`,
    startDate: null,
    endDate: null,
  })),
  ...ASSISTANTS.map(([name, shortName], i): Staff => ({
    id: `a${i + 1}`,
    name,
    shortName,
    role: 'assistant',
    // One early-only and one late-only assistant, like the real team.
    allowedShifts: i === 1 ? ['early'] : i === 8 ? ['late'] : ['early', 'late'],
    email: `assistant${i + 1}@example.com`,
    startDate: null,
    endDate: null,
  })),
];

const PERIOD_DAYS = 42;

/**
 * A published 6-week demo period starting on the Monday of `anchor`'s week,
 * filled by a simple rotation. It is display data, not a valid schedule.
 */
export function buildDemoData(anchor: IsoDate): MemoryData {
  const start = mondayOf(anchor);
  const period: Period = {
    id: start,
    startDate: start,
    endDate: addDays(start, PERIOD_DAYS - 1),
    status: 'published',
  };
  const pharmacists = DEMO_STAFF.filter((s) => s.role === 'pharmacist');
  const assistants = DEMO_STAFF.filter((s) => s.role === 'assistant');
  const roster: RosterEntry[] = [];

  datesFrom(start, PERIOD_DAYS).forEach((date, i) => {
    const add = (staffId: string, shift: ShiftCode) =>
      roster.push({ periodId: period.id, date, shift, staffId, source: 'import' });

    add(pharmacists[i % 3].id, 'early');
    add(pharmacists[(i + 1) % 3].id, 'late');

    const weekend = weekdayIndex(date) >= 5;
    const need = { early: weekend ? 2 : 3, late: 2 };
    const rotated = [...assistants.slice(i % 9), ...assistants.slice(0, i % 9)];
    const used = new Set<string>();
    for (const shift of ['early', 'late'] as const) {
      for (const a of rotated) {
        if (need[shift] === 0) break;
        if (used.has(a.id) || !a.allowedShifts.includes(shift)) continue;
        used.add(a.id);
        need[shift]--;
        add(a.id, shift);
      }
    }
  });

  // Special days in the next period, so the leave calendar shows each kind.
  const next = addDays(start, PERIOD_DAYS);
  const quota = 3;
  const specialDays: SpecialDay[] = [
    { date: addDays(next, 9), kind: 'holiday', note: '示範假日', overtimeQuota: quota },
    { date: addDays(next, 18), kind: 'earlyOnly', note: '除夕', overtimeQuota: quota },
    { date: addDays(next, 19), kind: 'overtime', note: '初一', overtimeQuota: quota },
    { date: addDays(next, 20), kind: 'overtime', note: '初二', overtimeQuota: quota },
  ];

  // 預存時數 demo: a1 (小鹿) banks time on two 補班 days and leaves 30 minutes
  // early on every early shift of the first two weeks. The ledger starts at the period start.
  const staff = DEMO_STAFF.map((s) => (s.id === 'a1' ? { ...s, timeBank: true } : s));
  const punches: Punch[] = [];
  const worked = new Set(roster.filter((e) => e.staffId === 'a1').map((e) => e.date));
  const offDays = datesFrom(start, PERIOD_DAYS).filter((d) => d < addDays(start, 14) && !worked.has(d));
  for (const date of offDays.slice(0, 2)) {
    roster.push({ periodId: period.id, date, shift: 'early', staffId: 'a1', source: 'makeup' });
    punches.push({ staffId: 'a1', date, clockIn: '07:25', clockOut: '12:40' });
  }
  for (const e of roster) {
    if (e.staffId !== 'a1' || e.source === 'makeup' || e.date >= addDays(start, 14)) continue;
    punches.push(
      e.shift === 'early'
        ? { staffId: 'a1', date: e.date, clockIn: '07:28', clockOut: '15:30' }
        : { staffId: 'a1', date: e.date, clockIn: '14:58', clockOut: '23:02' },
    );
  }

  // Stats demo (V7): a few decided forms in the first two weeks. Hourly leave only,
  // so the roster needs no change.
  const firstDay = (staffId: string, nth: number) =>
    roster.filter((e) => e.staffId === staffId && e.source !== 'makeup' && e.date < addDays(start, 14))[nth];
  const stamp = `${start}T09:00:00+08:00`;
  const decided = { hasProof: false, status: 'approved' as const, returnedBy: null, overdue: false, proxy: false, submittedAt: stamp, updatedAt: stamp, decidedBy: 'manager@example.com', decidedAt: stamp, note: '' };
  const hourly = (id: string, staffId: string, nth: number, kind: LeaveKind, hours: number, pay: LeaveForm['pay'], deduct: boolean): LeaveForm => {
    const e = firstDay(staffId, nth);
    const from = e.shift === 'early' ? '08:00' : '15:00';
    const to = `${String(Number(from.slice(0, 2)) + hours).padStart(2, '0')}:00`;
    return {
      id, staffId, kind, date: e.date, days: [{ date: e.date, shifts: [e.shift], substitute: null }], from, to, hours, dayCount: hours / 8, reason: '示範',
      ...decided, managerApprovedBy: 'manager@example.com', managerApprovedAt: stamp, rosterChanges: [],
      pay, deductAttendance: deduct, ownerApprovedBy: 'owner@example.com', ownerApprovedAt: stamp,
    };
  };
  // Whole shifts off by 請假單 in the third week: the person is off the roster and the cell says which kind.
  const wholeDay = (id: string, staffId: string, kind: LeaveKind, from: number, pay: LeaveForm['pay']): LeaveForm => {
    const i = roster.findIndex((e) => e.staffId === staffId && e.source !== 'makeup' && e.date >= addDays(start, from));
    const [entry] = roster.splice(i, 1);
    return {
      id, staffId, kind, date: entry.date, days: [{ date: entry.date, shifts: [entry.shift], substitute: null }], from: null, to: null, hours: 0, dayCount: 1, reason: '示範',
      ...decided, managerApprovedBy: 'manager@example.com', managerApprovedAt: stamp, rosterChanges: [{ date: entry.date, shift: entry.shift, substitute: null, entry, at: stamp }],
      pay, deductAttendance: false, ownerApprovedBy: 'owner@example.com', ownerApprovedAt: stamp,
    };
  };
  const leaveForms = [
    wholeDay('LF-demo-4', 'a5', 'sick', 14, 'half'), wholeDay('LF-demo-5', 'a7', 'prenatal', 15, 'full'), wholeDay('LF-demo-6', 'a8', 'personal', 16, 'none'), wholeDay('LF-demo-7', 'a6', 'menstrual', 19, 'half'),
    hourly('LF-demo-1', 'a1', 0, 'personal', 4, 'none', true), hourly('LF-demo-2', 'a1', 1, 'sick', 3, 'half', true), hourly('LF-demo-3', 'p2', 0, 'compTime', 2, 'full', false)];
  const exception = (id: string, staffId: string, nth: number, m: { late?: number; early?: number; makeup?: number }): AttendanceForm => {
    const e = firstDay(staffId, nth);
    // Default 時段組 times; "HH:MM" plus minutes.
    const [start, end] = e.shift === 'early' ? ['07:30', '16:00'] : ['15:00', '23:00'];
    const plus = (t: string, n: number) => {
      const x = Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5)) + n;
      return `${String(Math.floor(x / 60)).padStart(2, '0')}:${String(x % 60).padStart(2, '0')}`;
    };
    return {
      id, staffId, date: e.date, shifts: [e.shift], shiftStart: start, shiftEnd: end,
      lateArrival: m.late ? plus(start, m.late) : null, lateMinutes: m.late ?? 0,
      earlyLeave: m.early ? plus(end, -m.early) : null, earlyMinutes: m.early ?? 0,
      // Made up the next day, after the same shift.
      makeupDate: m.makeup ? addDays(e.date, 1) : null, makeupFrom: m.makeup ? end : null, makeupTo: m.makeup ? plus(end, m.makeup) : null,
      makeupMinutes: m.makeup ?? 0,
      reasonKind: 'traffic', reason: '示範', ...decided,
    };
  };
  const attendance = [exception('AT-demo-1', 'a1', 2, { late: 10 }), exception('AT-demo-2', 'a3', 0, { early: 30, makeup: 20 }),
    // Waits for the 店長 or the 主管.
    { ...exception('AT-demo-3', 'a1', 3, { late: 15 }), status: 'managerPending' as const, decidedBy: null, decidedAt: null },
  ];

  // 主管不在: one past day, this morning (the demo's today is 10 days after `anchor`), an afternoon and a whole day later.
  const away = (date: string, from: string | null, to: string | null, note: string, n: number) =>
    ({ id: `away-${date}-${n}`, date, from, to, note, updatedAt: `${start}T00:00:00Z` });
  const ownerAway = [
    away(addDays(start, 5), null, null, '進修課程', 1),
    away(addDays(anchor, 10), '09:00', '12:00', '', 1),
    away(addDays(start, 15), '14:00', '17:30', '拜訪廠商', 2),
    away(addDays(start, 17), null, null, '', 1),
  ];
  // 手機核准: a first phone, the 店長本人's own first phone (the 主管 decides it), a change of phone
  // (主管 only), and one already approved.
  const ask = (id: string, staffId: string, n: number, kind: 'first' | 'change', device: string, checkCode: string, decided = false) => ({
    id,
    staffId,
    staffName: staff.find((s) => s.id === staffId)!.name,
    requestedAt: `${addDays(start, n)}T05:44:12.000Z`,
    kind,
    device,
    checkCode,
    status: decided ? ('approved' as const) : ('pending' as const),
    decidedBy: decided ? 'p1' : null,
    decidedAt: decided ? `${addDays(start, n)}T06:00:00.000Z` : null,
  });
  const bindingRequests = [
    ask('101', 'a3', 8, 'first', 'iPhone · Safari', '4821'),
    ask('102', 'p1', 9, 'first', 'Android · Chrome', '1957'),
    ask('103', 'a1', 9, 'change', 'Android · Chrome', '7340'),
    ask('99', 'a2', 1, 'first', 'Android · Chrome', '2206', true),
  ];
  // One of every kind of leave, in this period and the next, so every table shows each colour
  // (指定休假 / 特休 / 年假). Everybody sees the kind.
  const leaves: LeaveRequest[] = [];
  const leave = (periodId: string, staffId: string, date: IsoDate, type: LeaveType) =>
    leaves.push({ id: `L-demo-${leaves.length + 1}`, periodId, staffId, date, type, status: 'approved', submittedAt: `${start}T01:00:00Z`, cancelledAt: null });
  const kinds: LeaveType[] = ['designated', 'special', 'annual'];
  const demoStaff = ['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'p1', 'p2'];
  demoStaff.forEach((id, i) => {
    for (let n = 0; n < 3; n++) leave(next, id, addDays(next, 2 + i + n * 7), kinds[(i + n) % 3]);
    // This period: roster days of that person are replaced by the leave cell in the grids.
    leave(period.id, id, addDays(start, 20 + i), kinds[i % 3]);
  });
  // 協調需求 on full pharmacist days of the next period (cap 1): one waits for p1, one for the 店長 / 主管.
  const coordination = (staffId: string, date: IsoDate, message: string, refused: boolean): Coordination => {
    const held = leaves.find((l) => l.date === date && l.staffId.startsWith('p'))!;
    return {
      id: `CO-demo-${staffId}-${date}`, periodId: next, staffId, date, type: 'designated', message, status: refused ? 'escalated' : 'asking', reason: refused ? 'refused' : null,
      submittedAt: `${addDays(start, 10)}T01:00:00Z`, expiresAt: `${addDays(start, 20)}T01:00:00Z`,
      asks: [{ staffId: held.staffId, leaveId: held.id, answer: refused ? 'refused' : 'waiting', at: refused ? `${addDays(start, 10)}T02:00:00Z` : null }], decidedBy: null, decidedAt: null,
    };
  };
  const coordinations = [coordination('p3', addDays(next, 8), '那天家裡有喜事，拜託了', false), coordination('p3', addDays(next, 16), '要陪家人回診', true)];
  const notices = coordinations.flatMap((c) => c.asks.map((a) => ({ key: coordinationNoticeKey(c, a.staffId), at: c.submittedAt, subject: '' })));
  // 不排此班 (not leave), so the grids show it next to every kind of leave.
  const unavailability: ShiftUnavailability[] = [];
  for (const [id, n, shift] of [['a3', 4, 'late'], ['a4', 5, 'early'], ['p3', 6, 'late'], ['a7', 9, 'early']] as const) {
    unavailability.push({ periodId: next, staffId: id, date: addDays(next, n), shift });
    unavailability.push({ periodId: period.id, staffId: id, date: addDays(start, 24 + n), shift });
  }
  return { staff, periods: [period], roster, leaves, coordinations, notices, unavailability, specialDays, punches, leaveForms, attendance, ownerAway, bindingRequests, rules: { '預存時數起算日': start } };
}
