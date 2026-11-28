import { describe, expect, it } from 'vitest';
import { excelSerialToIso, parseRosterSheet } from '../src/import/rosterWorkbook';
import type { SheetCells } from '../src/import/xlsx';

// 46356 = 2026-11-30 (Monday). Fictional names only.
const FIRST = 46356;
const COLS = ['K', 'L', 'M', 'N', 'O', 'P', 'Q'];

/** Builds a sheet in the manager's layout with `days` date columns from K. */
function sheet(rows: Record<string, string | { v?: string; fill: string }>, days = 42): SheetCells {
  const cells: SheetCells = new Map();
  const col = (i: number) => {
    let n = 11 + i; // K = 11
    let s = '';
    for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
    return s;
  };
  for (const dateRow of [2, 21, 46]) {
    for (let i = 0; i < days; i++) cells.set(`${col(i)}${dateRow}`, { value: String(FIRST + i), fill: null });
  }
  cells.set('J18', { value: '班別人數', fill: null });
  cells.set('J37', { value: '班別人數', fill: null });
  for (const [ref, c] of Object.entries(rows)) {
    cells.set(ref, typeof c === 'string' ? { value: c, fill: null } : { value: c.v ?? '', fill: c.fill });
  }
  return cells;
}

describe('excelSerialToIso', () => {
  it('converts Excel serial dates', () => {
    expect(excelSerialToIso(46356)).toBe('2026-11-30');
    expect(excelSerialToIso(46397)).toBe('2027-01-10');
  });
});

describe('parseRosterSheet', () => {
  it('reads the early block, then the late block, by alias', () => {
    const { payload } = parseRosterSheet(
      sheet({
        J4: 'Alice', K4: 'A', L4: 'A',
        J5: 'Bob', M5: 'B',
        J23: 'Alice', N23: 'A',
        J24: 'Bob', K24: 'B',
      }),
    );
    expect(payload.startDate).toBe('2026-11-30');
    expect(payload.days).toBe(42);
    expect(payload.shifts).toEqual([
      { date: '2026-11-30', shift: 'early', who: 'A' },
      { date: '2026-12-01', shift: 'early', who: 'A' },
      { date: '2026-12-02', shift: 'early', who: 'B' },
      { date: '2026-12-03', shift: 'late', who: 'A' },
      { date: '2026-11-30', shift: 'late', who: 'B' },
    ]);
  });

  it('turns coloured empty cells into leave by colour, named by the row', () => {
    const { payload, notes } = parseRosterSheet(
      sheet({
        J4: 'Alice',
        K4: { fill: 'theme:0:-0.50' }, // grey
        L4: { fill: 'theme:7:0.00' }, // green
        M4: { fill: 'theme:8:0.00' }, // yellow
        N4: { fill: 'rgb:FFBFBFBF' }, // explicit grey
        O4: { fill: 'rgb:FFFF0000' }, // red: unknown
      }),
    );
    expect(payload.leaves).toEqual([
      { date: '2026-11-30', who: 'Alice', type: 'designated', shift: 'early' },
      { date: '2026-12-01', who: 'Alice', type: 'annual', shift: 'early' },
      { date: '2026-12-02', who: 'Alice', type: 'special', shift: 'early' },
      { date: '2026-12-03', who: 'Alice', type: 'designated', shift: 'early' },
    ]);
    expect(notes.some((n) => n.startsWith('O4') && n.includes('無法辨識'))).toBe(true);
  });

  it('stops each block at 班別人數 and ignores later blocks', () => {
    const { payload, notes } = parseRosterSheet(
      sheet({ J4: 'Alice', J18: '班別人數', K18: '5', J48: 'Alice', K48: 'A' }),
    );
    expect(payload.shifts).toEqual([]);
    expect(notes[0]).toContain('第 46 列以後');
  });

  it('rejects a workbook without two date blocks', () => {
    const cells: SheetCells = new Map(COLS.map((c, i) => [`${c}2`, { value: String(FIRST + i), fill: null }]));
    expect(() => parseRosterSheet(cells)).toThrow('找不到早班與晚班');
  });
});
