// One cell vocabulary for every roster picture: the six-week grid, the manager's
// 排班 grid, the printed sheet and the exported images all read their text,
// colours and legend from here, so they cannot drift apart.
//
//  - A working cell shows only the person's one-character short name.
//  - A leave cell shows NO text: its background says which kind of leave it is
//    (the same colours as 預排休), plus a hatch so the kinds still differ in
//    grayscale print.
//  - Nothing else is drawn inside a cell except a ring (補班 / 手動調整).

import type { GridCell, GridRow, PeriodGrid } from '../../src/app/getPeriodGrid';
import type { LeaveType, ShiftCode, SpecialDayKind } from '../../src/domain/types';

export type Hatch = 'none' | 'diagonal' | 'cross';

/** `unknown` = leave whose kind the viewer may not see. */
export type LeaveKey = LeaveType | 'unknown';

export const LEAVE_NAME: Record<LeaveKey, string> = {
  designated: '指定休假',
  special: '特休',
  annual: '年假',
  unknown: '休假（類別未公開）',
};
/** Same colours as the 預排休 page (--pick-*), chosen by the manager on 2026-11-29. */
export const LEAVE_FILL: Record<LeaveKey, string> = {
  designated: '#90caf9',
  special: '#fff176',
  annual: '#a5d6a7',
  unknown: '#c3c8ce',
};
export const LEAVE_HATCH: Record<LeaveKey, Hatch> = { designated: 'none', special: 'diagonal', annual: 'cross', unknown: 'none' };
export const LEAVE_ORDER: LeaveType[] = ['designated', 'special', 'annual'];

export const UNAVAILABLE_FILL = '#e6e9ec';
export const MAKEUP_RING = '#7b3fa0';
export const MANUAL_RING = '#c0392b';
/** Text colour of the short name, per shift (readable on white and in print). */
export const SHIFT_INK: Record<ShiftCode, string> = { early: '#a35f00', late: '#3b4fb0' };

export const SPECIAL_TAG: Record<SpecialDayKind, string> = { holiday: '假', earlyOnly: '早', overtime: '加' };
export const SPECIAL_TITLE: Record<SpecialDayKind, string> = { holiday: '國定假日', earlyOnly: '只開早班', overtime: '加班日' };

/** The one-character form of a name: the Staff sheet's 單字代稱, else the first character of the name. */
export function aliasOf(row: Pick<GridRow, 'shortName' | 'name'>): string {
  return row.shortName || [...row.name][0] || '';
}

export type CellLook =
  | { kind: 'on'; text: string; ring: 'makeup' | 'manual' | null }
  | { kind: 'leave'; leave: LeaveKey }
  | { kind: 'unavailable' }
  | { kind: 'off' };

/** What one cell looks like. `showManual`: the 手動調整 ring (only the manager's own grid). */
export function cellLook(cell: GridCell, alias: string, opts: { showManual: boolean }): CellLook {
  if (cell.kind === 'on') {
    const ring = cell.makeup ? 'makeup' : cell.manual && opts.showManual ? 'manual' : null;
    return { kind: 'on', text: alias, ring };
  }
  if (cell.kind === 'leave') return { kind: 'leave', leave: cell.leaveType ?? 'unknown' };
  if (cell.kind === 'unavailable') return { kind: 'unavailable' };
  return { kind: 'off' };
}

export interface LegendItem {
  label: string;
  /** Absent = a text-only note. */
  swatch?: { fill?: string; hatch?: Hatch; ring?: string; char?: string };
}

/** The legend under every roster picture, derived from what the grid actually contains. */
export function legendItems(grid: PeriodGrid, opts: { showManual: boolean }): LegendItem[] {
  const cells = grid.shifts.flatMap((s) => s.rows.flatMap((r) => r.cells));
  const items: LegendItem[] = [{ label: '單字＝上班（同事簡稱）', swatch: { char: '字' } }];
  for (const t of LEAVE_ORDER) items.push({ label: LEAVE_NAME[t], swatch: { fill: LEAVE_FILL[t], hatch: LEAVE_HATCH[t] } });
  if (cells.some((c) => c.kind === 'leave' && !c.leaveType)) {
    items.push({ label: LEAVE_NAME.unknown, swatch: { fill: LEAVE_FILL.unknown } });
  }
  if (cells.some((c) => c.kind === 'unavailable')) items.push({ label: '不排此班', swatch: { fill: UNAVAILABLE_FILL } });
  if (cells.some((c) => c.kind === 'on' && c.makeup)) {
    items.push({ label: '補班（預存時數，不計天數）', swatch: { ring: MAKEUP_RING, char: '字' } });
  }
  if (opts.showManual && cells.some((c) => c.kind === 'on' && !c.makeup && c.manual)) {
    items.push({ label: '手動調整', swatch: { ring: MANUAL_RING, char: '字' } });
  }
  items.push({ label: '人數＝藥師+助理' });
  if (opts.showManual && grid.shifts.some((s) => s.mins)) items.push({ label: '紅字人數＝低於最少' });
  const kinds = new Set(grid.dates.flatMap((d) => (d.special ? [d.special.kind] : [])));
  for (const k of ['holiday', 'earlyOnly', 'overtime'] as const) {
    if (kinds.has(k)) items.push({ label: `${SPECIAL_TAG[k]}＝${SPECIAL_TITLE[k]}` });
  }
  return items;
}

// ---- file names ----

/** Characters a file name may not carry on Windows / macOS / Android. */
export const sanitizeFileName = (s: string): string => s.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '').replace(/\s+/g, '').trim();

/** 班別 of a picture: "早班" / "晚班" when it holds one shift only, otherwise "全部". */
export function shiftScope(grid: Pick<PeriodGrid, 'shifts'>): string {
  const shifts = grid.shifts.map((s) => s.shift);
  if (shifts.length === 1) return shifts[0] === 'early' ? '早班' : '晚班';
  return '全部';
}

/** "班表-全部-2027-01-11_2027-02-21" (no extension): also the print job's title. */
export function exportBaseName(kind: '班表' | '統計', grid: Pick<PeriodGrid, 'shifts' | 'period'>): string {
  return sanitizeFileName(`${kind}-${shiftScope(grid)}-${grid.period.startDate}_${grid.period.endDate}`);
}
