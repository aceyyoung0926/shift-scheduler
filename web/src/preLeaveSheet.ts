// The 預排休 grids as a printable / downloadable sheet: the same PrintSheet vocabulary as the
// roster (printSheet.ts draws it), with every colour read from the one leave palette (so the 主管's
// 顏色與格線設定 apply), early table on top, late table below, one table when only one shift is shown.

import type { PreLeaveCell, PreLeaveOvertime, PreLeaveView } from '../../src/app/preLeave';
import type { ShiftCode } from '../../src/domain/types';
import { LEAVE_FILL, LEAVE_HATCH, LEAVE_NAME, LEAVE_ORDER, LEAVE_SHORT, UNAVAILABLE, leaveInk } from './leavePalette';
import {
  ACCENT, DAY_W, DEFAULT_ROW_H, HEAD_FILL, INK, MUTED, NAME_W, GAP, LEGEND_H, PAD, TITLE_H, WEEKEND_FILL,
  dayHeaderCell, fonts, sum, wrapLegend, ymd,
  type PrintSheet, type SheetCell, type SheetOptions, type SheetRow, type SheetTable,
} from './printSheet';
import type { GridMode } from './preLeaveFace';
import { SHIFT_INK, SPECIAL_TAG, sanitizeFileName, type LegendItem } from './rosterCell';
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

/** The sheet of the shifts the page shows (`mode`), for the period of `view`. */
export function buildPreLeaveSheet(view: PreLeaveView, mode: GridMode, opts: Pick<SheetOptions, 'printedAt'> & { rowHeight?: number }): PrintSheet {
  const dates = view.dates;
  const rowH = opts.rowHeight ?? DEFAULT_ROW_H;
  const { bodyFont, smallFont } = fonts(rowH);
  const shifts: ShiftCode[] = mode === 'all' ? ['early', 'late'] : [mode];
  const hasSpecial = dates.some((d) => d.special);
  const widths = [NAME_W, ...dates.map(() => DAY_W)];
  const gridWidth = sum(widths);

  const tables: SheetTable[] = shifts.map((shift) => {
    const rows: SheetRow[] = [
      { height: 22, plain: true, cells: [{ text: shiftTitle(shift, undefined), span: dates.length + 1, color: ACCENT, bold: true, align: 'left', size: bodyFont }] },
      { height: hasSpecial ? 40 : 30, cells: [{ text: '', fill: HEAD_FILL }, ...dates.map((_, i) => dayHeaderCell(dates, i, smallFont))] },
    ];
    view.people.forEach((p, k) => {
      rows.push({
        height: rowH,
        ruleAbove: k > 0 && p.role !== view.people[k - 1].role,
        cells: [
          { text: p.name, align: 'left', bold: p.role === 'pharmacist', color: INK },
          ...dates.map((d, i): SheetCell => ({
            fill: d.weekday >= 5 ? WEEKEND_FILL : undefined,
            ruleLeft: i > 0 && d.weekday === 0,
            ...cellLook(p.cells[i], p.overtime[i], shift),
          })),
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
          const n = (role: 'pharmacist' | 'assistant') => view.people.filter((p) => p.role === role && p.cells[i]?.kind === 'leave').length;
          return { text: `${n('pharmacist')}+${n('assistant')}`, color: MUTED, size: smallFont, fill: d.weekday >= 5 ? WEEKEND_FILL : HEAD_FILL, ruleLeft: i > 0 && d.weekday === 0 };
        }),
      ],
    });
    return { widths, rows };
  });

  const items: LegendItem[] = [
    ...LEAVE_ORDER.map((t): LegendItem => ({ label: `${LEAVE_SHORT[t]}＝${LEAVE_NAME[t]}`, swatch: { fill: LEAVE_FILL[t], hatch: LEAVE_HATCH[t] } })),
    { label: '早／晚＝這天只上該班' },
    { label: '不排此班', swatch: { fill: UNAVAILABLE.fill, hatch: UNAVAILABLE.hatch } },
    { label: '加＝加班報名' },
    { label: '休假人數＝藥師+助理' },
    ...(['holiday', 'earlyOnly', 'overtime'] as const)
      .filter((k) => dates.some((d) => d.special?.kind === k))
      .map((k): LegendItem => ({ label: `${SPECIAL_TAG[k]}＝${SPECIAL_TITLE[k]}` })),
  ];
  const legend = wrapLegend(items, gridWidth, smallFont);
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
