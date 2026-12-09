import { describe, expect, it } from 'vitest';
import { FakeIdentityVerifier, FixedClock, InMemoryRepository, MemoryTokenService } from '../src/adapters/memory/InMemoryRepository';
import type { Viewer } from '../src/app/auth';
import { getPeriodGrid } from '../src/app/getPeriodGrid';
import type { Deps } from '../src/app/ports';
import type { LeaveRequest, LeaveType, Staff } from '../src/domain/types';
import { buildPrintSheet, fitOnPage, type PrintSheet, type SheetTable } from '../web/src/printSheet';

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

function sheet(): PrintSheet {
  return buildPrintSheet(getPeriodGrid(setup(), manager, { periodId: 'P1' }), { draft: true, printedAt: '2027/1/13 10:00' });
}

const rowNamed = (t: SheetTable, name: string) => t.rows.find((r) => r.cells[0].text === name)!;
const texts = (t: SheetTable, name: string) => rowNamed(t, name).cells.slice(1).map((c) => c.text);

describe('buildPrintSheet', () => {
  it('has the early table on top, the late table below and the stats underneath', () => {
    const s = sheet();
    expect(s.tables).toHaveLength(3);
    expect(s.tables[0].rows[0].cells[0].text).toContain('早班');
    expect(s.tables[1].rows[0].cells[0].text).toContain('晚班');
    expect(s.tables[2].rows[0].cells[0].text).toBe('本期統計');
    expect(s.title).toContain('2027/1/11');
    expect(s.title).toContain('2027/2/21');
    expect(s.title).toContain('草稿');
    // 1 name column + 42 days.
    expect(s.tables[0].widths).toHaveLength(43);
  });

  it('titles each shift with every time group on it, and falls back to the default times for an old cached grid', () => {
    const grid = getPeriodGrid(setup(), manager, { periodId: 'P1' });
    grid.shifts[0].times = ['07:30–16:00', '08:00–16:30'];
    const s = buildPrintSheet(grid, { draft: false, printedAt: '' });
    expect(s.tables[0].rows[0].cells[0].text).toBe('早班 07:30–16:00／08:00–16:30');
    delete (grid.shifts[1] as { times?: string[] }).times;
    expect(buildPrintSheet(grid, { draft: false, printedAt: '' }).tables[1].rows[0].cells[0].text).toBe('晚班 15:00–23:00');
  });

  it("puts the person's one-character alias in the days they work", () => {
    const [early, late] = sheet().tables;
    expect(texts(early, '王小明')[0]).toBe('明');
    expect(texts(early, '陳美美')[0]).toBe('美');
    expect(texts(late, '李大華')[0]).toBe('華');
    expect(texts(early, '李大華')[0]).toBe('');
  });

  it('shows every kind of leave only as 休, even when printed by the manager', () => {
    const [early, late] = sheet().tables;
    expect(texts(early, '李大華')[1]).toBe('休'); // 特休
    expect(texts(late, '李大華')[1]).toBe('休');
    expect(texts(early, '陳美美')[2]).toBe('休'); // 年假
    expect(texts(early, '王小明')[3]).toBe('休'); // 指定休假
    const all = sheet().tables.flatMap((t) => t.rows.flatMap((r) => r.cells.map((c) => c.text)));
    expect(all.some((t) => t === '特' || t === '年')).toBe(false);
  });

  it('labels the header with month on the first day and on the 1st, the weekday, and special-day tags', () => {
    const header = sheet().tables[0].rows[1].cells.slice(1).map((c) => c.text.split('\n'));
    expect(header[0]).toEqual(['1/11', '一', '']);
    expect(header[1][0]).toBe('12');
    expect(header[21]).toEqual(['2/1', '一', '']);
    expect(header[26]).toEqual(['6', '六', '加']);
  });

  it('ends each shift table with the head count and lists the stats per person', () => {
    const [early, , stats] = sheet().tables;
    expect(texts(early, '人數')[0]).toBe('1+1');
    const ming = texts(stats, '王小明');
    // 6 weeks, total, early, weekend, holiday, overtime.
    expect(ming).toHaveLength(11);
    expect(ming[0]).toBe('1');
    expect(ming[6]).toBe('1');
    expect(ming[7]).toBe('1');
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
