// One cell vocabulary for every roster picture: the six-week grid, the manager's
// 排班 grid, the printed sheet and the exported images all read their text,
// colours and legend from here, so they cannot drift apart.
//
//  - A working cell shows only the person's one-character short name.
//  - A leave cell shows NO text: its background says which kind of leave it is
//    (colours from leavePalette.ts, the one palette of every table), 特休 and 年假 always
//    plain, no hatch: owner 2026-12-24). Grey is only for 不排此班.
//  - Leave by 請假單 (病假, 事假 …) has no colour per kind: one colour for all, and one character that says which.
//  - Nothing else is drawn inside a cell except a ring (補班 / 手動調整).

import type { GridCell, GridRow, PeriodGrid } from '../../src/app/getPeriodGrid';
import type { ShownLeave } from '../../src/app/shownLeave';
import { LEAVE_KIND_CHAR, LEAVE_KIND_LABEL } from '../../src/domain/leaveKinds';
import type { ShiftCode, SpecialDayKind } from '../../src/domain/types';
import { countFlag } from '../../src/scheduler/days';
import { CLOSED_SHIFT, COUNT_ALERT, UNAVAILABLE, LEAVE_FILL, LEAVE_HATCH, LEAVE_NAME, LEAVE_ORDER, leaveInk, overtimeInk, type Hatch, type LeaveKey } from './leavePalette';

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
  if (!c) return { text: '', flag: null }; // roster not published: no head counts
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

/**
 * Owner 2026-12-24: every cell of 初一 / 初二 (= the SpecialDays 加班日) wears the 年假 colour, with or without 加班.
 * Display only; nobody is on 年假 because of it. The cell keeps its text and marks. A cell that holds real leave
 * keeps that leave's own colour: on the roster the colour is the only thing that says which leave it is.
 */
export const wearsAnnual = (day: { special: { kind: string } | null } | undefined, cell: { kind: string } | null): boolean =>
  day?.special?.kind === 'overtime' && cell?.kind !== 'leave';

/**
 * Is this cell 加班 (red text, owner 2026-12-24)? The same definition as the 加班 column of the statistics: regular work on
 * a SpecialDays 加班日. 補班 (預存時數) is another thing and stays as it is, also on such a day.
 */
export const isOvertimeWork = (day: { special: { kind: string } | null } | undefined, cell: GridCell): boolean =>
  day?.special?.kind === 'overtime' && cell.kind === 'on' && !cell.makeup;

/** A shift that is not open that day (owner 2026-12-24): the 晚班 of a SpecialDays 「只開早班」 day (除夕). */
export const isShiftClosed = (day: { special: { kind: string } | null } | undefined, shift: ShiftCode): boolean =>
  day?.special?.kind === 'earlyOnly' && shift === 'late';

export const CLOSED_NAME = '不開晚班';

/** Does this cell wear the closed grey? Real leave keeps its own colour, the only thing that says which leave it is. */
export const wearsClosed = (day: Parameters<typeof isShiftClosed>[0], shift: ShiftCode, cell: GridCell): boolean =>
  isShiftClosed(day, shift) && cell.kind !== 'leave';

/** "初一、初二" of the 加班日 among `dates` (加班日 when a note names no such day); '' without any. */
export function holidayNames(dates: { special: { kind: SpecialDayKind; note: string } | null }[]): string {
  const names = dates.flatMap((d) => (d.special?.kind === 'overtime' ? [specialMark(d.special)] : []));
  return [...new Set(names.map((n) => (n === SPECIAL_TAG.overtime ? SPECIAL_TITLE.overtime : n)))].join('、');
}

/** What an empty cell says while the roster is not published: not known yet (a blank cell would read as a day off). */
export const TBD_MARK = '·';

/** Name of a kind of leave from either source; null = the viewer may not see it. */
export const leaveName = (kind: ShownLeave | null): string =>
  kind === null ? LEAVE_NAME.unknown : kind === 'designated' || kind === 'annual' ? LEAVE_NAME[kind] : LEAVE_KIND_LABEL[kind];

export type FormKind = keyof typeof LEAVE_KIND_CHAR;
/** The 請假單 kinds without a colour of their own (特休 has one). */
export const isFormKind = (kind: ShownLeave | null): kind is FormKind => kind !== null && kind in LEAVE_KIND_CHAR;

export type CellLook =
  | { kind: 'on'; text: string; ring: 'makeup' | 'manual' | null }
  | { kind: 'leave'; leave: LeaveKey }
  /** 請假單: the 'unknown' colour without its lines, and the character of the kind. */
  | { kind: 'form'; text: string; name: string }
  | { kind: 'unavailable' }
  | { kind: 'off' };

/** What one cell looks like. `showManual`: the 手動調整 ring (only the manager's own grid). */
export function cellLook(cell: GridCell, alias: string, opts: { showManual: boolean }): CellLook {
  if (cell.kind === 'on') {
    const ring = cell.makeup ? 'makeup' : cell.manual && opts.showManual ? 'manual' : null;
    return { kind: 'on', text: alias, ring };
  }
  if (cell.kind === 'leave') {
    const t = cell.leaveType;
    return isFormKind(t) ? { kind: 'form', text: LEAVE_KIND_CHAR[t], name: leaveName(t) } : { kind: 'leave', leave: t ?? 'unknown' };
  }
  if (cell.kind === 'unavailable') return { kind: 'unavailable' };
  return { kind: 'off' };
}

export interface LegendItem {
  label: string;
  /** Absent = a text-only note. */
  swatch?: { fill?: string; hatch?: Hatch; ring?: string; char?: string; /** Text colour of `char` on paper / images (the screen takes it from `cls`). */ charColor?: string; /** CSS class that carries the theme-aware look (disabled cells). */ cls?: string };
}

export const ROLE_NAME = { pharmacist: '藥師', assistant: '助理' } as const;
/** Word on a day whose leave places are all taken, per role; OVER_TAG when there are more than the cap (預排休 page). */
export const FULL_TAG = '額滿';
export const OVER_TAG = '超額';

/** The legend under every roster picture, derived from what the grid actually contains. */
export function legendItems(grid: PeriodGrid, opts: { showManual: boolean }): LegendItem[] {
  const cells = grid.shifts.flatMap((s) => s.rows.flatMap((r) => r.cells));
  const open = !!grid.unpublished;
  const items: LegendItem[] = [open ? { label: '班表未公佈（不是休假）', swatch: { char: TBD_MARK, cls: 'sw-tbd' } } : { label: '單字＝上班（同事簡稱）', swatch: { char: '字' } }];
  // cls = the palette's own class (colour, hatch and the theme twin come from the generated CSS).
  for (const t of LEAVE_ORDER) items.push({ label: LEAVE_NAME[t], swatch: { fill: LEAVE_FILL[t], hatch: LEAVE_HATCH[t], cls: `lv-${t}` } });
  if (cells.some((c) => c.kind === 'leave' && !c.leaveType)) {
    items.push({ label: LEAVE_NAME.unknown, swatch: { fill: LEAVE_FILL.unknown, cls: 'lv-unknown' } });
  }
  const forms = new Set(cells.flatMap((c) => (c.kind === 'leave' && isFormKind(c.leaveType) ? [c.leaveType] : [])));
  for (const k of Object.keys(LEAVE_KIND_CHAR) as FormKind[]) {
    if (forms.has(k)) items.push({ label: leaveName(k), swatch: { fill: LEAVE_FILL.unknown, char: LEAVE_KIND_CHAR[k], charColor: leaveInk('unknown'), cls: 'lv-form' } });
  }
  if (cells.some((c) => c.kind === 'unavailable')) items.push({ label: `${UNAVAILABLE.name}（休早班／休晚班）`, swatch: { fill: UNAVAILABLE.fill, hatch: UNAVAILABLE.hatch, cls: 'unavailable' } });
  if (cells.some((c) => c.kind === 'on' && c.makeup)) {
    items.push({ label: '補班（預存時數，不計天數）', swatch: { ring: MAKEUP_RING, char: '字' } });
  }
  if (opts.showManual && cells.some((c) => c.kind === 'on' && !c.makeup && c.manual)) {
    items.push({ label: '手動調整', swatch: { ring: MANUAL_RING, char: '字' } });
  }
  if (!open) items.push({ label: '人數：正常顯示總數，異常顯示 藥師+助理（含晚班超過人數上限）' });
  if (grid.shifts.some((s) => s.counts.some((_, i) => countLabel(s, i).flag))) {
    items.push({ label: '人數異常（低於最少、超過上限、無藥師）', swatch: { fill: COUNT_ALERT.fill, char: '1+3', charColor: COUNT_ALERT.color, cls: 'sw-alert' } });
  }
  if (grid.shifts.some((s) => grid.dates.some((d) => isShiftClosed(d, s.shift)))) {
    items.push({ label: `${CLOSED_NAME}（只開早班的日子）`, swatch: { fill: CLOSED_SHIFT.fill, cls: 'sw-closed' } });
  }
  const holidays = holidayNames(grid.dates);
  if (holidays) items.push({ label: open ? `${holidays}＝年假底色` : `${holidays}＝年假底色（有簡稱＝有加班）`, swatch: { fill: LEAVE_FILL.annual, cls: 'lv-annual' } });
  if (grid.shifts.some((s) => s.rows.some((r) => r.cells.some((c, i) => isOvertimeWork(grid.dates[i], c))))) {
    items.push({ label: '紅字＝加班', swatch: { fill: LEAVE_FILL.annual, char: '字', charColor: overtimeInk(), cls: 'lv-annual sw-ot' } });
  }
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
