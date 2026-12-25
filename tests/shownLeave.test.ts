import { describe, expect, it } from 'vitest';
import { FakeIdentityVerifier, FixedClock, InMemoryRepository, MemoryTokenService } from '../src/adapters/memory/InMemoryRepository';
import { handleRequest } from '../src/app/api';
import { MANAGER_EMAIL_RULE, OWNER_EMAIL_RULE, type LoginResult } from '../src/app/auth';
import type { PeriodGrid } from '../src/app/getPeriodGrid';
import type { DayRoster, WeekRoster } from '../src/app/getWeekRoster';
import type { DayEntry } from '../src/app/leave';
import { HIDDEN_FROM_COLLEAGUES, shownKind } from '../src/app/shownLeave';
import { LEAVE_KIND_CHAR, LEAVE_KIND_LABEL } from '../src/domain/leaveKinds';
import { addDays, datesFrom } from '../src/domain/dates';
import type { FormStatus, LeaveForm, LeaveKind, LeaveRequest, LeaveType, RosterEntry, Staff } from '../src/domain/types';
import { gridHtml, gridTableHtml } from '../web/src/grid';
import { LEAVE_FILL, leaveInk, leavePaletteCss } from '../web/src/leavePalette';
import { buildRosterSheet } from '../web/src/printSheet';
import { awayHtml } from '../web/src/unpublishedView';

// Everybody sees the KIND of everybody's leave (owner 2026-12-25), and nothing else about it.
// NOW is published; NEXT is being registered. Today is Tue 2026-12-08.
const NOW = '2026-11-30';
const NEXT = '2027-01-11';
const MON = '2026-12-14';
const [TUE, WED, THU] = [1, 2, 3].map((n) => addDays(MON, n));
const NEXT_WED = '2027-01-13';

const person = (id: string, role: Staff['role'], extra: Partial<Staff> = {}): Staff => ({
  id, name: id.toUpperCase(), shortName: id[0], role, allowedShifts: ['early', 'late'], email: `${id}@example.com`, startDate: null, endDate: null, ...extra,
});
const STAFF = [person('p1', 'pharmacist'), person('a1', 'assistant'), person('a2', 'assistant'), person('a3', 'assistant'), person('sec', 'assistant', { rostered: false })];
const leave = (staffId: string, date: string, type: LeaveType, extra: Partial<LeaveRequest> = {}): LeaveRequest => ({
  id: `L-${staffId}-${date}`, periodId: date >= NEXT ? NEXT : NOW, staffId, date, type, status: 'approved', submittedAt: '2026-12-07T05:00:00Z', cancelledAt: null, ...extra,
});
/** Everything a colleague must never read about a form carries the word SECRET. */
const form = (staffId: string, date: string, kind: LeaveKind, extra: Partial<LeaveForm> = {}): LeaveForm => ({
  id: `SECRET-${staffId}-${date}`, staffId, kind, date, days: [{ date, shifts: ['early'], substitute: null }], from: null, to: null, hours: 0, dayCount: 1,
  reason: 'SECRET reason', hasProof: true, proofSeen: true, status: 'approved', returnedBy: null, overdue: true, proxy: true, submittedAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-02T00:00:00Z',
  decidedBy: 'SECRET@example.com', decidedAt: '2026-12-02T00:00:00Z', note: 'SECRET note', managerApprovedBy: 'SECRET@example.com', managerApprovedAt: '2026-12-02T00:00:00Z',
  rosterChanges: [], pay: 'half', deductAttendance: true, ownerApprovedBy: 'SECRET@example.com', ownerApprovedAt: '2026-12-02T00:00:00Z', ...extra,
});
const on = (staffId: string, date: string, shift: RosterEntry['shift']): RosterEntry => ({ periodId: date >= NEXT ? NEXT : NOW, date, shift, staffId, source: 'auto' });

function setup(o: { forms?: LeaveForm[]; leaves?: LeaveRequest[]; roster?: RosterEntry[]; rules?: Record<string, string>; draft?: boolean } = {}) {
  const clock = new FixedClock('2026-12-08');
  clock.at('2026-12-08T09:00:00+08:00');
  const repo = new InMemoryRepository({
    staff: STAFF,
    periods: [
      { id: NOW, startDate: NOW, endDate: addDays(NOW, 41), status: 'published' },
      ...(o.draft ? [{ id: NEXT, startDate: NEXT, endDate: addDays(NEXT, 41), status: 'scheduling' as const }] : []),
    ],
    roster: o.roster ?? datesFrom(NOW, 42).map((d) => on('p1', d, 'late')),
    leaves: o.leaves ?? [],
    unavailability: [
      { periodId: NOW, staffId: 'a3', date: TUE, shift: 'early' },
      { periodId: NEXT, staffId: 'a3', date: NEXT_WED, shift: 'late' },
    ],
    leaveForms: o.forms ?? [],
    rules: { [MANAGER_EMAIL_RULE]: 'boss@example.com', [OWNER_EMAIL_RULE]: 'owner@example.com', ...o.rules },
  });
  const deps = { repo, clock, identity: new FakeIdentityVerifier(), tokens: new MemoryTokenService() };
  const get = <T>(who: string, action: string, params: Record<string, string> = {}): T => {
    const login = handleRequest(deps, { action: 'login', idToken: `${who}@example.com` });
    if (!login.ok) throw new Error(login.error.message);
    const res = handleRequest(deps, { action, token: (login.data as LoginResult).token, ...params });
    if (!res.ok) throw new Error(res.error.code);
    return res.data as T;
  };
  const grid = (who: string, periodId = NOW) => get<PeriodGrid>(who, 'periodGrid', { upcoming: '1', forms: '1', periodId });
  const week = (who: string, date = MON) => get<WeekRoster>(who, 'weekRoster', { upcoming: '1', week: date });
  const day = (who: string, date: string): DayRoster => week(who, date).days.find((d) => d.date === date)!;
  /** Everything a colleague's screens load. */
  const everything = (who: string) => [
    grid(who), grid(who, NEXT), get(who, 'periodGrid'), week(who), week(who, NEXT), get(who, 'weekRoster', { week: MON }),
    get(who, 'registration'), get(who, 'dayRegistrations', { date: NEXT_WED }), get(who, 'banners'), get(who, 'yearStats'), get(who, 'myLeaveForms'),
  ];
  return { get, grid, week, day, everything };
}

const cell = (g: PeriodGrid, shift: 0 | 1, id: string, date: string) =>
  g.shifts[shift].rows.find((r) => r.staffId === id)!.cells[g.dates.findIndex((d) => d.date === date)];
const kinds = (d: DayRoster) => d.away!.leave.map((p) => [p.id, p.leaveType]);

describe('kinds of 休假登記 on the published roster', () => {
  const LEAVES = [leave('a2', TUE, 'designated', { status: 'active' }), leave('p1', WED, 'special'), leave('a2', THU, 'annual', { auto: true }), leave('a3', THU, 'special', { status: 'pending' }), leave('a3', WED, 'annual', { status: 'rejected' })];
  const s = setup({ leaves: LEAVES, roster: [on('a1', TUE, 'early')] });

  it('grid and phone week name them, for oneself and for others; waiting and rejected leave stays out', () => {
    const g = s.grid('a1');
    for (const shift of [0, 1] as const) {
      expect(cell(g, shift, 'a2', TUE)).toEqual({ kind: 'leave', leaveType: 'designated' });
      expect(cell(g, shift, 'p1', WED)).toEqual({ kind: 'leave', leaveType: 'special' });
      expect(cell(g, shift, 'a2', THU)).toEqual({ kind: 'leave', leaveType: 'annual' });
      for (const d of [WED, THU]) expect(cell(g, shift, 'a3', d)).toEqual({ kind: 'off' });
    }
    expect(kinds(s.day('a1', TUE))).toEqual([['a2', 'designated']]);
    expect(kinds(s.day('a1', WED))).toEqual([['p1', 'special']]);
    expect(kinds(s.day('a1', THU))).toEqual([['a2', 'annual']]);
    expect(s.day('a1', TUE).away!.shiftOff).toMatchObject({ early: [{ id: 'a3' }], late: [] });
  });

  it('the phone week draws them under the shifts; an answer without `away` draws nothing', () => {
    expect(awayHtml(s.day('a1', TUE))).toContain('A2<small class="kind lv-designated">指定休假</small>');
    expect(awayHtml(s.day('a1', TUE))).toContain('休早班');
    expect(awayHtml({ ...s.day('a1', TUE), away: undefined })).toBe('');
    expect(awayHtml(s.day('a1', MON))).toBe('');
  });

  it('someone who works that day after all is not listed as off', () => {
    const w = setup({ leaves: LEAVES, roster: [on('a2', TUE, 'late'), on('a3', TUE, 'early')] });
    expect(w.day('a1', TUE).away).toEqual({ leave: [], shiftOff: { early: [], late: [] } });
  });

  it('nothing before the leave cutoff', () => {
    const cut = setup({ leaves: LEAVES, forms: [form('a3', TUE, 'sick')], roster: [], rules: { '員工可見請假起日': WED } });
    expect(cut.day('a1', TUE).away).toBeUndefined();
    expect(cell(cut.grid('a1'), 0, 'a3', TUE)).toEqual({ kind: 'off' });
    expect(kinds(cut.day('a1', WED))).toEqual([['p1', 'special']]);
  });
});

describe('kinds of 請假單 on the published roster', () => {
  it('every kind reaches a colleague by name, in the cell, its legend, the image and the phone week', () => {
    for (const kind of Object.keys(LEAVE_KIND_LABEL) as LeaveKind[]) {
      const s = setup({ forms: [form('a2', TUE, kind)] });
      const g = s.grid('a1');
      expect(cell(g, 0, 'a2', TUE)).toEqual({ kind: 'leave', leaveType: kind });
      expect(cell(g, 1, 'a2', TUE)).toEqual({ kind: 'off' }); // only the shift on the form
      expect(kinds(s.day('a1', TUE))).toEqual([['a2', kind]]);
      expect(awayHtml(s.day('a1', TUE))).toContain(`>${LEAVE_KIND_LABEL[kind]}</small>`);
      const sheet = buildRosterSheet(g, { draft: false, printedAt: '' });
      const html = gridHtml(g);
      if (kind === 'special') {
        expect(html).toMatch(/<td class="[^"]*leave lv-special/); // the colour of the registered 特休
        continue;
      }
      const ch = LEAVE_KIND_CHAR[kind];
      expect(html).toMatch(new RegExp(`leave lv-form" title="A2；${LEAVE_KIND_LABEL[kind]}">${ch}</td>`));
      expect(html).toContain(`<i class="sw lv-form">${ch}</i>${LEAVE_KIND_LABEL[kind]}</span>`);
      expect(sheet.tables[0].rows.flatMap((r) => r.cells).find((c) => c.text === ch)).toMatchObject({ fill: LEAVE_FILL.unknown, color: leaveInk('unknown') });
      expect(sheet.legend.flat().find((i) => i.label === LEAVE_KIND_LABEL[kind])!.swatch).toMatchObject({ char: ch });
    }
    expect(new Set(Object.values(LEAVE_KIND_CHAR)).size).toBe(Object.keys(LEAVE_KIND_CHAR).length);
    expect(leavePaletteCss()).toContain('.grid td.leave.lv-form');
  });

  it('nothing but the kind: no reason, note, proof, pay, reviewer, id; the state cannot be told either', () => {
    const states: [FormStatus, Partial<LeaveForm>][] = [
      ['approved', {}], ['ownerPending', { pay: null, deductAttendance: null, ownerApprovedAt: null, ownerApprovedBy: null }], ['returned', { returnedBy: 'owner', note: 'SECRET other' }],
    ];
    const answers = states.map(([status, extra]) => JSON.stringify(setup({ forms: [form('a2', TUE, 'sick', { status, ...extra })] }).everything('a1')));
    expect(answers[0]).toContain('"sick"');
    expect(answers[0]).not.toMatch(/SECRET|half|deduct|proof|overdue|proxy/i);
    expect(new Set(answers).size).toBe(1);
  });

  it('a form that is waiting for the 店長, sent back, rejected, withdrawn or cancelled changes nothing', () => {
    const without = JSON.stringify(setup().everything('a1'));
    const early = { managerApprovedAt: null, managerApprovedBy: null };
    for (const [status, extra] of [['managerPending', early], ['returned', early], ['ownerPending', early], ['rejected', early], ['withdrawn', early], ['voided', {}]] as const) {
      expect(JSON.stringify(setup({ forms: [form('a2', TUE, 'sick', { status, ...extra })] }).everything('a1')), status).toBe(without);
    }
  });

  it('hours off, people not on the roster and days somebody works after all are not marked', () => {
    const without = JSON.stringify(setup().everything('a1'));
    expect(JSON.stringify(setup({ forms: [form('a2', TUE, 'personal', { from: '09:00', to: '11:00', hours: 2 }), form('sec', TUE, 'sick')] }).everything('a1'))).toBe(without);
    const back = setup({ forms: [form('a2', TUE, 'sick')], roster: [on('a2', TUE, 'early')] });
    expect(cell(back.grid('a1'), 0, 'a2', TUE)).toEqual({ kind: 'on' });
    expect(back.day('a1', TUE).away!.leave).toEqual([]);
  });

  it('off for one shift while working the other: the week says which', () => {
    const s = setup({ forms: [form('a2', TUE, 'sick')], roster: [on('a2', TUE, 'late')] });
    expect(awayHtml(s.day('a1', TUE))).toContain('病假（早班）');
  });

  it('店長 and 主管 see them on the same grid; an app that cannot draw them gets the old answer', () => {
    const s = setup({ forms: [form('a2', TUE, 'sick')] });
    for (const who of ['boss', 'owner']) expect(cell(s.grid(who), 0, 'a2', TUE)).toEqual({ kind: 'leave', leaveType: 'sick' });
    expect(s.get('a1', 'periodGrid', { upcoming: '1', periodId: NOW })).toEqual(setup().grid('a1'));
    expect(gridTableHtml(setup().grid('a1'))).not.toContain('lv-form');
  });

  it('statistics stay as they were', () => {
    expect(setup({ forms: [form('a2', TUE, 'sick')] }).grid('a1').stats).toEqual(setup().grid('a1').stats);
  });
});

describe('unpublished days and 休假登記', () => {
  it('a form or a draft on an unpublished day never shows', () => {
    const forms = [form('a2', NEXT_WED, 'sick')];
    const plain = JSON.stringify(setup({ draft: true }).everything('a1'));
    expect(JSON.stringify(setup({ draft: true, forms, roster: [...datesFrom(NOW, 42).map((d) => on('p1', d, 'late')), on('a2', NEXT_WED, 'early')] }).everything('a1'))).toBe(plain);
  });

  it('the list of a day names kinds and 休晚班, waiting leave as before, but no 年假 placed by 補排年假', () => {
    const leaves = [leave('a2', NEXT_WED, 'special', { status: 'pending' }), leave('p1', NEXT_WED, 'annual', { auto: true })];
    const s = setup({ leaves, draft: true });
    const list = (who: string) => s.get<DayEntry[]>(who, 'dayRegistrations', { date: NEXT_WED }).map((e) => [e.name, e.type, e.status]);
    expect(list('a1')).toEqual([['A2', 'special', 'pending']]);
    expect(list('boss')).toHaveLength(2);
    const days = s.get<{ days: { date: string; shiftOff: { who: unknown } }[] }>('a1', 'registration').days;
    expect(days.find((d) => d.date === NEXT_WED)!.shiftOff.who).toEqual({ early: [], late: [{ name: 'A3', role: 'assistant', isMe: false }] });
    expect(JSON.stringify([s.grid('a1', NEXT), s.week('a1', NEXT)])).not.toContain('annual');
  });
});

describe('the one place that decides', () => {
  it('hides nothing now; a listed kind goes to colleagues without its name, not to the person or the managers', () => {
    expect([...HIDDEN_FROM_COLLEAGUES]).toEqual([]);
    const hidden = new Set(['menstrual'] as const);
    expect(shownKind('menstrual', false, hidden)).toBeNull();
    expect(shownKind('menstrual', true, hidden)).toBe('menstrual');
    expect(shownKind('sick', false, hidden)).toBe('sick');
  });
});
