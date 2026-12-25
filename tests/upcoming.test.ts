import { describe, expect, it } from 'vitest';
import { FakeIdentityVerifier, FixedClock, InMemoryRepository, MemoryTokenService, type MemoryData } from '../src/adapters/memory/InMemoryRepository';
import { handleRequest } from '../src/app/api';
import { MANAGER_EMAIL_RULE, OWNER_EMAIL_RULE, type LoginResult } from '../src/app/auth';
import type { PeriodGrid } from '../src/app/getPeriodGrid';
import type { RegistrationView } from '../src/app/leave';
import type { WeekRoster } from '../src/app/getWeekRoster';
import { addDays, datesFrom } from '../src/domain/dates';
import type { LeaveRequest, LeaveType, Period, RosterEntry, Staff } from '../src/domain/types';
import { gridHtml } from '../web/src/grid';
import { oldUnpublishedNote, shouldRecheck } from '../web/src/offline';
import { buildStatsSheet } from '../web/src/printSheet';
import { statsTableHtml } from '../web/src/stats';
import { unpublishedDayHtml, weekSummaryHtml } from '../web/src/unpublishedView';

// Today 2026-12-24. NOW is published, NEXT has a full draft; the two periods after it have no row anywhere.
const NOW = '2026-11-30';
const NEXT = '2027-01-11';
const LATER = '2027-02-22';
const LAST = '2027-04-05';

const person = (id: string, role: Staff['role'], extra: Partial<Staff> = {}): Staff => ({
  id, name: id.toUpperCase(), shortName: id[0], role, allowedShifts: ['early', 'late'], email: `${id}@example.com`, startDate: null, endDate: null, ...extra,
});
const STAFF = [
  person('p1', 'pharmacist'),
  person('a1', 'assistant'),
  person('a2', 'assistant'),
  person('a3', 'assistant', { allowedShifts: ['early'] }), // the draft puts them on a late shift
  person('gone', 'assistant', { endDate: '2027-01-05' }), // left before NEXT, still in the draft
  person('sec', 'assistant', { rostered: false }),
];
const leave = (staffId: string, date: string, type: LeaveType, extra: Partial<LeaveRequest> = {}): LeaveRequest => ({
  id: `${staffId}-${date}`, periodId: date >= LATER ? LATER : date >= NEXT ? NEXT : NOW, staffId, date, type, status: 'approved', submittedAt: '2026-12-01T00:00:00Z', cancelledAt: null, ...extra,
});
const LEAVES = [
  leave('a1', '2027-01-12', 'special'),
  leave('a2', '2027-01-12', 'designated', { status: 'active' }),
  leave('p1', '2027-01-13', 'special', { status: 'pending' }),
  leave('a2', '2027-01-14', 'designated', { status: 'cancelled' }),
  leave('a2', '2027-02-23', 'annual'),
];
const work = (periodId: string, date: string, staffId: string, shift: RosterEntry['shift'], source: RosterEntry['source'] = 'auto'): RosterEntry => ({ periodId, date, shift, staffId, source });
const PUBLISHED = datesFrom(NOW, 42).map((d) => work(NOW, d, 'p1', 'early'));
const DRAFT = [
  ...datesFrom(NEXT, 42).flatMap((d) => [work(NEXT, d, 'p1', 'early'), work(NEXT, d, 'a3', 'late', 'manual')]),
  work(NEXT, NEXT, 'gone', 'early'),
  work(NEXT, '2027-01-15', 'a1', 'early', 'makeup'),
];
/** 補排年假 writes these from the draft's head counts. */
const DRAFT_ANNUAL = [leave('a1', '2027-01-20', 'annual', { auto: true }), leave('a2', '2027-01-21', 'annual', { auto: true })];

function setup(o: { draft?: boolean; at?: string; status?: Period['status']; rules?: Record<string, string>; data?: Partial<MemoryData> } = {}) {
  const draft = o.draft ?? true;
  const clock = new FixedClock('2026-12-24');
  clock.at(o.at ?? '2026-12-24T09:00:00+08:00');
  const repo = new InMemoryRepository({
    staff: STAFF,
    periods: [
      { id: NOW, startDate: NOW, endDate: addDays(NOW, 41), status: 'published' },
      ...(draft || o.status ? [{ id: NEXT, startDate: NEXT, endDate: addDays(NEXT, 41), status: o.status ?? ('scheduling' as const) }] : []),
    ],
    roster: [...PUBLISHED, ...(draft ? DRAFT : [])],
    leaves: [...LEAVES, ...(draft ? DRAFT_ANNUAL : [])],
    unavailability: [{ periodId: NEXT, staffId: 'a1', date: '2027-01-13', shift: 'early' }],
    specialDays: [{ date: '2027-02-05', kind: 'earlyOnly', note: '除夕', overtimeQuota: 0 }, { date: '2027-02-28', kind: 'holiday', note: '示範假日', overtimeQuota: 0 }],
    rules: { [MANAGER_EMAIL_RULE]: 'boss@example.com', [OWNER_EMAIL_RULE]: 'owner@example.com', ...o.rules },
    ...o.data,
  });
  const deps = { repo, clock, identity: new FakeIdentityVerifier(), tokens: new MemoryTokenService() };
  const raw = (who: string, action: string, params: Record<string, string> = {}) => {
    const login = handleRequest(deps, { action: 'login', idToken: `${who}@example.com` });
    if (!login.ok) throw new Error(login.error.message);
    return handleRequest(deps, { action, token: (login.data as LoginResult).token, ...params });
  };
  const get = <T>(who: string, action: string, params: Record<string, string> = {}): T => {
    const res = raw(who, action, params);
    if (!res.ok) throw new Error(res.error.code);
    return res.data as T;
  };
  const grid = (who: string, periodId?: string) => get<PeriodGrid>(who, 'periodGrid', { upcoming: '1', ...(periodId ? { periodId } : {}) });
  const week = (who: string, date: string) => get<WeekRoster>(who, 'weekRoster', { upcoming: '1', week: date });
  return { repo, clock, raw, get, grid, week };
}

const cell = (g: PeriodGrid, shift: 0 | 1, id: string, date: string) =>
  g.shifts[shift].rows.find((r) => r.staffId === id)!.cells[g.dates.findIndex((d) => d.date === date)];

const NONE = { pharmacist: false, assistant: false };

describe('a draft never reaches a colleague', () => {
  const weeks = datesFrom(NEXT, 42).filter((_, i) => i % 7 === 0);

  it('every answer is the same, byte for byte, with and without a draft', () => {
    const [w, noRow] = [setup(), setup({ draft: false })];
    for (const upcoming of [{ upcoming: '1' }, {}] as Record<string, string>[]) {
      // The timetable itself makes the Periods row; the old week notice depends on that row, not on the draft.
      const wo = upcoming.upcoming ? noRow : setup({ draft: false, status: 'registering' });
      for (const who of ['a1', 'a2', 'a3', 'p1']) {
        expect(w.raw(who, 'periodGrid', { ...upcoming, periodId: NEXT })).toEqual(wo.raw(who, 'periodGrid', { ...upcoming, periodId: NEXT }));
        expect(w.raw(who, 'periodGrid', upcoming)).toEqual(wo.raw(who, 'periodGrid', upcoming));
        for (const week of weeks) expect(w.raw(who, 'weekRoster', { ...upcoming, week })).toEqual(wo.raw(who, 'weekRoster', { ...upcoming, week }));
      }
    }
  });

  it('the grid holds no work, no counts, no statistics and nobody who is there only because of the draft', () => {
    const g = setup().grid('a1', NEXT);
    const text = JSON.stringify(g);
    for (const word of ['"on"', 'makeup', 'manual', 'GONE', 'SEC', 'auto']) expect(text).not.toContain(word);
    expect(g.shifts.map((s) => s.counts)).toEqual([[], []]);
    expect(g.shifts.every((s) => !s.mins && !s.maxs)).toBe(true);
    expect(g.stats).toEqual({ weeks: [], rows: [] });
    expect(g.shifts[0].rows.map((r) => r.staffId)).toEqual(['p1', 'a1', 'a2', 'a3']);
    expect(g.shifts[1].rows.map((r) => r.staffId)).toEqual(['p1', 'a1', 'a2']);
  });

  it('年假 placed by 補排年假 stays hidden until the roster is out, also from the person', () => {
    const s = setup();
    expect(cell(s.grid('a1', NEXT), 0, 'a1', '2027-01-20')).toEqual({ kind: 'off' });
    expect(s.week('a1', '2027-01-20').days[2].unpublished!.leave).toEqual([]);
    const out = setup({ status: 'published' });
    expect(cell(out.grid('a1', NEXT), 0, 'a1', '2027-01-20')).toEqual({ kind: 'leave', leaveType: 'annual' });
  });

  it('額滿 is the same with and without the 年假 a draft placed, even when that would fill the day', () => {
    // Cap 1: DRAFT_ANNUAL alone would fill 01-20 (a1) and 01-21 (a2) for the assistants.
    const rules = { '每日休假上限：助理平日': '1' };
    const [w, wo] = [setup({ rules }), setup({ rules, draft: false })];
    expect(w.grid('a3', NEXT)).toEqual(wo.grid('a3', NEXT));
    for (const week of weeks) expect(w.week('a3', week)).toEqual(wo.week('a3', week));
    expect(w.grid('a3', NEXT).dates.find((d) => d.date === '2027-01-20')!.full).toEqual(NONE);
    expect(w.week('a3', '2027-01-20').days[2].unpublished!.full).toEqual(NONE);
  });

  it('the status follows the timetable, not a draft made early', () => {
    const early = { at: '2026-12-10T09:00:00+08:00' };
    const status = (s: ReturnType<typeof setup>) => s.grid('a1').periods.find((p) => p.id === NEXT)!.status;
    expect(status(setup({ ...early }))).toBe(status(setup({ ...early, draft: false })));
  });
});

describe('額滿 per role on unpublished days', () => {
  const rules = { '每日休假上限：藥師': '1', '每日休假上限：助理平日': '2', '每日休假上限：助理週末': '1' };
  const fullOf = (s: ReturnType<typeof setup>, date: string) => {
    const grid = s.grid('a1', date >= LATER ? LATER : NEXT).dates.find((d) => d.date === date)!.full;
    expect(s.week('a1', date).days.find((d) => d.date === date)!.unpublished?.full).toEqual(grid); // both views agree
    return grid;
  };

  it('counts like 休假登記: waiting leave too, each role with its own cap, weekends apart; not 休早班, cancelled or 不參與排班', () => {
    const s = setup({ rules, data: { leaves: [
      ...LEAVES,
      leave('a1', '2027-01-16', 'designated'),
      leave('sec', '2027-01-14', 'annual'), leave('a1', '2027-01-14', 'designated'),
    ] } });
    expect(fullOf(s, '2027-01-12')).toEqual({ pharmacist: false, assistant: true });
    expect(fullOf(s, '2027-01-13')).toEqual({ pharmacist: true, assistant: false }); // p1 pending; a1 休早班
    expect(fullOf(s, '2027-01-14')).toEqual(NONE);
    expect(fullOf(s, '2027-01-16')).toEqual({ pharmacist: false, assistant: true }); // Saturday, cap 1
  });

  it('agrees with the 休假登記 page on every day both show', () => {
    const s = setup({ rules, draft: false, status: 'registering', at: '2026-12-10T09:00:00+08:00' });
    for (const [who, role] of [['p1', 'pharmacist'], ['a1', 'assistant']] as const) {
      const reg = s.get<RegistrationView>(who, 'registration');
      const grid = s.grid(who, reg.window.periodId);
      expect(reg.days.some((d) => d.full)).toBe(true);
      expect(reg.days.map((d) => d.full)).toEqual(grid.dates.map((d) => d.full![role]));
    }
  });

  it('never on an 加班日, before the leave cutoff, on a published roster or for the 店長', () => {
    const day = '2027-01-12';
    expect(fullOf(setup({ rules, data: { specialDays: [{ date: day, kind: 'overtime', note: '', overtimeQuota: 2 }] } }), day)).toEqual(NONE);
    expect(fullOf(setup({ rules: { ...rules, '員工可見請假起日': '2027-01-13' } }), day)).toBeUndefined();
    const out = setup({ rules, status: 'published' });
    for (const text of [JSON.stringify(out.grid('a1', NEXT)), JSON.stringify(out.week('a1', NEXT)), JSON.stringify(setup({ rules }).grid('boss', NEXT))]) expect(text).not.toContain('"full"');
  });

  it('says yes or no only: a leave waiting for approval fills the day without naming anybody', () => {
    const s = setup({ rules });
    const day = s.week('a1', '2027-01-13').days[2].unpublished!;
    expect(day.leave).toEqual([]);
    expect(day.full).toEqual({ pharmacist: true, assistant: false });
    expect(unpublishedDayHtml(s.week('a1', '2027-01-13').days[2])).toContain('藥師額滿');
    expect(unpublishedDayHtml(s.week('a1', '2027-01-13').days[2])).not.toContain('助理額滿');
  });

  it('grid page: two rows under the dates and a legend; an answer without `full` (older server) draws neither', () => {
    const g = setup({ rules }).grid('a1', NEXT);
    const html = gridHtml(g);
    expect(html.match(/hd-full/g)).toHaveLength(2); // two roles, upper table only: the grid must fit one screen
    expect(html).toContain('title="1/13 藥師休假名額已滿">額滿<');
    expect(html).toContain('title="1/12 助理休假名額已滿">額滿<');
    expect(html).toContain('休假名額已滿（含待核准）');
    const old = { ...g, dates: g.dates.map(({ full: _f, ...d }) => d) };
    expect(gridHtml(old)).not.toContain('額滿');
    expect(gridHtml(old)).not.toContain('名額已滿');
    const w = setup({ rules }).week('a1', '2027-01-13').days[2];
    const { full: _g, ...u } = w.unpublished!;
    expect(unpublishedDayHtml({ ...w, unpublished: u })).not.toContain('額滿');
  });
});

describe('unpublished periods as a calendar', () => {
  it('opens on the current period and leads to the three after it, without writing anything', () => {
    const s = setup();
    const g = s.grid('a1');
    expect(g.period.id).toBe(NOW);
    expect(g.unpublished).toBeUndefined();
    expect(g.stats.rows.length).toBeGreaterThan(0);
    expect(g.periods.map((p) => p.startDate)).toEqual([NOW, NEXT, LATER, LAST]);
    s.grid('a1', LAST);
    expect(s.repo.listPeriods().map((p) => p.id)).toEqual([NOW, NEXT]);
  });

  it('shows registered leave with its kind, 不排 marks and when the roster is due', () => {
    const g = setup().grid('a1', NEXT);
    expect(g.unpublished!.text).toMatch(/^班表尚未公佈，預計 12\/\d+（.）\d\d:\d\d 公佈$/);
    expect(cell(g, 0, 'a1', '2027-01-12')).toEqual({ kind: 'leave', leaveType: 'special' });
    expect(cell(g, 0, 'a2', '2027-01-12')).toEqual({ kind: 'leave', leaveType: 'designated' });
    expect(cell(g, 0, 'a1', '2027-01-13')).toEqual({ kind: 'unavailable' });
    expect(cell(g, 1, 'a1', '2027-01-13')).toEqual({ kind: 'off' });
    expect(cell(g, 0, 'p1', '2027-01-13')).toEqual({ kind: 'off' }); // still waiting for approval
    expect(cell(g, 0, 'a2', '2027-01-14')).toEqual({ kind: 'off' }); // cancelled
    expect(g.dates.find((d) => d.date === '2027-02-05')!.special).toEqual({ kind: 'earlyOnly', note: '除夕' });
  });

  it('a period without a Periods row is a blank calendar with special days and any leave there is', () => {
    const g = setup().grid('a1', LATER);
    expect(g.dates).toHaveLength(42);
    expect(g.dates.find((d) => d.date === '2027-02-28')!.special?.note).toBe('示範假日');
    expect(cell(g, 0, 'a2', '2027-02-23')).toEqual({ kind: 'leave', leaveType: 'annual' });
    expect(g.unpublished!.text).toMatch(/休假登記 .+ 開放/);
    const kinds = setup().grid('a1', LAST).shifts.flatMap((x) => x.rows.flatMap((r) => r.cells.map((c) => c.kind)));
    expect(new Set(kinds)).toEqual(new Set(['off']));
  });

  it('starts at the next period when the current one is before the roster cutoff', () => {
    const g = setup({ rules: { '員工可見班表起日': NEXT, '員工可見請假起日': '2027-01-13' } }).grid('a1');
    expect(g.period.id).toBe(NEXT);
    expect(g.periods.map((p) => p.startDate)).toEqual([NEXT, LATER, LAST]);
    expect(cell(g, 0, 'a1', '2027-01-12')).toEqual({ kind: 'off' }); // leave before its own cutoff
    expect(cell(g, 0, 'a1', '2027-01-13')).toEqual({ kind: 'unavailable' });
  });

  it('week view: leave and single shifts off per day; past the due time it says to look again later', () => {
    const w = setup().week('a1', NEXT);
    expect(w.notice).toMatch(/^1\/11 起的班表尚未公佈，預計 .+ 公佈$/);
    expect(w.unpublished!.publishesAt).toBeGreaterThan(0);
    expect(w.me!.shifts).toEqual([]);
    const tue = w.days[1].unpublished!;
    expect(tue.leave.map((p) => [p.id, p.leaveType])).toEqual([['a1', 'special'], ['a2', 'designated']]);
    expect(w.days[2].unpublished!.shiftOff.early.map((p) => p.id)).toEqual(['a1']);
    const late = setup({ at: '2027-01-09T09:00:00+08:00' }).week('a1', NEXT);
    expect(late.notice).toBe('1/11 起的班表尚未公佈，請稍後再看');
    expect(setup().week('a1', '2027-02-23').days[1].unpublished!.leave.map((p) => p.id)).toEqual(['a2']);
    // far ahead: no known period, still a blank calendar
    expect(setup().week('a1', '2027-09-01').days.every((d) => d.unpublished)).toBe(true);
    expect(setup({ rules: { '員工可見請假起日': '2027-01-13' } }).week('a1', NEXT).days[1].unpublished!.leave).toEqual([]);
  });
});

describe('nothing changes elsewhere', () => {
  it('published weeks and periods answer the same with and without the new parameter, but for who is off', () => {
    const s = setup({ status: 'published' });
    const week = s.week('a1', NEXT);
    expect({ ...week, days: week.days.map(({ away: _, ...d }) => d) }).toEqual(s.get('a1', 'weekRoster', { week: NEXT }));
    const { periods: _a, ...now } = s.grid('a1', NEXT);
    const { periods: _b, ...before } = s.get<PeriodGrid>('a1', 'periodGrid', { periodId: NEXT });
    expect(now).toEqual(before);
  });

  it('店長 and 主管 get exactly what they got', () => {
    const s = setup();
    for (const who of ['boss', 'owner']) {
      expect(s.grid(who, NEXT)).toEqual(s.get(who, 'periodGrid', { periodId: NEXT }));
      expect(s.week(who, NEXT)).toEqual(s.get(who, 'weekRoster', { week: NEXT }));
    }
    expect(JSON.stringify(s.grid('boss', NEXT))).toContain('"on"');
  });

  it('an older app still gets published periods only', () => {
    const s = setup();
    expect(s.get<PeriodGrid>('a1', 'periodGrid').periods.map((p) => p.id)).toEqual([NOW]);
    const res = s.raw('a1', 'periodGrid', { periodId: NEXT });
    expect(res.ok ? '' : res.error.code).toBe('NOT_FOUND');
    expect(s.get<WeekRoster>('a1', 'weekRoster', { week: NEXT }).days.some((d) => d.unpublished)).toBe(false);
  });
});

describe('the pages', () => {
  it('grid: unscheduled cells carry a dot, no 人數 row, the notice says it is not out; no statistics', () => {
    const g = setup().grid('a1', NEXT);
    const html = gridHtml(g);
    expect(html).toContain('班表尚未公佈，預計');
    expect(html).toContain('title="班表未公佈">·</td>');
    expect(html).toContain('班表未公佈（不是休假）');
    expect(html).not.toContain('人數');
    expect(html).toMatch(/lv-special/);
    expect(statsTableHtml(g)).toContain('班表公佈後才有統計');
    expect(statsTableHtml(g)).not.toContain('<table');
    expect(buildStatsSheet(g, { draft: true, printedAt: '' })).toBeNull();
    expect(gridHtml(setup().grid('a1'))).not.toContain('班表未公佈');
  });

  it('week: names of those on leave, their kind, and a summary that does not claim zero days', () => {
    const w = setup().week('a1', NEXT);
    expect(unpublishedDayHtml(w.days[1])).toContain('A1<small class="kind lv-special">特休</small>');
    expect(unpublishedDayHtml(w.days[1])).toContain('A2<small class="kind lv-designated">指定休假</small>');
    expect(unpublishedDayHtml(w.days[2])).toContain('休早班');
    expect(unpublishedDayHtml(w.days[0])).toContain('目前沒有人預排休');
    expect(weekSummaryHtml(w)).toBe('<p class="summary">你本週的預排休：二 特休；三 休早班</p>');
    expect(weekSummaryHtml(setup().week('p1', NOW))).toContain('（7 天）');
  });

  it('looks for the published roster by itself', () => {
    const min = 60_000;
    const u = { text: '', publishesAt: 100 * min };
    expect(shouldRecheck(undefined, 0, 0, 999 * min, true)).toBe(false);
    expect(shouldRecheck(u, 50 * min, 0, 52 * min, true)).toBe(true);
    expect(shouldRecheck(u, 50 * min, 0, 50.5 * min, true)).toBe(false);
    expect(shouldRecheck(u, 50 * min, 0, 99 * min, false)).toBe(false);
    expect(shouldRecheck(u, 50 * min, 0, 100 * min, false)).toBe(true);
    expect(shouldRecheck(u, 50 * min, 101 * min, 103 * min, false)).toBe(false);
    expect(shouldRecheck(u, 101 * min, 101 * min, 106 * min, false)).toBe(true);
    expect(shouldRecheck({ text: '', publishesAt: null }, 0, 0, 999 * min, false)).toBe(false);
    expect(oldUnpublishedNote(u, 99 * min)).toBe('');
    expect(oldUnpublishedNote(u, 101 * min)).toContain('可能已經公佈');
  });
});
