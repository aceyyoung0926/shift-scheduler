import { describe, expect, it } from 'vitest';
import type { GridCell, PeriodGrid } from '../src/app/getPeriodGrid';
import {
  aliasOf, cellLook, exportBaseName, legendItems, sanitizeFileName, shiftScope, LEAVE_FILL, LEAVE_HATCH, LEAVE_NAME,
} from '../web/src/rosterCell';
import { gridTableHtml } from '../web/src/grid';

const row = (name: string, shortName: string, cells: GridCell[], role: 'pharmacist' | 'assistant' = 'assistant') => ({
  staffId: name, name, shortName, role, isMe: false, cells,
});

const grid = (cells: GridCell[], shifts: ('early' | 'late')[] = ['early', 'late']): PeriodGrid =>
  ({
    period: { id: 'P1', startDate: '2027-01-11', endDate: '2027-01-12' },
    periods: [],
    dates: [
      { date: '2027-01-11', weekday: 0, isToday: false, special: null },
      { date: '2027-01-12', weekday: 1, isToday: false, special: { kind: 'holiday', note: '' } },
    ],
    shifts: shifts.map((shift) => ({
      shift, rows: [row('王小明', '明', cells)], counts: [{ pharmacist: 0, assistant: 1 }, { pharmacist: 0, assistant: 0 }], mins: null, times: [],
    })),
    stats: undefined as never,
  }) as PeriodGrid;

describe('aliasOf', () => {
  it('uses the Staff sheet 單字代稱, else the first character of the name', () => {
    expect(aliasOf({ name: '王小明', shortName: '明' })).toBe('明');
    expect(aliasOf({ name: '王小明', shortName: '' })).toBe('王');
  });
});

describe('cellLook', () => {
  it('shows work as the alias, leave as a kind (no text), and hides 手動調整 unless asked', () => {
    expect(cellLook({ kind: 'on' }, '明', { showManual: false })).toEqual({ kind: 'on', text: '明', ring: null });
    expect(cellLook({ kind: 'on', makeup: true }, '明', { showManual: false })).toMatchObject({ ring: 'makeup' });
    const manual: GridCell = { kind: 'on', manual: { at: '2027-01-01T00:00:00Z', originalName: null } };
    expect(cellLook(manual, '明', { showManual: false })).toMatchObject({ ring: null });
    expect(cellLook(manual, '明', { showManual: true })).toMatchObject({ ring: 'manual' });
    expect(cellLook({ kind: 'leave', leaveType: 'annual' }, '明', { showManual: true })).toEqual({ kind: 'leave', leave: 'annual' });
    expect(cellLook({ kind: 'leave', leaveType: null }, '明', { showManual: true })).toEqual({ kind: 'leave', leave: 'unknown' });
  });

  it('gives each leave kind its own colour, without any hatch', () => {
    const kinds = ['designated', 'special', 'annual'] as const;
    expect(new Set(kinds.map((k) => LEAVE_FILL[k])).size).toBe(3);
    expect(kinds.map((k) => LEAVE_HATCH[k])).toEqual(['none', 'none', 'none']);
  });
});

describe('on-screen grid cells', () => {
  const cells: GridCell[] = [{ kind: 'on' }, { kind: 'leave', leaveType: 'special' }];
  const html = gridTableHtml(grid(cells));
  it('writes the alias for work, nothing at all for leave, and no dot', () => {
    expect(html).toContain('>明</td>');
    expect(html).not.toContain('●');
    expect(html).not.toContain('×');
    expect(html).toMatch(/<td class="[^"]*leave lv-special[^"]*" title="特休"><\/td>/);
  });
  it('rings 補班 everywhere and 手動調整 only on the editable grid', () => {
    const c: GridCell[] = [{ kind: 'on', makeup: true }, { kind: 'on', manual: { at: '2027-01-01T00:00:00Z', originalName: '華' } }];
    expect(gridTableHtml(grid(c))).toContain('ring-makeup');
    expect(gridTableHtml(grid(c))).not.toContain('ring-manual');
    expect(gridTableHtml(grid(c), { editable: true })).toContain('ring-manual');
  });
});

describe('legendItems', () => {
  it('always names the three leave kinds, and lists the extras only when present', () => {
    const plain = legendItems(grid([{ kind: 'on' }, { kind: 'off' }]), { showManual: true }).map((i) => i.label);
    expect(plain).toEqual(expect.arrayContaining([LEAVE_NAME.designated, LEAVE_NAME.special, LEAVE_NAME.annual, '假＝國定假日']));
    expect(plain).not.toContain('手動調整');
    expect(plain).not.toContain('不排此班（休早班／休晚班）');
    const rich = legendItems(
      grid([{ kind: 'on', manual: { at: 'x', originalName: null } }, { kind: 'unavailable' }, { kind: 'leave', leaveType: null }, { kind: 'on', makeup: true }]),
      { showManual: true },
    ).map((i) => i.label);
    expect(rich).toEqual(expect.arrayContaining(['手動調整', '不排此班（休早班／休晚班）', LEAVE_NAME.unknown, '補班（預存時數，不計天數）']));
  });
});

describe('export file names', () => {
  it('names image 1 and image 2 with the 班別 and the date range', () => {
    const g = grid([{ kind: 'on' }]);
    expect(exportBaseName('班表', g)).toBe('班表-全部-2027-01-11_2027-01-12');
    expect(exportBaseName('統計', g)).toBe('統計-全部-2027-01-11_2027-01-12');
    expect(exportBaseName('班表', grid([{ kind: 'on' }], ['early']))).toBe('班表-早班-2027-01-11_2027-01-12');
    expect(exportBaseName('統計', grid([{ kind: 'on' }], ['late']))).toBe('統計-晚班-2027-01-11_2027-01-12');
    expect(shiftScope(grid([], ['early', 'late']))).toBe('全部');
  });
  it('strips characters that are illegal in file names', () => {
    expect(sanitizeFileName('a/b\\c:d*e?f"g<h>i|j k')).toBe('abcdefghijk');
  });
});
