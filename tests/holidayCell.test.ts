import { afterEach, describe, expect, it } from 'vitest';
import { FakeIdentityVerifier, FixedClock, InMemoryRepository, MemoryTokenService } from '../src/adapters/memory/InMemoryRepository';
import type { Viewer } from '../src/app/auth';
import { buildPeriodGrid, getPeriodGrid, summary } from '../src/app/getPeriodGrid';
import type { LeaveRequest, LeaveType, Period, SpecialDay, Staff } from '../src/domain/types';
import { contrastRatio } from '../src/domain/appearance';
import { samplePreLeave } from '../web/src/appearanceSample';
import { gridTableHtml, legendHtml } from '../web/src/grid';
import { LEAVE_FILL, UNAVAILABLE, applyAppearance, leaveInk, leavePaletteCss, overtimeInk } from '../web/src/leavePalette';
import { preLeaveGridHtml } from '../web/src/preLeavePage';
import { buildPreLeaveSheet } from '../web/src/preLeaveSheet';
import { buildRosterSheet, WEEKEND_FILL } from '../web/src/printSheet';
import { holidayNames, legendItems, SHIFT_INK, wearsAnnual } from '../web/src/rosterCell';

// Owner 2026-12-24 (replaces the 2026-12-21 "no 年假 colour" of #127, and is wider than #120): every cell of 初一 / 初二
// (SpecialDays 加班日) wears the 年假 colour, with or without 加班. Display only: nobody is on 年假 because of it.
afterEach(() => applyAppearance(null));

const person = (id: string, name: string, role: Staff['role']): Staff => ({
  id, name, shortName: name[0], role, allowedShifts: ['early', 'late'], email: `${id}@example.com`, startDate: null, endDate: null,
});
const manager: Viewer = { email: 'boss@example.com', staffId: null, name: '店長', isAdmin: true, isOwner: false };
const CHUYI = 26; // 2027-02-06 is day 26 of the period starting 2027-01-11
const HOLIDAY = 9; // an ordinary 國定假日 (Wed 1/20)
const ANNUAL = 10; // 乙助理 on real 年假 (Thu 1/21)
const period: Period = { id: 'P1', startDate: '2027-01-11', endDate: '2027-02-21', status: 'scheduling' };
const leave = (staffId: string, date: string, type: LeaveType): LeaveRequest => ({
  id: `${staffId}${date}`, periodId: 'P1', staffId, date, type, status: 'approved', submittedAt: '2026-12-01T00:00:00Z', cancelledAt: null,
});
const SPECIALS: SpecialDay[] = [
  { date: '2027-01-20', kind: 'holiday', note: '示範假日', overtimeQuota: 0 },
  { date: '2027-02-05', kind: 'earlyOnly', note: '除夕', overtimeQuota: 0 },
  { date: '2027-02-06', kind: 'overtime', note: '春節初一', overtimeQuota: 3 },
  { date: '2027-02-07', kind: 'overtime', note: '春節初二', overtimeQuota: 3 },
];
const deps = (specialDays = SPECIALS) => ({
  repo: new InMemoryRepository({
    staff: [person('p1', '甲藥師', 'pharmacist'), person('a1', '乙助理', 'assistant'), person('a2', '丙助理', 'assistant')],
    periods: [period],
    roster: [
      { periodId: 'P1', date: '2027-01-20', shift: 'early', staffId: 'p1', source: 'auto' },
      { periodId: 'P1', date: '2027-02-06', shift: 'early', staffId: 'p1', source: 'manual', modifiedAt: '2027-01-12T00:00:00Z' },
    ],
    leaves: [leave('a1', '2027-01-21', 'annual'), leave('a2', '2027-02-07', 'designated')],
    unavailability: [{ periodId: 'P1', staffId: 'a2', date: '2027-02-06', shift: 'late' }],
    specialDays,
  }),
  clock: new FixedClock('2027-01-13'),
  identity: new FakeIdentityVerifier(),
  tokens: new MemoryTokenService(),
});
const grid = () => getPeriodGrid(deps(), manager, { periodId: 'P1' });
/** Class list of one roster cell on screen (shift table 0 = early, 1 = late). */
const screenCell = (html: string, shift: string, staffId: string, date: string) =>
  new RegExp(`<td class="([^"]*)"[^>]*data-cell="${shift}\\|${staffId}\\|${date}"[^>]*>([^<]*)<`).exec(html)!.slice(1, 3);
const sheetCell = (s: ReturnType<typeof buildRosterSheet>, t: number, name: string, i: number) =>
  s.tables[t].rows.find((r) => r.cells[0].text === name)!.cells[1 + i];

describe('初一／初二: every cell wears the 年假 colour', () => {
  it('screen: with 加班 (name and 手動 ring kept) and without, both tables; the date and 人數 rows do not', () => {
    const html = gridTableHtml(grid(), { editable: true, selected: { shift: 'early', staffId: 'p1', date: '2027-02-06' } });
    const [cls, text] = screenCell(html, 'early', 'p1', '2027-02-06');
    expect(text).toBe('甲');
    for (const c of ['ot-day', 'on', 'early', 'ring-manual', 'sel']) expect(cls.split(' ')).toContain(c);
    expect(screenCell(html, 'late', 'p1', '2027-02-06')[0]).toMatch(/ot-day off/);
    expect(screenCell(html, 'early', 'a1', '2027-02-06')[0]).toMatch(/ot-day off/);
    expect(screenCell(html, 'late', 'a2', '2027-02-06')[0]).toMatch(/ot-day unavailable/); // 不排此班 keeps its mark
    expect(html.match(/ot-day/g)).toHaveLength(10); // 3 people x 2 tables x 2 days, minus the real leave on 初二 (both tables)
    expect(html).not.toMatch(/<th[^>]*ot-day/);
    expect(html).not.toMatch(/ot-day[^>]*data-count/);
  });

  it('real leave on 初二 keeps its own colour; ordinary 年假, 國定假日, 除夕 and plain days are untouched', () => {
    const html = gridTableHtml(grid(), { editable: true });
    expect(screenCell(html, 'early', 'a2', '2027-02-07')[0]).toMatch(/leave lv-designated/);
    expect(screenCell(html, 'early', 'a2', '2027-02-07')[0]).not.toMatch(/ot-day/);
    expect(screenCell(html, 'early', 'a1', '2027-01-21')[0]).toMatch(/leave lv-annual/);
    for (const d of ['2027-01-20', '2027-01-21', '2027-02-05', '2027-02-08']) expect(screenCell(html, 'early', 'p1', d)[0]).not.toMatch(/ot-day|lv-/);
    expect(wearsAnnual(undefined, null)).toBe(false);
  });

  it('print / image: plain 年假 fill for all; other days as before', () => {
    const s = buildRosterSheet(grid(), { draft: true, printedAt: '' });
    const on = sheetCell(s, 0, '甲藥師', CHUYI);
    expect(on).toMatchObject({ text: '甲', fill: LEAVE_FILL.annual, color: overtimeInk(), bold: true });
    expect(on.hatch).toBeUndefined();
    for (const t of [0, 1]) expect(sheetCell(s, t, '乙助理', CHUYI)).toEqual({ text: '', fill: LEAVE_FILL.annual, ruleLeft: false });
    expect(sheetCell(s, 1, '丙助理', CHUYI)).toMatchObject({ fill: LEAVE_FILL.annual, hatch: UNAVAILABLE.hatch });
    expect(sheetCell(s, 0, '丙助理', CHUYI + 1)).toMatchObject({ fill: LEAVE_FILL.designated });
    expect(sheetCell(s, 0, '乙助理', ANNUAL)).toMatchObject({ fill: LEAVE_FILL.annual, hatch: 'none' });
    expect(sheetCell(s, 0, '甲藥師', HOLIDAY)).toMatchObject({ text: '甲', fill: undefined, color: SHIFT_INK.early });
    expect(sheetCell(s, 0, '乙助理', HOLIDAY).fill).toBeUndefined();
    expect(sheetCell(s, 0, '乙助理', CHUYI + 7).fill).toBe(WEEKEND_FILL);
    expect(sheetCell(s, 0, '人數', CHUYI).fill).not.toBe(LEAVE_FILL.annual);
  });

  it('legend names the days, and only when the period has them', () => {
    const line = '初一、初二＝年假底色（有簡稱＝有加班）';
    const items = legendItems(grid(), { showManual: false });
    expect(items.map((l) => l.label)).toContain(line);
    expect(legendHtml(items)).toContain(line);
    expect(buildRosterSheet(grid(), { draft: true, printedAt: '' }).legend.flat().map((l) => l.label)).toContain(line);
    const plain = getPeriodGrid(deps(SPECIALS.slice(0, 2)), manager, { periodId: 'P1' });
    expect(legendItems(plain, { showManual: false }).some((l) => l.label.includes('年假底色'))).toBe(false);
    expect(gridTableHtml(plain)).not.toMatch(/ot-day/);
    expect(holidayNames([{ special: { kind: 'overtime', note: '' } }])).toBe('加班日');
  });

  it('follows the 年假 colour the 主管 saves, with readable ink on it, in both themes', () => {
    for (const fill of ['#a5d6a7', '#123456', '#1b5e20', '#ffffff']) {
      applyAppearance({ kinds: { annual: { fill } } });
      const on = sheetCell(buildRosterSheet(grid(), { draft: true, printedAt: '' }), 0, '甲藥師', CHUYI);
      expect(on.fill).toBe(fill);
      expect(contrastRatio(on.color!, fill)).toBeGreaterThanOrEqual(4.5);
    }
    applyAppearance({ kinds: { annual: { fill: '#123456', darkFill: '#fedcba' } } });
    const css = leavePaletteCss();
    expect(css).not.toMatch(/td\.off\.ot-day/); // no lines on the empty cells
    expect(css).toContain('--leave-annual:#123456;--leave-ink-annual:#ffffff');
    expect(css).toContain('--leave-annual:#fedcba;--leave-ink-annual:#111111');
    expect(css.match(/\.grid td\.ot-day,[^{]*\{background-color:var\(--leave-annual\);color:var\(--leave-ink-annual\)\}/g)).toHaveLength(4); // light, dark, both forced previews
  });

  it('預排休 page and sheet: free cell and 加 are both green, texts stay', () => {
    const v = samplePreLeave(); // day 11 is an overtime day; person 4 signed up early, person 2 is blocked
    expect(v.dates[11].special?.kind).toBe('overtime');
    v.people[0].cells[11] = { kind: 'leave', id: 'x', type: 'special', status: 'approved' };
    v.people[3].cells[11] = { kind: 'only', shift: 'early' };
    const date = v.dates[11].date;
    const cell = (g: 'early' | 'late', i: number) =>
      new RegExp(`<td class="([^"]*)" data-staff="${v.people[i].staffId}" data-date="${date}"[^>]*>([^<]*)<`).exec(preLeaveGridHtml(v, g))!.slice(1, 3);
    expect(cell('early', 1)).toEqual([expect.stringContaining('ot-day'), '']);
    expect(cell('early', 4)).toEqual([expect.stringContaining('pl-overtime ot-day'), '加']);
    expect(cell('late', 4)).toEqual([expect.stringContaining('ot-day'), '']);
    expect(cell('early', 2)).toEqual([expect.stringContaining('pl-blocked ot-day'), '×']);
    expect(cell('early', 3)).toEqual([expect.stringContaining('ot-day'), '早']);
    expect(cell('early', 0)[0]).not.toContain('ot-day'); // real leave stays itself
    expect(preLeaveGridHtml(v, 'early').match(/ot-day/g)).toHaveLength(4);

    const sheet = buildPreLeaveSheet(v, 'all', { printedAt: '' });
    const at = (t: number, i: number) => sheet.tables[t].rows.find((r) => r.cells[0].text === v.people[i].name)!.cells[12];
    expect(at(0, 1)).toEqual({ text: '', fill: LEAVE_FILL.annual, color: leaveInk('annual'), ruleLeft: false });
    expect(at(0, 4)).toMatchObject({ text: '加', fill: LEAVE_FILL.annual, color: overtimeInk() });
    expect(at(0, 2)).toMatchObject({ fill: LEAVE_FILL.annual, hatch: UNAVAILABLE.hatch });
    expect(at(0, 3)).toMatchObject({ text: '早', fill: LEAVE_FILL.annual });
    expect(at(0, 0).fill).toBe(LEAVE_FILL.special);
    expect(sheet.legend.flat().some((l) => l.label === '加班日＝年假底色（有「加」＝有加班）')).toBe(true);
  });

  it('display only: the cells and the statistics do not turn into 年假', () => {
    const d = deps();
    const g = buildPeriodGrid(d, manager, period, [summary(period)]);
    const before = JSON.stringify(g);
    gridTableHtml(g);
    buildRosterSheet(g, { draft: true, printedAt: '' });
    expect(JSON.stringify(g)).toBe(before);
    expect(g.shifts[0].rows.map((r) => r.cells[CHUYI].kind)).toEqual(['on', 'off', 'off']);
    expect(g.stats.rows.map((r) => r.leaveByKind?.annual)).toEqual([0, 1, 0]);
  });
});

describe('print / image carry the week notes under the legend (default: included)', () => {
  it('one line per note after a heading', () => {
    const s = buildRosterSheet(grid(), { draft: true, printedAt: '', notes: ['乙助理　第 2 週（1/18–1/24）排 4 天／目標 5：手動調整'] });
    const labels = s.legend.flat().map((l) => l.label);
    expect(labels).toContain('每人每週天數偏離目標的說明：');
    expect(labels.at(-1)).toContain('手動調整');
    expect(buildRosterSheet(grid(), { draft: true, printedAt: '' }).legend.flat().some((l) => l.label.startsWith('每人每週'))).toBe(false);
  });
});
