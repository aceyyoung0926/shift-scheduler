// One cell vocabulary for every roster picture: the six-week grid, the manager's
// 排班 grid, the printed sheet and the exported images all read their text,
// colours and legend from here, so they cannot drift apart.
//
//  - A working cell shows only the person's one-character short name.
//  - A leave cell shows NO text: its background says which kind of leave it is
//    (colours from leavePalette.ts, the one palette of every table), plus a hatch so
//    the kinds still differ in grayscale print. Grey is only for 不排此班.
//  - Nothing else is drawn inside a cell except a ring (補班 / 手動調整).

import type { GridCell, GridRow, PeriodGrid } from '../../src/app/getPeriodGrid';
import type { ShiftCode, SpecialDayKind } from '../../src/domain/types';
import { countFlag } from '../../src/scheduler/days';
import { COUNT_ALERT, UNAVAILABLE, LEAVE_FILL, LEAVE_HATCH, LEAVE_NAME, LEAVE_ORDER, type Hatch, type LeaveKey } from './leavePalette';

export { LEAVE_FILL, LEAVE_HATCH, LEAVE_NAME, LEAVE_ORDER, type Hatch, type LeaveKey } from './leavePalette';

export { UNAVAILABLE } from './leavePalette';
/** Fill of 不排此班 on paper / images (light theme). */
export const MAKEUP_RING = '#7b3fa0';
export const MANUAL_RING = '#c0392b';
/** Text colour of the short name, per shift (readable on white and in print). */
export const SHIFT_INK: Record<ShiftCode, string> = { early: '#a35f00', late: '#3b4fb0' };

/** Background / ink of an abnormal head count (print and image; the screen uses the .short / .pl-alert class). From the palette. */
export { COUNT_ALERT };

/**
 * The 人數 cell of one day: a normal day shows only the total ("4"); an abnormal day (see `countFlag`:
 * below the minimum, no pharmacist, over the ceiling) shows the split "藥師+助理" ("1+3") and is flagged.
 */
export function countLabel(shift: PeriodGrid['shifts'][number], i: number): { text: string; flag: 'short' | 'over' | null } {
  const c = shift.counts[i];
  const flag = countFlag(c, shift.mins?.[i], shift.maxs?.[i]);
  return { text: flag ? `${c.pharmacist}+${c.assistant}` : String(c.pharmacist + c.assistant), flag };
}

export const SPECIAL_TAG: Record<SpecialDayKind, string> = { holiday: '假', earlyOnly: '早', overtime: '加' };
/** Label of a special day that fits one date column: 除夕 / 初一 … from its note, else the one-character tag (假 / 早 / 加). */
export function specialMark(sp: { kind: SpecialDayKind; note: string }): string {
  const name = sp.note.trim().replace(/^春節/, '');
  if (/^(除夕|初[一二三四五六七八九十])$/.test(name)) return name;
  return SPECIAL_TAG[sp.kind];
}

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

/**
 * 國定假日 = the 加班日 (初一 / 初二; owner 2026-12-21: they count as part of 年假). A person who does not work
 * that day (no 加班 on either shift) shows the 年假 background there, so the colour follows the 年假 colour of the
 * 顏色與格線設定 page (screen, dark theme, print and images alike). A person on 加班 shows as working.
 */
export function holidayOffDay(grid: Pick<PeriodGrid, 'dates' | 'shifts'>, staffId: string, i: number): boolean {
  if (grid.dates[i]?.special?.kind !== 'overtime') return false;
  return !grid.shifts.some((s) => s.rows.some((r) => r.staffId === staffId && r.cells[i]?.kind === 'on'));
}

/** Legend note for the 國定假日 cells (only when the grid has an overtime day). */
export const HOLIDAY_LEGEND = '初一、初二（國定假日，沒有加班）＝年假底色';

/**
 * What one cell looks like. `showManual`: the 手動調整 ring (only the manager's own grid). `holiday`: the
 * person's free 國定假日 (see `holidayOffDay`), drawn like 年假 unless the cell already holds leave.
 */
export function cellLook(cell: GridCell, alias: string, opts: { showManual: boolean; holiday?: boolean }): CellLook {
  if (opts.holiday && (cell.kind === 'off' || cell.kind === 'unavailable')) return { kind: 'leave', leave: 'annual' };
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
  swatch?: { fill?: string; hatch?: Hatch; ring?: string; char?: string; /** Text colour of `char` on paper / images (the screen takes it from `cls`). */ charColor?: string; /** CSS class that carries the theme-aware look (disabled cells). */ cls?: string };
}

/** The legend under every roster picture, derived from what the grid actually contains. */
export function legendItems(grid: PeriodGrid, opts: { showManual: boolean }): LegendItem[] {
  const cells = grid.shifts.flatMap((s) => s.rows.flatMap((r) => r.cells));
  const items: LegendItem[] = [{ label: '單字＝上班（同事簡稱）', swatch: { char: '字' } }];
  // cls = the palette's own class (colour, hatch and the theme twin come from the generated CSS).
  for (const t of LEAVE_ORDER) items.push({ label: LEAVE_NAME[t], swatch: { fill: LEAVE_FILL[t], hatch: LEAVE_HATCH[t], cls: `lv-${t}` } });
  if (cells.some((c) => c.kind === 'leave' && !c.leaveType)) {
    items.push({ label: LEAVE_NAME.unknown, swatch: { fill: LEAVE_FILL.unknown, cls: 'lv-unknown' } });
  }
  if (cells.some((c) => c.kind === 'unavailable')) items.push({ label: UNAVAILABLE.name, swatch: { fill: UNAVAILABLE.fill, hatch: UNAVAILABLE.hatch, cls: 'unavailable' } });
  if (cells.some((c) => c.kind === 'on' && c.makeup)) {
    items.push({ label: '補班（預存時數，不計天數）', swatch: { ring: MAKEUP_RING, char: '字' } });
  }
  if (opts.showManual && cells.some((c) => c.kind === 'on' && !c.makeup && c.manual)) {
    items.push({ label: '手動調整', swatch: { ring: MANUAL_RING, char: '字' } });
  }
  items.push({ label: '人數：正常顯示總數，異常顯示 藥師+助理（含晚班超過人數上限）' });
  if (grid.shifts.some((s) => s.counts.some((_, i) => countLabel(s, i).flag))) {
    items.push({ label: '人數異常（低於最少、超過上限、無藥師）', swatch: { fill: COUNT_ALERT.fill, char: '1+3', charColor: COUNT_ALERT.color, cls: 'sw-alert' } });
  }
  const kinds = new Set(grid.dates.flatMap((d) => (d.special ? [d.special.kind] : [])));
  if (kinds.has('overtime')) items.push({ label: HOLIDAY_LEGEND, swatch: { fill: LEAVE_FILL.annual, hatch: LEAVE_HATCH.annual, cls: 'lv-annual' } });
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
