// The 預排休 grids as a printable / downloadable sheet: the same PrintSheet vocabulary as the
// roster (printSheet.ts draws it), with every colour read from the one leave palette (so the 主管's
// 顏色與格線設定 apply), early table on top, late table below, one table when only one shift is shown.

import { leaveCountOn, type PreLeaveCell, type PreLeaveOvertime, type PreLeaveView } from '../../src/app/preLeave';
import type { ShiftCode } from '../../src/domain/types';
import { LEAVE_FILL, LEAVE_HATCH, LEAVE_NAME, LEAVE_ORDER, LEAVE_SHORT, UNAVAILABLE, leaveInk, overtimeInk } from './leavePalette';
import {
  DAY_W, DEFAULT_ROW_H, HEAD_FILL, INK, MUTED, NAME_W, GAP, LEGEND_H, PAD, TITLE_H, WEEKEND_FILL,
  dateHeaderRows, sectionTitleRows, fonts, sum, holidayLines, wrapLegend, ymd,
  type PrintSheet, type SheetCell, type SheetOptions, type SheetRow, type SheetTable,
} from './printSheet';
import type { GridMode } from './preLeaveFace';
import { COUNT_ALERT, SHIFT_INK, SPECIAL_TAG, holidayNames, sanitizeFileName, wearsAnnual, type LegendItem } from './rosterCell';
import { shiftTitle } from './shiftTitle';

const SHIFT_LABEL: Record<ShiftCode, string> = { early: '早班', late: '晚班' };
const SCOPE_LABEL: Record<GridMode, string> = { early: '早班', late: '晚班', all: '全部' };
const SPECIAL_TITLE = { holiday: '國定假日', earlyOnly: '只開早班', overtime: '加班日' } as const;

/** How one cell of the 預排休 view looks in the sheet of `shift` (what the page's cellFace says, drawn with the palette). */
function cellLook(c: PreLeaveCell | null, ot: PreLeaveOvertime | null, shift: ShiftCode): Pick<SheetCell, 'text' | 'fill' | 'hatch' | 'color' | 'bold'> {
  if (ot?.[shift]) return { text: '加', color: SHIFT_INK[shift], bold: true };
  if (!c) return { text: '' };
  if (c.kind === 'leave') return { text: LEAVE_SHORT[c.type], fill: LEAVE_FILL[c.type], hatch: LEAVE_HATCH[c.type], color: leaveInk(c.type), bold: true };
  if (c.kind === 'only' && c.shift === shift) return { text: c.shift === 'early' ? '早' : '晚', color: SHIFT_INK[c.shift], bold: true };
  return { text: '', fill: UNAVAILABLE.fill, hatch: UNAVAILABLE.hatch }; // 不排 this shift
}

/** `cellLook` on 初一 / 初二: the same text and marks on the 年假 colour; 加 is red. */
function annualLook(look: ReturnType<typeof cellLook>, overtime: boolean): ReturnType<typeof cellLook> {
  return { ...look, fill: LEAVE_FILL.annual, color: overtime ? overtimeInk() : leaveInk('annual') };
}

/** The sheet of the shifts the page shows (`mode`), for the period of `view`. */
export function buildPreLeaveSheet(view: PreLeaveView, mode: GridMode, opts: Pick<SheetOptions, 'printedAt'> & { rowHeight?: number }): PrintSheet {
  const dates = view.dates;
  const rowH = opts.rowHeight ?? DEFAULT_ROW_H;
  const { bodyFont, smallFont } = fonts(rowH);
  const shifts: ShiftCode[] = mode === 'all' ? ['early', 'late'] : [mode];
  const widths = [NAME_W, ...dates.map(() => DAY_W)];
  const gridWidth = sum(widths);

  const tables: SheetTable[] = shifts.map((shift) => {
    const rows: SheetRow[] = [
      ...sectionTitleRows(shiftTitle(shift, undefined), dates.length + 1, bodyFont),
      ...dateHeaderRows(dates, smallFont),
    ];
    view.people.forEach((p, k) => {
      rows.push({
        height: rowH,
        ruleAbove: k > 0 && p.role !== view.people[k - 1].role,
        cells: [
          { text: p.name, align: 'left', bold: p.role === 'pharmacist', color: INK },
          ...dates.map((d, i): SheetCell => {
            const look = cellLook(p.cells[i], p.overtime[i], shift);
            return {
              fill: d.weekday >= 5 ? WEEKEND_FILL : undefined,
              ruleLeft: i > 0 && d.weekday === 0,
              ...(wearsAnnual(d, p.overtime[i]?.[shift] ? null : p.cells[i]) ? annualLook(look, !!p.overtime[i]?.[shift]) : look),
            };
          }),
        ],
      });
    });
    // Whole-day leave per day, pharmacists + assistants (the same count the page shows under the grid).
    rows.push({
      height: 18,
      ruleAbove: true,
      cells: [
        { text: '休假人數', align: 'left', color: MUTED, size: smallFont, fill: HEAD_FILL },
        ...dates.map((d, i): SheetCell => {
          const c = leaveCountOn(view, i);
          return {
            text: c.over ? `${c.pharmacist}+${c.assistant}` : String(c.pharmacist + c.assistant),
            color: c.over ? COUNT_ALERT.color : MUTED,
            bold: c.over,
            size: smallFont,
            fill: c.over ? COUNT_ALERT.fill : d.weekday >= 5 ? WEEKEND_FILL : HEAD_FILL,
            ruleLeft: i > 0 && d.weekday === 0,
          };
        }),
      ],
    });
    return { widths, rows };
  });

  const items: LegendItem[] = [
    ...LEAVE_ORDER.map((t): LegendItem => ({ label: `${LEAVE_SHORT[t]}＝${LEAVE_NAME[t]}`, swatch: { fill: LEAVE_FILL[t], hatch: LEAVE_HATCH[t] } })),
    { label: '早／晚＝這天只上該班' },
    { label: '不排此班', swatch: { fill: UNAVAILABLE.fill, hatch: UNAVAILABLE.hatch } },
    { label: '加＝加班報名', ...(holidayNames(dates) ? { swatch: { fill: LEAVE_FILL.annual, char: '加', charColor: overtimeInk() } } : {}) },
    ...(holidayNames(dates) ? [{ label: `${holidayNames(dates)}＝年假底色（有「加」＝有加班）`, swatch: { fill: LEAVE_FILL.annual } } as LegendItem] : []),
    { label: '休假人數：正常顯示總數，超過每日上限時顯示 藥師+助理' },
    ...(dates.some((_, i) => leaveCountOn(view, i).over) ? [{ label: '休假人數異常', swatch: { fill: COUNT_ALERT.fill, char: '1+3', charColor: COUNT_ALERT.color, cls: 'sw-alert' } } as LegendItem] : []),
    ...(['holiday', 'earlyOnly', 'overtime'] as const)
      .filter((k) => dates.some((d) => d.special?.kind === k))
      .map((k): LegendItem => ({ label: `${SPECIAL_TAG[k]}＝${SPECIAL_TITLE[k]}` })),
  ];
  const legend = [...wrapLegend(items, gridWidth, smallFont), ...holidayLines(dates, gridWidth, smallFont)];
  const tablesHeight = tables.reduce((h, t) => h + sum(t.rows.map((r) => r.height)), 0) + GAP * tables.length;
  const w = view.window;
  return {
    width: PAD * 2 + gridWidth,
    height: PAD * 2 + TITLE_H + tablesHeight + LEGEND_H * legend.length,
    title: `預排休 ${ymd(w.startDate)} – ${ymd(w.endDate)}${mode === 'all' ? '' : `（${SHIFT_LABEL[mode]}）`}`,
    note: `列印 ${opts.printedAt}`,
    tables,
    legend,
    bodyFont,
    smallFont,
    baseName: sanitizeFileName(`預排休-${SCOPE_LABEL[mode]}-${w.startDate}_${w.endDate}`),
  };
}

/** Person rows on the sheet (those stretch to fill the printed page). */
export const preLeaveRows = (view: PreLeaveView, mode: GridMode): number => view.people.length * (mode === 'all' ? 2 : 1);
