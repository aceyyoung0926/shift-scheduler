import { describe, expect, it } from 'vitest';
import { FakeIdentityVerifier, FixedClock, InMemoryRepository, MemoryTokenService } from '../src/adapters/memory/InMemoryRepository';
import type { Viewer } from '../src/app/auth';
import { getPeriodGrid } from '../src/app/getPeriodGrid';
import type { Staff } from '../src/domain/types';
import { samplePreLeave } from '../web/src/appearanceSample';
import { gridTableHtml } from '../web/src/grid';
import { LEAVE_FILL } from '../web/src/leavePalette';
import { cellFace } from '../web/src/preLeaveFace';
import { preLeaveGridHtml } from '../web/src/preLeavePage';
import { buildPreLeaveSheet } from '../web/src/preLeaveSheet';
import { buildRosterSheet } from '../web/src/printSheet';
import { legendItems } from '../web/src/rosterCell';

// Owner 2026-12-21 (item 99, reverting the display part of #120): 初一 / 初二 (SpecialDays 加班日) cells do NOT wear
// the 年假 background. A person without 加班 shows an ordinary empty cell; a person on 加班 shows as working.
// Only the display changed back: the week / period day counts for 國定假日 stay as #120 made them.

const person = (id: string, name: string, role: Staff['role']): Staff => ({
  id, name, shortName: name[0], role, allowedShifts: ['early', 'late'], email: `${id}@example.com`, startDate: null, endDate: null,
});
const manager: Viewer = { email: 'boss@example.com', staffId: null, name: '店長', isAdmin: true, isOwner: false };
const CHUYI = 26; // 2027-02-06 is day 26 of the period starting 2027-01-11
const grid = () =>
  getPeriodGrid(
    {
      repo: new InMemoryRepository({
        staff: [person('p1', '甲藥師', 'pharmacist'), person('a1', '乙助理', 'assistant')],
        periods: [{ id: 'P1', startDate: '2027-01-11', endDate: '2027-02-21', status: 'scheduling' }],
        roster: [{ periodId: 'P1', date: '2027-02-06', shift: 'early', staffId: 'p1', source: 'auto' }],
        specialDays: [
          { date: '2027-02-05', kind: 'earlyOnly', note: '除夕', overtimeQuota: 0 },
          { date: '2027-02-06', kind: 'overtime', note: '初一', overtimeQuota: 3 },
        ],
      }),
      clock: new FixedClock('2027-01-13'),
      identity: new FakeIdentityVerifier(),
      tokens: new MemoryTokenService(),
    },
    manager,
    { periodId: 'P1' },
  );

describe('初一／初二 cells look like any other day (no 年假 background)', () => {
  it('roster screen: the free person is an empty cell on both shift tables, the 加班 person works', () => {
    const g = grid();
    const html = gridTableHtml(g);
    expect(html).not.toMatch(/lv-annual/);
    expect(html).not.toMatch(/\bholiday\b/);
    expect(html).not.toMatch(/沒有加班/);
    const a1 = g.shifts.map((s) => s.rows.find((r) => r.staffId === 'a1')!.cells[CHUYI].kind);
    expect(a1).toEqual(['off', 'off']);
    expect(g.shifts[0].rows.find((r) => r.staffId === 'p1')!.cells[CHUYI].kind).toBe('on');
  });

  it('print / image: no 年假 fill on 初一 and no 年假-colour legend line', () => {
    const s = buildRosterSheet(grid(), { draft: true, printedAt: '' });
    const cell = (t: number, name: string) => s.tables[t].rows.find((r) => r.cells[0].text === name)!.cells[1 + CHUYI];
    expect(cell(0, '乙助理').fill).not.toBe(LEAVE_FILL.annual);
    expect(cell(1, '乙助理').fill).not.toBe(LEAVE_FILL.annual);
    expect(cell(0, '甲藥師').text).toBe('甲');
    const labels = legendItems(grid(), { showManual: false }).map((l) => l.label);
    expect(labels.some((l) => l.includes('年假底色'))).toBe(false);
    expect(labels).toContain('加＝加班日'); // the 加班日 tag legend stays
  });

  it('預排休 page and sheet: a free 加班日 cell stays empty; a sign-up stays 加', () => {
    expect(cellFace(null, 'late', null)).toMatchObject({ text: '', cls: '' });
    expect(cellFace(null, 'early', { early: 'o1', late: null }).text).toBe('加');

    const v = samplePreLeave(); // day 11 is an overtime day; person 4 signed up early
    expect(v.dates[11].special?.kind).toBe('overtime');
    const html = preLeaveGridHtml(v, 'early');
    expect(html).not.toMatch(/pl-holiday/);
    expect(html).not.toMatch(/年假底色/);
    const sheet = buildPreLeaveSheet(v, 'all', { printedAt: '' });
    const free = v.people.findIndex((p, i) => i !== 4 && !p.cells[11] && !p.overtime[11]);
    expect(free).toBeGreaterThanOrEqual(0);
    const row = (t: number, i: number) => sheet.tables[t].rows.find((r) => r.cells[0].text === v.people[i].name)!.cells[12];
    expect(row(0, free).fill).not.toBe(LEAVE_FILL.annual);
    expect(row(1, free).fill).not.toBe(LEAVE_FILL.annual);
    expect(row(0, 4).text).toBe('加');
    expect(sheet.legend.flat().some((l) => l.label.includes('年假底色'))).toBe(false);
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
