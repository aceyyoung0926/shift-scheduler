import { readdirSync, readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FakeIdentityVerifier, FixedClock, InMemoryRepository, MemoryTokenService, RecordingMailer } from '../src/adapters/memory/InMemoryRepository';
import { getAnnualSection, previewAnnualFill } from '../src/app/annualLeave';
import { publishDueRosters } from '../src/app/autoPublish';
import { MANAGER_EMAIL_RULE, OWNER_EMAIL_RULE, type Viewer } from '../src/app/auth';
import { requestCoordination } from '../src/app/coordination';
import { getPeriodGrid } from '../src/app/getPeriodGrid';
import { getWeekRoster } from '../src/app/getWeekRoster';
import { getRegistration, registerLeaves } from '../src/app/leave';
import { signupOvertime } from '../src/app/overtime';
import type { Deps } from '../src/app/ports';
import { getPreLeave, preLeaveWarnings, setPreLeave } from '../src/app/preLeave';
import { defaultRequirementRows } from '../src/app/requirements';
import { autoSchedule, buildSchedulerInput, getDraft, publishRoster } from '../src/app/rosterAdmin';
import { registerShiftOffs } from '../src/app/shiftOff';
import { getYearStats } from '../src/app/yearStats';
import { datesFrom } from '../src/domain/dates';
import type { PaidHoliday, SpecialDay, SpecialDayKind, Staff } from '../src/domain/types';
import { SHEETS } from '../src/gas/schema';
import { SheetRepository } from '../src/gas/SheetRepository';
import { autoPublishCheck } from '../src/scheduler/autoPublishCheck';
import { gridHtml } from '../web/src/grid';
import { holidayNoteHtml, holidayNotes } from '../web/src/holidayNote';
import { buildRosterSheet } from '../web/src/printSheet';
import { gridKey, RosterCache } from '../web/src/offline';
import { recompute } from '../web/src/rosterPending';
import { weekNoteDays } from '../web/src/weekHolidays';

// Owner 2026-12-27: 「國定假日不影響排班，但要計算加班費和補休」. SpecialDays 類型 計薪假日 = a 國定假日 for pay
// (payroll-calculator reads the same tab), an ordinary day for scheduling. Every test runs the same thing with and
// without the rows; `asHoliday` is the control: the same dates as 國定假日 do change the outcome.

const CUR = '2026-11-30';
const NEXT = '2027-01-11';
const END = '2027-02-21';
const SAT = '2027-01-16';
const WED = '2027-01-20';
const MON = '2027-02-08';
/** A Saturday, weekdays, and a day in the current published period. */
const PAID: PaidHoliday[] = [
  { date: '2027-01-01', note: '元旦' },
  { date: SAT, note: '測試節' },
  { date: WED, note: '測試節二' },
  { date: '2027-01-21', note: '' },
  { date: MON, note: '春節初三' },
];
/** The three kinds that stay as they were. */
const SPECIALS: SpecialDay[] = [
  { date: '2027-01-27', kind: 'holiday', note: '另一節', overtimeQuota: 3 },
  { date: '2027-02-05', kind: 'earlyOnly', note: '除夕', overtimeQuota: 3 },
  { date: '2027-02-06', kind: 'overtime', note: '春節初一', overtimeQuota: 3 },
  { date: '2027-02-07', kind: 'overtime', note: '春節初二', overtimeQuota: 3 },
];
const asHoliday = PAID.map((d): SpecialDay => ({ ...d, kind: 'holiday', overtimeQuota: 3 }));

const person = (id: string, role: Staff['role']): Staff => ({
  id, name: id.toUpperCase(), shortName: id, role, allowedShifts: ['early', 'late'], email: `${id}@example.com`, startDate: null, endDate: null,
});
const STAFF = [...['p1', 'p2', 'p3'].map((id) => person(id, 'pharmacist')), ...['a1', 'a2', 'a3', 'a4', 'a5', 'a6'].map((id) => person(id, 'assistant'))];
const boss: Viewer = { email: 'boss@example.com', staffId: null, name: '店長', isAdmin: true, isOwner: false };
const as = (id: string): Viewer => ({ email: `${id}@example.com`, staffId: id, name: id.toUpperCase(), isAdmin: false, isOwner: false });
const FAST = { maxIterations: 1500, patience: 500 };

interface World { paid?: PaidHoliday[]; specials?: SpecialDay[] }
const PLAIN: World = {};
const WITH: World = { paid: PAID };

function setup(w: World, at = '2026-12-22T09:00:00+08:00') {
  const clock = new FixedClock('2026-12-22');
  clock.at(at);
  const repo = new InMemoryRepository({
    staff: STAFF,
    periods: [{ id: CUR, startDate: CUR, endDate: '2027-01-10', status: 'published' }],
    roster: datesFrom(CUR, 42).flatMap((date, i) => [
      { periodId: CUR, date, shift: 'early' as const, staffId: STAFF[i % 3].id, source: 'auto' as const },
      { periodId: CUR, date, shift: 'late' as const, staffId: STAFF[3 + (i % 6)].id, source: 'auto' as const },
    ]),
    requirements: defaultRequirementRows(),
    specialDays: [...SPECIALS, ...(w.specials ?? [])],
    paidHolidays: w.paid,
    rules: { [MANAGER_EMAIL_RULE]: boss.email, [OWNER_EMAIL_RULE]: 'owner@example.com', '寄送 Email 通知': '否' },
  });
  const deps: Deps = { repo, clock, identity: new FakeIdentityVerifier(), tokens: new MemoryTokenService(), mailer: new RecordingMailer(), appUrl: 'https://example.com/' };
  return { repo, clock, deps };
}

/** What may differ, taken out: the name for the note and 國定假日上班. Nothing else is allowed to. */
const rest = <T>(value: T): T => JSON.parse(JSON.stringify(value, (k, v) => (k === 'paidHoliday' || k === 'holidayDays' ? undefined : v)));
/** The outcome of an action, a refusal included. */
const outcome = (run: () => unknown): unknown => {
  try {
    return { ok: run() };
  } catch (e) {
    return { error: (e as Error).message };
  }
};
const both = <T>(run: (w: World) => T): [T, T, T] => [run(PLAIN), run(WITH), run({ specials: asHoliday })];

describe('SpecialDays 類型 計薪假日 in the Sheet', () => {
  afterEach(() => vi.unstubAllGlobals());
  const repoOf = (rows: string[][]) => {
    const values = [[...SHEETS.specialDays.headers], ...rows];
    const range = (r: number, c: number, nr: number, nc: number) => ({ getValues: () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => values[r - 1 + i]?.[c - 1 + j] ?? '')) });
    const sheet = { getLastRow: () => values.length, getLastColumn: () => values[0].length, getRange: range, getDataRange: () => range(1, 1, values.length, values[0].length) };
    return new SheetRepository({ getSheetByName: () => sheet } as unknown as GoogleAppsScript.Spreadsheet.Spreadsheet, 'Asia/Taipei');
  };
  const old = [['2027-01-27', '國定假日', '另一節', ''], ['2027-02-05', '只開早班', '除夕', ''], ['2027-02-06', '加班日', '初一', '2']];

  it('is read by listPaidHolidays only; the three other kinds read as before', () => {
    const before = repoOf(old).listSpecialDays('2027-01-01', '2027-12-31');
    const repo = repoOf([...old, ['2027-02-28', ' 計薪假日 ', '和平紀念日', ''], ['2027-03-01', '計薪假日', '', '5'], ['2028-01-01', '計薪假日', '元旦', '']]);
    expect(repo.listSpecialDays('2027-01-01', '2027-12-31')).toEqual(before);
    expect(before.map((d) => [d.date, d.kind, d.overtimeQuota])).toEqual([['2027-01-27', 'holiday', 3], ['2027-02-05', 'earlyOnly', 3], ['2027-02-06', 'overtime', 2]]);
    expect(repo.listPaidHolidays('2027-01-01', '2027-12-31')).toEqual([{ date: '2027-02-28', note: '和平紀念日' }, { date: '2027-03-01', note: '' }]);
    expect(repoOf(old).listPaidHolidays('2027-01-01', '2027-12-31')).toEqual([]);
  });

  it('a type nobody knows is still skipped by both', () => {
    const repo = repoOf([['2027-02-28', '計薪', '', '']]);
    expect([repo.listSpecialDays('2027-01-01', '2027-12-31'), repo.listPaidHolidays('2027-01-01', '2027-12-31')]).toEqual([[], []]);
  });
});

describe('scheduling with 計薪假日 = without', () => {
  it('the scheduler gets the same input, so 最少／最多人數, 每週班數, 期上班天數, 評分 and 檢查 are the same', () => {
    const period = { id: NEXT, startDate: NEXT, endDate: END, status: 'scheduling' as const };
    const [plain, paid, holiday] = both((w) => buildSchedulerInput(setup(w).deps, period));
    expect(paid).toEqual(plain);
    expect(holiday).not.toEqual(plain);
  });

  it('自動排班, the draft (缺口, 違規, 分數, 週說明, counts, mins, maxs), 自動公佈 check: identical', () => {
    const [plain, paid, holiday] = both((w) => {
      const { deps, repo } = setup(w);
      autoSchedule(deps, boss, NEXT, FAST);
      const draft = getDraft(deps, boss, NEXT);
      const roster = repo.listRoster(NEXT, END).map((e) => `${e.date} ${e.shift} ${e.staffId}`);
      return { draft, roster, check: autoPublishCheck(draft.checkInput, repo.listRoster(NEXT, END)) };
    });
    expect(plain.roster.length).toBeGreaterThan(100);
    expect(paid.roster).toEqual(plain.roster);
    expect(rest(paid.draft)).toEqual(rest(plain.draft));
    expect(paid.check).toEqual(plain.check);
    expect(holiday.roster).not.toEqual(plain.roster);
  }, 60_000);

  it('自動公佈 at the due time publishes the same', () => {
    const [plain, paid] = both((w) => {
      const { deps, repo, clock } = setup(w);
      autoSchedule(deps, boss, NEXT, FAST);
      clock.at('2027-01-05T13:00:00+08:00');
      const result = outcome(() => publishDueRosters(deps));
      return { result, periods: repo.listPeriods(), roster: repo.listRoster(NEXT, END) };
    });
    expect(plain.periods.find((p) => p.id === NEXT)?.status).toBe('published');
    expect(paid).toEqual(plain);
  }, 60_000);

  it('休假登記, 名額, 單班休, 加班報名, 協調, 預排休, 補排年假: same answers', () => {
    const days = [SAT, WED, '2027-01-21', MON];
    const [plain, paid] = both((w) => {
      const { deps } = setup(w, '2026-12-15T09:00:00+08:00');
      const steps = [
        ...['a1', 'a2', 'a3'].map((id) => outcome(() => registerLeaves(deps, as(id), days, 'designated'))),
        outcome(() => registerLeaves(deps, as('a4'), [SAT], 'special')),
        outcome(() => registerShiftOffs(deps, as('p1'), days, 'early')),
        outcome(() => signupOvertime(deps, as('a5'), WED, 'early')),
        outcome(() => requestCoordination(deps, as('a5'), { date: WED, type: 'designated', message: '拜託' })),
        outcome(() => setPreLeave(deps, boss, { periodId: NEXT, staffId: 'p2', date: WED, mark: 'special' })),
      ];
      const period = { id: NEXT, startDate: NEXT, endDate: END, status: 'scheduling' as const };
      const pre = getPreLeave(deps, NEXT);
      return {
        steps, registration: getRegistration(deps, as('a1')), pre, warnings: preLeaveWarnings(pre), week: getWeekRoster(deps, { week: '2027-01-18', leaveFrom: CUR }),
        annual: outcome(() => getAnnualSection(deps, boss, period)), fill: outcome(() => previewAnnualFill(deps, period)),
      };
    });
    // The first answer is a real registration, not a refusal, and later ones run out of places.
    expect(JSON.stringify(plain.steps[0])).toContain('"ok":true');
    expect(JSON.stringify(plain.steps)).toContain('FULL');
    expect(rest(paid)).toEqual(rest(plain));
    expect(paid.week.days.filter((d) => d.unpublished?.paidHoliday !== undefined).map((d) => d.date)).toEqual([WED, '2027-01-21']);
    expect(paid.registration.days.filter((d) => d.paidHoliday !== undefined).map((d) => [d.date, d.special, d.paidHoliday])).toEqual([
      [SAT, null, '測試節'], [WED, null, '測試節二'], ['2027-01-21', null, ''], [MON, null, '春節初三'],
    ]);
  });

  it('only the views read it, never the scheduler or a rule', () => {
    const files = (readdirSync('src', { recursive: true }) as string[]).filter((f) => f.endsWith('.ts'));
    const readers = files.filter((f) => /listPaidHolidays|paidHoliday/.test(readFileSync(`src/${f}`, 'utf8'))).sort();
    expect(readers).toEqual([
      'adapters/memory/InMemoryRepository.ts', 'app/getPeriodGrid.ts', 'app/getWeekRoster.ts', 'app/leave.ts', 'app/paidHolidays.ts',
      'app/periodStats.ts', 'app/ports.ts', 'app/preLeave.ts', 'app/yearStats.ts', 'gas/SheetRepository.ts',
    ]);
  });
});

describe('國定假日上班 (display only)', () => {
  it('counts 計薪假日 in the period and the year; weekend, totals and targets do not move', () => {
    const [plain, paid] = both((w) => {
      const { deps } = setup(w);
      autoSchedule(deps, boss, NEXT, FAST);
      publishRoster(deps, boss, NEXT);
      return { grid: getPeriodGrid(deps, boss, { periodId: NEXT }), year: getYearStats(deps, boss, { year: '2027' }), roster: deps.repo.listRoster('2027-01-01', END) };
    });
    expect(rest(paid.grid)).toEqual(rest(plain.grid));
    const byId = <T extends { staffId: string }>(rows: T[]) => [...rows].sort((a, b) => a.staffId.localeCompare(b.staffId));
    expect(rest(byId(paid.year.rows))).toEqual(rest(byId(plain.year.rows)));
    const paidDates = PAID.map((d) => d.date);
    const worked = (id: string, from: string) => new Set(paid.roster.filter((e) => e.staffId === id && e.date >= from && paidDates.includes(e.date)).map((e) => e.date)).size;
    for (const r of paid.grid.stats.rows) expect(r.holidayDays - plain.grid.stats.rows.find((x) => x.staffId === r.staffId)!.holidayDays).toBe(worked(r.staffId, NEXT));
    for (const r of paid.year.rows) expect(r.holidayDays - plain.year.rows.find((x) => x.staffId === r.staffId)!.holidayDays).toBe(worked(r.staffId, '2027-01-01'));
    expect(paid.grid.stats.rows.reduce((n, r) => n + worked(r.staffId, NEXT), 0)).toBeGreaterThan(0);
  }, 60_000);

  it('the 排班 page recomputes the same numbers in the browser', () => {
    const { deps } = setup(WITH);
    autoSchedule(deps, boss, NEXT, FAST);
    const draft = getDraft(deps, boss, NEXT);
    expect(recompute(draft).grid.stats).toEqual(draft.grid.stats);
  }, 60_000);

  it('a date that also has a scheduling kind keeps that kind and is not counted twice', () => {
    const { deps } = setup({ paid: [{ date: '2027-01-27', note: '重複' }, { date: '2027-02-06', note: '重複' }] });
    const days = getPreLeave(deps, NEXT).dates;
    expect(days.filter((d) => d.paidHoliday !== undefined)).toEqual([]);
    expect(days.find((d) => d.date === '2027-02-06')?.special?.kind).toBe('overtime' satisfies SpecialDayKind);
  });
});

describe('the note under the calendars', () => {
  it('shows date and name once, with or without a government holiday that day', () => {
    expect(holidayNotes([{ date: '2027-02-28', special: null, paidHoliday: '和平紀念日' }, { date: '2027-03-02', special: null, paidHoliday: '公司日' }])).toEqual(['2/28 和平紀念日', '3/2 公司日']);
    // 補假 is paid like any other row but never listed (owner 2026-12-28), with or without a name.
    expect(holidayNotes(['補假', '和平紀念日補假', ''].map((paidHoliday) => ({ date: '2027-03-01', special: null, paidHoliday })))).toEqual([]);
    expect(holidayNotes([{ date: '2027-02-28', special: null, paidHoliday: '' }])).toEqual(['2/28 和平紀念日']);
    expect(holidayNotes([{ date: '2027-03-10', special: null, paidHoliday: '' }, { date: '2027-03-12', special: null, paidHoliday: '公司日' }])).toEqual(['3/10 國定假日', '3/12 公司日']);
  });

  it('grid and print: in the note, and nothing else differs (no 假, no colour)', () => {
    const [plain, paid, holiday] = both((w) => getPeriodGrid(setup(w).deps, boss, { periodId: CUR }));
    // 1/1 is in the government calendar too: the page is the same to the letter, statistics aside.
    const still = (g: typeof plain) => ({ ...g, stats: plain.stats });
    expect(gridHtml(still(paid))).toBe(gridHtml(still(plain)));
    expect(gridHtml(still(holiday))).not.toBe(gridHtml(still(plain)));
    expect(gridHtml(paid).match(/1\/1 元旦/g)).toHaveLength(1);
    expect(paid.dates.find((d) => d.date === '2027-01-01')).toMatchObject({ special: null, paidHoliday: '元旦' });
    const print = (g: typeof plain) => buildRosterSheet(still(g), { draft: false, printedAt: '' });
    expect(print(paid)).toEqual(print(plain));
    expect(print(holiday)).not.toEqual(print(plain));
  });

  it('phone week: a published week takes the name from the stored grid, an unpublished one has it itself', () => {
    const { deps } = setup({ paid: [{ date: '2027-01-06', note: '測試節三' }, { date: WED, note: '測試節二' }] });
    const kept = new Map<string, string>();
    const cache = new RosterCache({ length: 0, key: () => null, getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => void kept.set(k, v), removeItem: (k) => void kept.delete(k) }, 'me');
    const grid = getPeriodGrid(deps, boss, { periodId: CUR });
    for (const k of [undefined, CUR]) cache.save(gridKey(k), grid, 0);
    const notes = (week: string) => holidayNotes(weekNoteDays(getWeekRoster(deps, { week, leaveFrom: CUR }), cache));
    expect(notes('2027-01-04')).toEqual(['1/6 測試節三']);
    expect(notes('2027-01-18')).toEqual(['1/20 測試節二']);
  });

  it('the 春節 line stays when those days are 計薪假日', () => {
    const html = holidayNoteHtml([{ date: '2027-02-04', special: null, paidHoliday: '小年夜' }, { date: '2027-02-08', special: null, paidHoliday: '春節初三' }, { date: '2027-02-09', special: null, paidHoliday: '補假' }]);
    expect(html).toContain('<span>2/4 小年夜</span><span>2/8 春節初三</span><span class="new-year-rule">小年夜、初一初二初三為年假，除夕上班者計加班、休假者計補休</span></p>');
  });
});
