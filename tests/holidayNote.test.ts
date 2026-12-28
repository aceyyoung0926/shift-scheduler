import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FakeIdentityVerifier, FixedClock, InMemoryRepository, MemoryTokenService } from '../src/adapters/memory/InMemoryRepository';
import { getPeriodGrid } from '../src/app/getPeriodGrid';
import { addDays, datesFrom } from '../src/domain/dates';
import { autoPublishCheck } from '../src/scheduler/autoPublishCheck';
import { reviewRoster } from '../src/scheduler/review';
import { schedule } from '../src/scheduler/schedule';
import { input, MONDAY, TEAM } from './scheduler/fixtures';
import type { PeriodGrid } from '../src/app/getPeriodGrid';
import type { WeekRoster } from '../src/app/getWeekRoster';
import type { SpecialDayKind } from '../src/domain/types';
import { sampleGrid, samplePreLeave } from '../web/src/appearanceSample';
import { gridHtml, gridTableHtml } from '../web/src/grid';
import { NEW_YEAR_DAYS, OFFICIAL, holidayLegend, holidayNoteHtml, holidayNotes, newYearRule, type NoteDay } from '../web/src/holidayNote';
import { RosterCache, type KeyValueStore } from '../web/src/offline';
import { buildPreLeaveSheet } from '../web/src/preLeaveSheet';
import { buildRosterSheet } from '../web/src/printSheet';
import { legendItems } from '../web/src/rosterCell';
import { loadWeekHolidays, weekNoteDays } from '../web/src/weekHolidays';

// Owner 2026-12-27: 「有國定假日請在下方註釋出顯示出是什麼假日」.

const day = (date: string, note: string, kind: SpecialDayKind = 'holiday'): NoteDay => ({ date, special: { kind, note } });

describe('holidayNotes', () => {
  it('lists the date and the name from the SpecialDays tab', () => {
    expect(holidayNotes([day('2026-12-25', '行憲紀念日'), { date: '2026-12-26', special: null }, day('2027-01-01', '元旦')])).toEqual(['12/25 行憲紀念日', '1/1 元旦']);
  });

  it('shows nothing without a holiday', () => {
    expect(holidayNotes([{ date: '2027-01-02', special: null }, { date: '2027-01-03' }])).toEqual([]);
    expect(holidayNoteHtml([{ date: '2027-01-02', special: null }])).toBe('');
    expect(holidayLegend([])).toEqual([]);
  });

  it('除夕 (只開早班) and 初一／初二 (加班日) are holidays too; 春節 is one range', () => {
    expect(holidayNotes([day('2027-02-05', '除夕', 'earlyOnly'), day('2027-02-06', '春節初一', 'overtime'), day('2027-02-07', '初二', 'overtime')])).toEqual(['2/5 除夕', '2/6–2/7 春節初一、初二']);
    expect(holidayNotes([day('2027-02-06', '初一'), day('2027-02-07', '初二'), day('2027-02-08', '初三')])).toEqual(['2/6–2/8 春節初一～初三']);
  });

  it('a 只開早班 or 加班日 set on an ordinary day is not called a holiday', () => {
    expect(holidayNotes([day('2027-01-20', '盤點', 'earlyOnly'), day('2027-01-21', '', 'overtime')])).toEqual([]);
    expect(holidayNotes([day('2027-02-04', '盤點', 'earlyOnly')])).toEqual(['2/4 小年夜']); // but the day itself is one
  });

  it('補假 is never listed, in whatever words the sheet has it (owner 2026-12-28); the holiday itself is', () => {
    expect(holidayNotes([day('2027-02-09', '補假'), day('2027-02-10', '')])).toEqual([]);
    expect(holidayNotes([day('2027-12-31', '補假'), day('2028-01-01', '元旦')])).toEqual(['1/1 元旦']);
    expect(holidayNotes([day('2027-02-28', '和平紀念日'), day('2027-03-01', '228補假')])).toEqual(['2/28 和平紀念日']);
    expect(holidayNotes([day('2030-05-02', '補假'), day('2027-02-09', '盤點', 'earlyOnly')])).toEqual([]);
    expect(holidayNoteHtml([day('2027-03-01', '補假')])).toBe('');
  });

  it('a gap splits a range; a name nobody gave reads 國定假日', () => {
    expect(holidayNotes([day('2030-05-01', ''), day('2030-05-03', '')])).toEqual(['5/1 國定假日', '5/3 國定假日']);
  });

  it('escapes what the sheet says', () => {
    expect(holidayNoteHtml([day('2027-01-01', '<b>元旦')])).not.toContain('<b>元旦');
  });
});

const plain = (start: string, n: number): NoteDay[] => datesFrom(start, n).map((date) => ({ date, special: null }));

describe('holidays of the government calendar that SpecialDays does not have', () => {
  it('are listed too, one line per day; the name in SpecialDays wins', () => {
    const own: Record<string, NoteDay> = Object.fromEntries(
      [day('2027-02-05', '除夕', 'earlyOnly'), day('2027-02-06', '春節初一', 'overtime'), day('2027-02-07', '春節初二', 'overtime')].map((d) => [d.date, d]),
    );
    expect(holidayNotes(plain('2027-01-11', 42).map((d) => own[d.date] ?? d))).toEqual(['2/4 小年夜', '2/5 除夕', '2/6–2/8 春節初一～初三']);
    expect(holidayNotes([day('2027-02-28', '二二八紀念日')])).toEqual(['2/28 二二八紀念日']);
    expect(holidayNotes(plain('2027-02-22', 42))).toEqual(['2/28 和平紀念日', '4/4 兒童節']);
  });

  it('all of 2026 and 2027: every holiday, no 補假', () => {
    const listed = holidayNotes(plain('2026-01-01', 730));
    expect(listed.join()).not.toContain('補假');
    const holidays = Object.values(OFFICIAL).filter((n) => !n.includes('補假'));
    expect(holidays).toHaveLength(32);
    expect(listed).toHaveLength(32 - 4); // 初一～初三 is one line, twice
  });

  it('are words in the note only: no 假 tag, no colour, no 特殊日 row, counts and statistics as before', () => {
    const start = '2027-02-22';
    const repo = new InMemoryRepository({
      staff: TEAM, periods: [{ id: 'P', startDate: start, endDate: addDays(start, 41), status: 'published' }], specialDays: [],
      roster: datesFrom(start, 42).map((date) => ({ periodId: 'P', date, shift: 'early' as const, staffId: TEAM[0].id, source: 'auto' as const })),
    });
    const deps = { repo, clock: new FixedClock(start), identity: new FakeIdentityVerifier(), tokens: new MemoryTokenService() };
    const viewer = { email: 'boss@example.com', staffId: null, name: '店長', isAdmin: true, isOwner: false };
    const grid = getPeriodGrid(deps, viewer, { periodId: 'P' });
    const before = structuredClone(grid);

    const html = gridHtml(grid);
    expect(html).toContain('<span>2/28 和平紀念日</span>');
    const sheet = buildRosterSheet(grid, { draft: false, printedAt: '' });
    expect(sheet.legend.flat().map((i) => i.label)).toContain('國定假日：2/28 和平紀念日');
    expect(gridTableHtml(grid)).not.toMatch(/特殊日|class="sp |ot-day|shift-closed/);
    expect(legendItems(grid, { showManual: true }).map((i) => i.label).join()).not.toContain('國定假日');

    expect(grid).toEqual(before); // drawing changes nothing
    expect(grid.dates.every((d) => d.special === null)).toBe(true);
    expect(grid.stats.rows.every((r) => r.holidayDays === 0 && r.overtimeDays === 0)).toBe(true);
    expect(repo.listSpecialDays('2026-01-01', '2027-12-31')).toEqual([]);
  });

  it('自動排班, 規則檢查 and 自動公佈 give the same answer with and without the note', () => {
    const make = () => input({ days: 7 }); // starts 2027-03-01, a 補假 SpecialDays does not have
    const quick = { maxIterations: 5_000, patience: 1_000 };
    const run = () => {
      const i = make();
      const res = schedule(i, quick);
      return { res, review: reviewRoster(i, res.assignments), publish: autoPublishCheck(i, res.assignments) };
    };
    const before = run();
    expect(holidayNotes(plain(addDays(MONDAY, -1), 8))).toEqual(['2/28 和平紀念日']);
    expect(run()).toEqual(before);
    // An ordinary Monday to the scheduler: a registered holiday would be held to the minimum headcount instead.
    const asHoliday = schedule(input({ days: 7, specialDays: [{ date: MONDAY, kind: 'holiday', note: '補假', overtimeQuota: 0 }] }), quick);
    const on = (r: typeof asHoliday) => r.assignments.filter((a) => a.date === MONDAY).length;
    expect(on(before.res)).toBeGreaterThan(on(asHoliday));
  });

  it('no file of the server side (roster, statistics, pay export, 自動公佈) can reach them', () => {
    const files = readdirSync('src', { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts'));
    expect(files.length).toBeGreaterThan(50);
    expect(files.filter((f) => /from '[^']*(holidayNote|web\/src)/.test(readFileSync(`src/${f}`, 'utf8')))).toEqual([]);
  });
});

describe('the 春節 line (owner 2026-12-28)', () => {
  const RULE = '小年夜、初一初二初三為年假，除夕上班者計加班、休假者計補休';
  const on = (date: string) => newYearRule([{ date }]);

  it('is shown when the calendar has any day of 小年夜 to 初三, from 2027 on', () => {
    for (const d of ['2027-02-04', '2027-02-05', '2027-02-06', '2027-02-07', '2027-02-08', '2028-01-24', '2028-01-28']) expect(on(d), d).toBe(RULE);
    for (const d of ['2027-02-03', '2027-02-09', '2028-01-23', '2028-01-29', '2027-01-01', ...datesFrom('2026-01-01', 365)]) expect(on(d), d).toBe('');
    expect(newYearRule(plain('2027-01-11', 42))).toBe(RULE); // the 1/11 period
    expect(newYearRule(plain('2027-02-22', 42))).toBe('');
    expect(newYearRule([])).toBe('');
  });

  it('is in the same block, once, also in a year the holiday table does not have yet', () => {
    const html = holidayNoteHtml(plain('2027-01-11', 42));
    expect(html.match(/<p /g)).toHaveLength(1);
    expect(html.split(RULE)).toHaveLength(2);
    expect(holidayNoteHtml(plain('2028-01-24', 7))).toContain(RULE);
    expect(holidayNoteHtml(plain('2026-02-15', 7))).not.toContain('年假');
  });

  it('初一 of each year is right (Intl is at most a day off, see NEW_YEAR_DAYS)', () => {
    const lunar = new Intl.DateTimeFormat('en-u-ca-chinese', { month: 'numeric', day: 'numeric', timeZone: 'UTC' });
    expect(NEW_YEAR_DAYS.map((d) => d.slice(0, 4))).toEqual(Array.from({ length: 10 }, (_, i) => String(2027 + i)));
    for (const d of NEW_YEAR_DAYS) expect([-1, 0, 1].map((n) => lunar.format(Date.parse(addDays(d, n)))), d).toContain('1/1');
  });

  it('is on the printed sheets and images as a line of its own', () => {
    const g = sampleGrid();
    const p = samplePreLeave();
    const dates = <T extends { date: string }>(all: T[], start: string) => all.map((d, i) => ({ ...d, date: addDays(start, i), special: null }));
    const lines = (start: string) =>
      [buildRosterSheet({ ...g, dates: dates(g.dates, start) }, { draft: false, printedAt: '' }), buildPreLeaveSheet({ ...p, dates: dates(p.dates, start) }, 'all', { printedAt: '' })]
        .map((s) => s.legend.filter((l) => l.some((i) => i.label === RULE)).map((l) => l.length));
    expect(lines('2027-02-04')).toEqual([[1], [1]]);
    expect(lines('2027-03-04')).toEqual([[], []]);
  });
});

describe('every calendar carries the note', () => {
  const special = { kind: 'holiday' as const, note: '元旦' };
  it('six-week grid, its printed sheet and the 預排休 sheet', () => {
    const g = sampleGrid();
    const grid = { ...g, dates: g.dates.map((d, i) => (i === 2 ? { ...d, date: '2027-01-01', special } : { ...d, special: null })) };
    expect(gridHtml(grid)).toContain('<span>1/1 元旦</span>');
    const text = (s: { legend: { label: string }[][] }) => s.legend.flat().map((i) => i.label);
    expect(text(buildRosterSheet(grid, { draft: false, printedAt: '' }))).toContain('國定假日：1/1 元旦');
    const p = samplePreLeave();
    const view = { ...p, dates: p.dates.map((d, i) => (i === 2 ? { ...d, date: '2027-01-01', special } : { ...d, special: null })) };
    expect(text(buildPreLeaveSheet(view, 'all', { printedAt: '' }))).toContain('國定假日：1/1 元旦');
  });
});

describe('the phone week borrows the special days from the six-week grid', () => {
  const store = (): KeyValueStore => {
    const m = new Map<string, string>();
    return { get length() { return m.size; }, key: (i) => [...m.keys()][i] ?? null, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
  };
  const periods = [{ id: 'A', startDate: '2026-11-30', endDate: '2027-01-10' }, { id: 'B', startDate: '2027-01-11', endDate: '2027-02-21' }];
  const gridOf = (id: string | undefined): PeriodGrid =>
    ({ period: periods[id === 'B' ? 1 : 0], periods, dates: id === 'B' ? [day('2027-02-05', '除夕', 'earlyOnly')] : [day('2027-01-01', '元旦')] }) as unknown as PeriodGrid;
  const week = (...days: [string, NoteDay['special']?][]): WeekRoster =>
    ({ days: days.map(([date, special]) => ({ date, ...(special !== undefined ? { unpublished: { special } } : {}) })) }) as unknown as WeekRoster;
  const run = async (w: WeekRoster, cache = new RosterCache(store(), 'x'), force = false, now = 1000, alive = () => true) => {
    const asked: (string | undefined)[] = [];
    await loadWeekHolidays(w, cache, async (id) => (asked.push(id), gridOf(id)), () => now, alive, force);
    return { asked, cache, notes: holidayNotes(weekNoteDays(w, cache)) };
  };

  it('current period: one request, then the stored copy', async () => {
    const first = await run(week(['2026-12-31'], ['2027-01-01']));
    expect(first).toMatchObject({ asked: [undefined], notes: ['1/1 元旦'] });
    expect((await run(week(['2027-01-01']), first.cache)).asked).toEqual([]);
    expect((await run(week(['2027-01-01']), first.cache, true, 2000)).asked).toEqual([undefined]); // 重新整理
    expect((await run(week(['2027-01-01']), first.cache, false, 1000 + 25 * 3_600_000)).asked).toEqual([undefined]);
  });

  it('another published period is asked for by its id', async () => {
    expect(await run(week(['2027-02-05']))).toMatchObject({ asked: [undefined, 'B'], notes: ['2/5 除夕'] });
  });

  it('unpublished days bring their own; nothing is asked', async () => {
    expect(await run(week(['2027-02-05', { kind: 'earlyOnly', note: '除夕' }]))).toMatchObject({ asked: [], notes: ['2/5 除夕'] });
  });

  it('stores nothing once the person has signed out', async () => {
    const cache = new RosterCache(store(), 'x');
    await run(week(['2027-01-01']), cache, false, 1000, () => false);
    expect(cache.load('grid:current')).toBeNull();
  });
});
