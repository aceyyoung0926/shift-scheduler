import { pickInk } from '../src/domain/appearance';
import { statsTableHtml } from '../web/src/stats';
import { PRE_LEAVE_OVER_DAYS, currentAppearance, preLeaveOver, preLeaveOverLook } from '../web/src/leavePalette';
import { describe, expect, it } from 'vitest';
import { FakeIdentityVerifier, FixedClock, InMemoryRepository, MemoryTokenService } from '../src/adapters/memory/InMemoryRepository';
import type { Viewer } from '../src/app/auth';
import { getPeriodGrid } from '../src/app/getPeriodGrid';
import type { Deps } from '../src/app/ports';
import type { LeaveRequest, LeaveType, Staff } from '../src/domain/types';
import { buildRosterSheet, buildStatsSheet, fitOnPage, rowHeightForPage, wrapLegend, type PrintSheet, type SheetTable } from '../web/src/printSheet';
import { COUNT_ALERT, LEAVE_FILL, LEAVE_HATCH, UNAVAILABLE } from '../web/src/rosterCell';

const person = (id: string, name: string, shortName: string, role: Staff['role'], allowed: Staff['allowedShifts'] = ['early', 'late']): Staff => ({
  id, name, shortName, role, allowedShifts: allowed, email: `${id}@example.com`, startDate: null, endDate: null,
});

const manager: Viewer = { email: 'boss@example.com', staffId: null, name: '店長', isAdmin: true, isOwner: false };

const leave = (staffId: string, date: string, type: LeaveType): LeaveRequest => ({
  id: `${staffId}-${date}`, periodId: 'P1', staffId, date, type, status: 'approved', submittedAt: '2027-01-01T00:00:00Z', cancelledAt: null,
});

// P1: 2027-01-11 (Mon) .. 2027-02-21 (42 days)
function setup(): Deps {
  return {
    repo: new InMemoryRepository({
      staff: [
        person('p1', '王小明', '明', 'pharmacist'),
        person('a1', '李大華', '華', 'assistant'),
        person('a2', '陳美美', '美', 'assistant', ['early']),
      ],
      periods: [{ id: 'P1', startDate: '2027-01-11', endDate: '2027-02-21', status: 'scheduling' }],
      roster: [
        { periodId: 'P1', date: '2027-01-11', shift: 'early', staffId: 'p1', source: 'auto' },
        { periodId: 'P1', date: '2027-01-11', shift: 'early', staffId: 'a2', source: 'auto' },
        { periodId: 'P1', date: '2027-01-11', shift: 'late', staffId: 'a1', source: 'auto' },
      ],
      leaves: [leave('a1', '2027-01-12', 'special'), leave('a2', '2027-01-13', 'annual'), leave('p1', '2027-01-14', 'designated')],
      specialDays: [{ date: '2027-02-06', kind: 'overtime', note: '初一', overtimeQuota: 3 }],
    }),
    clock: new FixedClock('2027-01-13'),
    identity: new FakeIdentityVerifier(),
    tokens: new MemoryTokenService(),
  };
}

const gridOf = () => getPeriodGrid(setup(), manager, { periodId: 'P1' });
function sheet(): PrintSheet {
  return buildRosterSheet(gridOf(), { draft: true, printedAt: '2027/1/13 10:00' });
}
const statsSheet = () => buildStatsSheet(gridOf(), { draft: true, printedAt: '2027/1/13 10:00' })!;

const rowNamed = (t: SheetTable, name: string) => t.rows.find((r) => r.cells[0].text === name)!;
const texts = (t: SheetTable, name: string) => rowNamed(t, name).cells.slice(1).map((c) => c.text);

describe('buildRosterSheet', () => {
  it('has the early table on top and the late table below, and NO statistics', () => {
    const s = sheet();
    expect(s.tables).toHaveLength(2);
    expect(s.tables[0].rows[0].cells[0].text).toContain('早班');
    expect(s.tables[1].rows[0].cells[0].text).toContain('晚班');
    const all = s.tables.flatMap((t) => t.rows.flatMap((r) => r.cells.map((c) => c.text)));
    expect(all).not.toContain('本期統計');
    expect(all).not.toContain('總天數');
    expect(s.title).toContain('2027/1/11');
    expect(s.title).toContain('2027/2/21');
    expect(s.title).toContain('草稿');
    // 1 name column + 42 days.
    expect(s.tables[0].widths).toHaveLength(43);
  });

  it('titles each shift with every time group on it, and falls back to the default times for an old cached grid', () => {
    const grid = getPeriodGrid(setup(), manager, { periodId: 'P1' });
    grid.shifts[0].times = ['07:30–16:00', '08:00–16:30'];
    const s = buildRosterSheet(grid, { draft: false, printedAt: '' });
    expect(s.tables[0].rows[0].cells[0].text).toBe('早班 07:30–16:00／08:00–16:30');
    delete (grid.shifts[1] as { times?: string[] }).times;
    expect(buildRosterSheet(grid, { draft: false, printedAt: '' }).tables[1].rows[0].cells[0].text).toBe('晚班 15:00–23:00');
  });

  it("puts the person's one-character alias in the days they work", () => {
    const [early, late] = sheet().tables;
    expect(texts(early, '王小明')[0]).toBe('明');
    expect(texts(early, '陳美美')[0]).toBe('美');
    expect(texts(late, '李大華')[0]).toBe('華');
    expect(texts(early, '李大華')[0]).toBe('');
  });

  it('draws leave as a background only (no text), one colour and hatch per kind', () => {
    const [early, late] = sheet().tables;
    const cell = (t: SheetTable, name: string, i: number) => rowNamed(t, name).cells[i + 1];
    expect(cell(early, '李大華', 1)).toMatchObject({ text: '', fill: LEAVE_FILL.special, hatch: LEAVE_HATCH.special }); // 特休
    expect(cell(late, '李大華', 1)).toMatchObject({ text: '', fill: LEAVE_FILL.special });
    expect(cell(early, '陳美美', 2)).toMatchObject({ text: '', fill: LEAVE_FILL.annual, hatch: LEAVE_HATCH.annual }); // 年假
    expect(cell(early, '王小明', 3)).toMatchObject({ text: '', fill: LEAVE_FILL.designated }); // 指定休假
    const fills = new Set([LEAVE_FILL.special, LEAVE_FILL.annual, LEAVE_FILL.designated]);
    expect(fills.size).toBe(3);
    // The only text in a person's row is the alias of a working day.
    const all = sheet().tables.flatMap((t) => t.rows.flatMap((r) => r.cells.map((c) => c.text)));
    expect(all.some((t) => t === '休' || t === '特' || t === '年' || t === '●' || t === '×')).toBe(false);
  });

  it('greys a shift a person is marked 不排 on, with no text', () => {
    const grid = gridOf();
    grid.shifts[1].rows.find((r) => r.name === '李大華')!.cells[5] = { kind: 'unavailable' };
    const late = buildRosterSheet(grid, { draft: false, printedAt: '' }).tables[1];
    expect(rowNamed(late, '李大華').cells[6]).toMatchObject({ text: '', fill: UNAVAILABLE.fill });
  });

  it('has a legend mapping every leave colour to its name', () => {
    const labels = sheet().legend.flat().map((i) => i.label);
    expect(labels).toEqual(expect.arrayContaining(['指定休假', '特休', '年假']));
    expect(labels).not.toContain('手動調整'); // the posted paper has no manager marks
  });

  // rows: 0 section title, 1 spacer, 2 日期, 3 週, 4 特殊日 (only with special days), then people.
  const col = (t: SheetTable, r: number) => t.rows[r].cells.slice(1).map((c) => c.text);

  it('gives the date, the weekday and the special-day mark a row each (never stacked in one cell)', () => {
    const early = sheet().tables[0];
    expect(early.rows[0].plain).toBe(true); // title band
    expect(early.rows[1].plain).toBe(true); // spacer between title and header
    expect(early.rows[0].cells[0].text).toContain('早班');
    expect(early.rows[2].cells[0].text).toBe('日期');
    expect(early.rows[3].cells[0].text).toBe('週');
    expect(early.rows[4].cells[0].text).toBe('特殊日');
    const dates = col(early, 2);
    const wdays = col(early, 3);
    const marks = col(early, 4);
    expect(dates[0]).toBe('1/11');
    expect(dates[1]).toBe('12');
    expect(dates[21]).toBe('2/1');
    expect(wdays.slice(0, 7)).toEqual(['一', '二', '三', '四', '五', '六', '日']);
    expect(dates.every((t) => !t.includes('\n'))).toBe(true);
    expect(marks[26]).toBe('初一'); // 2027-02-06, note 初一
    expect(marks[0]).toBe('');
    // month colour on the 日期 row only; the 週 row is neutral (no fill, no weekend strip)
    expect(early.rows[2].cells[1].fill).toBeTruthy();
    expect(early.rows[3].cells[1].fill).toBeUndefined();
    expect(early.rows[3].cells[6].fill).toBeUndefined();
    expect(early.rows[3].cells[6]).not.toHaveProperty('underline');
  });

  it('has no 特殊日 row when the period has no special days', () => {
    const grid = gridOf();
    grid.dates.forEach((d) => { d.special = null; });
    const early = buildRosterSheet(grid, { draft: false, printedAt: '' }).tables[0];
    expect(early.rows.map((r) => r.cells[0].text)).not.toContain('特殊日');
    expect(early.rows[4].cells[0].text).toBe('王小明');
  });

  it('shows only the total on a normal day and the 藥師+助理 split, highlighted, on an abnormal one', () => {
    const grid = gridOf();
    const e = grid.shifts[0];
    e.mins = e.counts.map(() => ({ pharmacist: 1, assistant: 1 }));
    e.maxs = e.counts.map(() => ({ pharmacist: null, assistant: null }));
    e.counts[0] = { pharmacist: 1, assistant: 3 }; // normal: 4
    e.counts[1] = { pharmacist: 0, assistant: 4 }; // no pharmacist: 0+4
    e.counts[2] = { pharmacist: 2, assistant: 0 }; // short of assistants
    const row = rowNamed(buildRosterSheet(grid, { draft: false, printedAt: '' }).tables[0], '人數');
    expect(row.cells[1]).toMatchObject({ text: '4' });
    expect(row.cells[1].fill).not.toBe(COUNT_ALERT.fill);
    expect(row.cells[2]).toMatchObject({ text: '0+4', fill: COUNT_ALERT.fill, color: COUNT_ALERT.color, bold: true });
    expect(row.cells[3]).toMatchObject({ text: '2+0', fill: COUNT_ALERT.fill });
  });

  it('flags a day over its ceiling (除夕 late shift, holiday above its minimum) but not an overtime day', () => {
    const grid = gridOf();
    const late = grid.shifts[1];
    late.mins = late.counts.map(() => ({ pharmacist: 0, assistant: 0 }));
    late.maxs = late.counts.map(() => ({ pharmacist: null, assistant: null }));
    late.maxs[0] = { pharmacist: 0, assistant: 0 }; // earlyOnly: no late shift
    late.counts[0] = { pharmacist: 0, assistant: 1 };
    late.counts[1] = { pharmacist: 1, assistant: 1 }; // no ceiling: normal
    const row = rowNamed(buildRosterSheet(grid, { draft: false, printedAt: '' }).tables[1], '人數');
    expect(row.cells[1]).toMatchObject({ text: '0+1', fill: COUNT_ALERT.fill });
    expect(row.cells[2]).toMatchObject({ text: '2' });
  });

  it('always writes the 人數 legend note', () => {
    expect(sheet().legend.flat().map((i) => i.label)).toContain('人數：正常顯示總數，異常顯示 藥師+助理（含晚班超過人數上限）');
  });

  it('ends each shift table with the head count (a total on a normal day)', () => {
    const [early] = sheet().tables;
    expect(texts(early, '人數')).toHaveLength(42);
    expect(texts(early, '人數').every((t) => /^\d+(\+\d+)?$/.test(t))).toBe(true);
  });

  it('stretches the rows to fill the page for print, within limits', () => {
    const grid = gridOf();
    for (const paper of ['A4', 'A3'] as const) {
      const k = rowHeightForPage(grid, paper);
      expect(k).toBeGreaterThanOrEqual(18);
      expect(k).toBeLessThanOrEqual(30);
      const s = buildRosterSheet(grid, { draft: false, printedAt: '', rowHeight: k });
      const f = fitOnPage(s, paper);
      expect(f.w).toBeGreaterThan(0);
      expect(s.bodyFont).toBeGreaterThanOrEqual(11);
    }
  });

  it('fits one landscape page on A4 and on A3', () => {
    const s = sheet();
    for (const paper of ['A4', 'A3'] as const) {
      const f = fitOnPage(s, paper);
      const page = paper === 'A4' ? { w: 297, h: 210 } : { w: 420, h: 297 };
      expect(f.w).toBeLessThanOrEqual(page.w - 16);
      expect(f.h).toBeLessThanOrEqual(page.h - 16);
      expect(Math.abs(f.w / f.h - s.width / s.height)).toBeLessThan(0.01);
    }
    expect(fitOnPage(s, 'A3').w).toBeGreaterThan(fitOnPage(s, 'A4').w);
  });
});

describe('預排休 + 特休 over the cap (red cells)', () => {
  type KindArgs = { designated: number; special: number; annual: number };
  const withKinds = (...rows: KindArgs[]) => {
    const grid = gridOf();
    rows.forEach((k, i) => Object.assign(grid.stats!.rows[i].leaveByKind, k));
    return grid;
  };
  const DESIGNATED_COL = 8;
  const SPECIAL_COL = 9;
  const ANNUAL_COL = 10;
  const screenRow = (html: string, name: string) => html.slice(html.indexOf(`>${name}<`), html.indexOf('</tr>', html.indexOf(`>${name}<`)));
  const overCells = (row: string) => (row.match(/class="num over"/g) ?? []).length;

  it('total 6 is not red, 7 is red on BOTH cells; 年假 not counted; PNG and screen agree', () => {
    const grid = withKinds(
      { designated: 4, special: 2, annual: 0 }, // 6: not red
      { designated: 5, special: 2, annual: 0 }, // 7: red
      { designated: 3, special: 3, annual: 5 }, // 6 + 年假: not red
    );
    const names = grid.stats!.rows.map((r) => r.name);
    const png = buildStatsSheet(grid, { draft: false, printedAt: '' })!.tables[0];
    const html = statsTableHtml(grid);
    const look = preLeaveOverLook('light');
    expect(PRE_LEAVE_OVER_DAYS).toBe(6);
    const expected = [false, true, false];
    for (const [i, name] of names.slice(0, 3).entries()) {
      const cells = rowNamed(png, name).cells;
      expect(overCells(screenRow(html, name))).toBe(expected[i] ? 2 : 0);
      for (const col of [DESIGNATED_COL, SPECIAL_COL]) expect(cells[1 + col].fill === look.fill).toBe(expected[i]);
      expect(cells[1 + ANNUAL_COL].fill).toBeUndefined();
      // exactly those two cells carry the alert fill
      expect(cells.filter((c) => c.fill === look.fill)).toHaveLength(expected[i] ? 2 : 0);
      if (expected[i]) expect(cells[1 + DESIGNATED_COL]).toMatchObject({ fill: look.fill, color: '#ffffff' });
    }
    expect(rowNamed(png, names[1]).cells[1 + DESIGNATED_COL].text).toBe('5');
    expect(rowNamed(png, names[1]).cells[1 + SPECIAL_COL].text).toBe('2');
  });

  it('the rule on its own', () => {
    expect(preLeaveOver(4, 2)).toBe(false);
    expect(preLeaveOver(5, 2)).toBe(true);
    expect(preLeaveOver(7, 0)).toBe(true);
    expect(preLeaveOver(0, 7)).toBe(true);
    expect(preLeaveOver(undefined, undefined)).toBe(false);
    expect(preLeaveOver(6, undefined)).toBe(false);
  });

  it('follows the 主管 異常人數文字 colour', () => {
    const a = currentAppearance();
    a.alert.color = '#ffeb3b';
    expect(preLeaveOverLook('light', a)).toEqual({ fill: '#ffeb3b', ink: pickInk('#ffeb3b') });
  });
});

describe('buildStatsSheet', () => {
  it('is a separate picture holding only the 本期統計 table', () => {
    const st = statsSheet();
    expect(st.tables).toHaveLength(1);
    expect(st.title).toContain('本期統計');
    const ming = texts(st.tables[0], '王小明');
    // 6 weeks, total, 正規／目標, 預排休, 特休, 年假, early, weekend, holiday, overtime.
    expect(ming).toHaveLength(15);
    expect(ming[0]).toBe('1');
    expect(ming[6]).toBe('1');
    expect(ming[7]).toMatch(/^1／\d+$/);
    expect(ming[8]).toMatch(/^\d+$/);
    expect([ming[8], ming[9], ming[10]]).toEqual(['1', '0', '0']); // 預排休 = 指定休假 only
    expect(texts(st.tables[0], '李大華').slice(8, 11)).toEqual(['0', '1', '0']); // 特休
    expect(texts(st.tables[0], '陳美美').slice(8, 11)).toEqual(['0', '0', '1']); // 年假
    expect(ming[11]).toBe('1');
    expect(st.baseName).toBe('統計-全部-2027-01-11_2027-02-21');
    expect(sheet().baseName).toBe('班表-全部-2027-01-11_2027-02-21');
  });

  it('shows the same 預排休／特休／年假 numbers as the on-screen table', () => {
    const grid = gridOf();
    const html = statsTableHtml(grid);
    expect(html).toContain('<th>預排休</th><th>特休</th><th>年假</th>');
    expect(html).not.toContain('<th>請假</th>');
    const png = buildStatsSheet(grid, { draft: false, printedAt: '' })!.tables[0];
    for (const r of grid.stats!.rows) {
      expect(texts(png, r.name).slice(8, 11)).toEqual([r.leaveByKind.designated, r.leaveByKind.special, r.leaveByKind.annual].map(String));
    }
    const row = html.slice(html.indexOf('李大華'), html.indexOf('</tr>', html.indexOf('李大華')));
    expect(row).toMatch(/<td class="num">0<\/td><td class="num">1<\/td><td class="num">0<\/td>/);
  });

  it('is skipped for a grid cached before the stats existed', () => {
    const grid = gridOf();
    delete (grid as { stats?: unknown }).stats;
    expect(buildStatsSheet(grid, { draft: false, printedAt: '' })).toBeNull();
  });
});

describe('wrapLegend', () => {
  it('breaks into lines that fit and keeps every item', () => {
    const items = Array.from({ length: 12 }, (_, i) => ({ label: `項目${i}項目` }));
    const lines = wrapLegend(items, 300, 12);
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.flat()).toHaveLength(12);
  });
});
