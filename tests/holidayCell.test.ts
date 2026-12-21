import { afterEach, describe, expect, it } from 'vitest';
import { FakeIdentityVerifier, FixedClock, InMemoryRepository, MemoryTokenService } from '../src/adapters/memory/InMemoryRepository';
import type { Viewer } from '../src/app/auth';
import { getPeriodGrid } from '../src/app/getPeriodGrid';
import type { Staff } from '../src/domain/types';
import { samplePreLeave } from '../web/src/appearanceSample';
import { gridTableHtml } from '../web/src/grid';
import { LEAVE_FILL, LEAVE_HATCH, applyAppearance, leavePaletteCss } from '../web/src/leavePalette';
import { cellFace, holidayFree } from '../web/src/preLeaveFace';
import { preLeaveGridHtml } from '../web/src/preLeavePage';
import { buildPreLeaveSheet } from '../web/src/preLeaveSheet';
import { buildRosterSheet } from '../web/src/printSheet';
import { HOLIDAY_LEGEND, holidayOffDay, legendItems } from '../web/src/rosterCell';

// Owner 2026-12-21: 初一 / 初二 (SpecialDays 加班日) count as part of 年假, so a person who does not work there shows
// the 年假 background, following the 年假 colour of 顏色與格線設定. A person on 加班 shows as working.
afterEach(() => applyAppearance(null));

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

describe('初一／初二 cells wear the 年假 colour', () => {
  it('roster: only the person without 加班 that day, on both shift tables; 除夕 is untouched', () => {
    const g = grid();
    expect(holidayOffDay(g, 'a1', CHUYI)).toBe(true);
    expect(holidayOffDay(g, 'p1', CHUYI)).toBe(false); // works 加班 (early)
    expect(holidayOffDay(g, 'a1', CHUYI - 1)).toBe(false); // 除夕
    const html = gridTableHtml(g);
    expect(html.match(/lv-annual[^"]*holiday/g)).toHaveLength(2); // a1 early + late
  });

  it('print / image: 年假 fill and hatch, legend says why', () => {
    const s = buildRosterSheet(grid(), { draft: true, printedAt: '' });
    const cell = (t: number, name: string) => s.tables[t].rows.find((r) => r.cells[0].text === name)!.cells[1 + CHUYI];
    expect(cell(0, '乙助理')).toMatchObject({ fill: LEAVE_FILL.annual, hatch: LEAVE_HATCH.annual });
    expect(cell(1, '乙助理')).toMatchObject({ fill: LEAVE_FILL.annual });
    expect(cell(0, '甲藥師').text).toBe('甲');
    expect(legendItems(grid(), { showManual: false }).some((l) => l.label === HOLIDAY_LEGEND)).toBe(true);
  });

  it('follows the 年假 colour the 主管 saves (print reads it live, screen through --leave-annual in both themes)', () => {
    applyAppearance({ kinds: { annual: { fill: '#123456', darkFill: '#654321' } } } as never);
    const s = buildRosterSheet(grid(), { draft: true, printedAt: '' });
    expect(s.tables[0].rows.find((r) => r.cells[0].text === '乙助理')!.cells[1 + CHUYI].fill).toBe(LEAVE_FILL.annual);
    expect(LEAVE_FILL.annual).toBe('#123456');
    const css = leavePaletteCss();
    expect(css).toMatch(/--leave-annual:(#123456|rgb\(18 52 86)/i);
    expect(css).toMatch(/--leave-annual:(#654321|rgb\(101 67 33)/i); // dark twin
  });

  it('預排休: free day = 年假 background without text; a sign-up stays 加; leave stays itself', () => {
    const day = { special: { kind: 'overtime' } };
    expect(holidayFree(day, null, null)).toBe(true);
    expect(holidayFree(day, null, { early: 'o1', late: null })).toBe(false);
    expect(holidayFree(day, { kind: 'leave', id: 'x', type: 'designated', status: 'approved' }, null)).toBe(false);
    expect(holidayFree({ special: { kind: 'earlyOnly' } }, null, null)).toBe(false);
    expect(cellFace(null, 'late', null, true)).toMatchObject({ text: '', cls: 'pl-annual pl-holiday' });
    expect(cellFace(null, 'early', { early: 'o1', late: null }, false).text).toBe('加');

    const v = samplePreLeave(); // day 11 is an overtime day; person 4 signed up early
    const html = preLeaveGridHtml(v, 'early');
    expect(html).toMatch(/pl-annual pl-holiday/);
    const sheet = buildPreLeaveSheet(v, 'all', { printedAt: '' });
    const free = v.people.findIndex((p, i) => i !== 4 && holidayFree(v.dates[11], p.cells[11], p.overtime[11]));
    const row = (t: number, i: number) => sheet.tables[t].rows.find((r) => r.cells[0].text === v.people[i].name)!.cells[12];
    expect(row(0, free)).toMatchObject({ text: '', fill: LEAVE_FILL.annual });
    expect(row(1, free)).toMatchObject({ fill: LEAVE_FILL.annual });
    expect(row(0, 4).text).toBe('加');
    expect(sheet.legend.flat().some((l) => l.label.includes('初一、初二'))).toBe(true);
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
