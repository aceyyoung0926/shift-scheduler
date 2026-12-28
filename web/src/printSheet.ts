// Printable / downloadable six-week roster (T13): laid out as data, drawn on a
// canvas. Two pictures come out of it, both built from the same cell vocabulary
// as the on-screen grids (web/src/rosterCell.ts):
//   - the roster alone (early table on top, late table below) -> printed on one
//     landscape page and saved as image 1;
//   - the 本期統計 table on its own -> saved as image 2 (never printed with the roster).

import type { GridCell, PeriodGrid } from '../../src/app/getPeriodGrid';
import { monthParity } from '../../src/domain/appearance';
import { CLOSED_SHIFT, closedInk, leaveInk, monthHead, overtimeInk, preLeaveOver, preLeaveOverLook } from './leavePalette';
import { shiftTitle } from './shiftTitle';
import {
  aliasOf, cellLook, countLabel, COUNT_ALERT, exportBaseName, isOvertimeWork, legendItems, specialMark, wearsAnnual, wearsClosed,
  LEAVE_FILL, LEAVE_HATCH, MAKEUP_RING, SHIFT_INK, UNAVAILABLE,
  type Hatch, type LegendItem,
} from './rosterCell';
import type { SpecialDayKind } from '../../src/domain/types';
import { holidayLegend, newYearRule, type NoteDay } from './holidayNote';

export interface SheetCell {
  /** Lines are separated by "\n". */
  text: string;
  span?: number;
  fill?: string;
  /** Lines over the fill, so kinds of leave (and 不排此班) differ in grayscale. */
  hatch?: Hatch;
  /** Inset ring colour (補班). */
  ring?: string;
  color?: string;
  bold?: boolean;
  align?: 'left' | 'center';
  /** Font size in sheet px; default is the sheet's body font. */
  size?: number;
  /** Thicker line on the left (start of a week). */
  ruleLeft?: boolean;
}

export interface SheetRow {
  height: number;
  cells: SheetCell[];
  /** Thicker line above (pharmacists → assistants). */
  ruleAbove?: boolean;
  /** No grid lines around the row (section titles). */
  plain?: boolean;
}

export interface SheetTable {
  /** Column widths in sheet px. */
  widths: number[];
  rows: SheetRow[];
}

export interface PrintSheet {
  width: number;
  height: number;
  title: string;
  /** Right-aligned next to the title. */
  note: string;
  tables: SheetTable[];
  /** Legend wrapped into lines (estimated widths; see wrapLegend). */
  legend: LegendItem[][];
  /** Default font size of the table cells. */
  bodyFont: number;
  smallFont: number;
  /** File name without extension, also the print job's title. */
  baseName: string;
}

export const PAD = 16;
export const TITLE_H = 34;
export const GAP = 12;
export const LEGEND_H = 22;
export const NAME_W = 60;
export const DAY_W = 31;
/** Row height of the exported image; print stretches it to fill the page (see rowHeightForPage). */
export const DEFAULT_ROW_H = 22;
export const MIN_ROW_H = 18;
/** Height of each date-header row (日期 / 週 / 特殊日). */
export const HEAD_ROW_H = 20;
export const SECTION_H = 26;
export const SECTION_GAP = 6;
const MAX_ROW_H = 30;

const FONT_FAMILY = '"PingFang TC", "Noto Sans TC", "Noto Sans CJK TC", "Microsoft JhengHei", "Heiti TC", sans-serif';
export const INK = '#1d2329';
export const MUTED = '#6b7580';
export const ACCENT = '#1f7a5c';
const LINE = '#c9ced4';
const RULE = '#5b636b';
export const HEAD_FILL = '#f1f3f5';
export const WEEKEND_FILL = '#fdeeee';
const LOW = { fill: '#fde2df', color: '#c0392b' };
const HIGH = { fill: '#ffe8cc', color: '#c25700' };
const SPECIAL_FILL: Record<SpecialDayKind, string> = { holiday: '#ffe7a8', earlyOnly: '#ffd7a8', overtime: '#e6dcf7' };

export const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];

const md = (iso: string) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;
export const ymd = (iso: string) => `${iso.slice(0, 4)}/${md(iso)}`;
export const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

export interface SheetOptions {
  /** The period is not published yet. */
  draft: boolean;
  /** "2026/12/22 15:30" or similar, printed in the corner. */
  printedAt: string;
  /** Row height in sheet px (default 22). */
  rowHeight?: number;
  /** 每人每週天數偏離目標的說明, one line each, printed under the legend (主管／店長 pages only). */
  notes?: string[];
}

/** Estimated drawn width of a legend item, in sheet px (CJK = 1em, ASCII ≈ 0.6em). */
function legendItemWidth(item: LegendItem, size: number): number {
  const text = [...item.label].reduce((w, ch) => w + (ch.charCodeAt(0) > 255 ? size : size * 0.6), 0);
  return (item.swatch ? 24 : 0) + text + 16;
}

/** Breaks the legend into lines no wider than `maxWidth`. */
export function wrapLegend(items: LegendItem[], maxWidth: number, size: number): LegendItem[][] {
  const lines: LegendItem[][] = [[]];
  let w = 0;
  for (const it of items) {
    const iw = legendItemWidth(it, size);
    if (w + iw > maxWidth && lines[lines.length - 1].length) {
      lines.push([]);
      w = 0;
    }
    lines[lines.length - 1].push(it);
    w += iw;
  }
  return lines;
}

/** 國定假日 of the sheet, on lines of their own under the legend. */
export function holidayLines(dates: readonly NoteDay[], maxWidth: number, size: number): LegendItem[][] {
  const items = holidayLegend(dates);
  const rule = newYearRule(dates);
  return [...(items.length ? wrapLegend(items, maxWidth, size) : []), ...(rule ? wrapLegend([{ label: rule }], maxWidth, size) : [])];
}

export const fonts = (rowH: number) => {
  const bodyFont = Math.round(rowH * 0.62);
  return { bodyFont, smallFont: Math.max(10, Math.round(bodyFont * 0.85)) };
};

type HeaderDate = { date: string; weekday: number; special: { kind: SpecialDayKind; note: string } | null };

/**
 * The date header of every roster-shaped sheet, one row per fact so nothing is stacked in a tiny cell:
 * 日期 (day of month; M/D on the first day and on the 1st), 週 (weekday), and — only when the period
 * has special days — 特殊日 (除夕 / 初一 / 假 / 早 / 加). The 單月/雙月 colour is on the 日期 row ONLY;
 * 週 and 特殊日 carry no month colour and no weekend strip. Week dividers are kept.
 */
export function dateHeaderRows(dates: HeaderDate[], smallFont: number): SheetRow[] {
  const label = (text: string): SheetCell => ({ text, align: 'left', color: MUTED, size: smallFont, fill: HEAD_FILL });
  const monthCell = (d: HeaderDate, i: number): Pick<SheetCell, 'fill' | 'color' | 'bold' | 'ruleLeft' | 'size'> => {
    const m = monthHead(monthParity(d.date));
    return { fill: m.fill, color: m.ink, bold: true, size: smallFont, ruleLeft: i > 0 && d.weekday === 0 };
  };
  const rows: SheetRow[] = [
    {
      height: HEAD_ROW_H,
      cells: [
        label('日期'),
        ...dates.map((d, i): SheetCell => {
          const day = Number(d.date.slice(8, 10));
          return { ...monthCell(d, i), text: i === 0 || day === 1 ? md(d.date) : String(day) };
        }),
      ],
    },
    {
      height: HEAD_ROW_H,
      cells: [
        label('週'),
        // 週: no month colour, no fill (white), plain ink; weekends are told apart by the body-column tint only.
        ...dates.map((d, i): SheetCell => ({ text: WEEKDAYS[d.weekday], color: INK, size: smallFont, ruleLeft: i > 0 && d.weekday === 0 })),
      ],
    },
  ];
  if (dates.some((d) => d.special)) {
    rows.push({
      height: HEAD_ROW_H,
      cells: [
        label('特殊日'),
        ...dates.map((d, i): SheetCell => ({
          text: d.special ? specialMark(d.special) : '',
          fill: d.special ? SPECIAL_FILL[d.special.kind] : HEAD_FILL,
          color: INK,
          bold: true,
          size: smallFont,
          ruleLeft: i > 0 && d.weekday === 0,
        })),
      ],
    });
  }
  return rows;
}

/** Section title ("早班 07:30–16:00／…") in a band of its own, then a spacer, so it never touches the date header. */
export function sectionTitleRows(title: string, span: number, bodyFont: number): SheetRow[] {
  return [
    { height: SECTION_H, plain: true, cells: [{ text: title, span, color: ACCENT, bold: true, align: 'left', size: bodyFont }] },
    { height: SECTION_GAP, plain: true, cells: [{ text: '', span }] },
  ];
}

/**
 * The roster picture: early table on top, late table below, then the legend.
 * No statistics (see buildStatsSheet). A working cell is the person's one-character
 * name; leave is a background colour, 請假單 leave one colour and a character (same as on screen).
 */
export function buildRosterSheet(grid: PeriodGrid, opts: SheetOptions): PrintSheet {
  const dates = grid.dates;
  const n = dates.length;
  const rowH = opts.rowHeight ?? DEFAULT_ROW_H;
  const { bodyFont, smallFont } = fonts(rowH);
  const weekStart = (i: number) => i > 0 && dates[i].weekday === 0;
  const weekend = (i: number) => dates[i].weekday >= 5;

  const workCell = (c: GridCell, alias: string, shift: 'early' | 'late', i: number): SheetCell => {
    const base: SheetCell = { text: '', fill: weekend(i) ? WEEKEND_FILL : undefined, ruleLeft: weekStart(i) };
    const look = cellLook(c, alias, { showManual: false });
    const annual = wearsAnnual(dates[i], c); // 初一 / 初二
    if (annual) base.fill = LEAVE_FILL.annual;
    const closed = wearsClosed(dates[i], shift, c); // 除夕 晚班
    if (closed) base.fill = CLOSED_SHIFT.fill;
    if (look.kind === 'on') return { ...base, text: look.text, color: isOvertimeWork(dates[i], c) ? overtimeInk() : annual ? leaveInk('annual') : closed ? closedInk() : SHIFT_INK[shift], bold: true, ring: look.ring === 'makeup' ? MAKEUP_RING : undefined };
    if (look.kind === 'leave') return { ...base, fill: LEAVE_FILL[look.leave], hatch: LEAVE_HATCH[look.leave] };
    if (look.kind === 'form') return { ...base, text: look.text, fill: LEAVE_FILL.unknown, color: leaveInk('unknown'), bold: true };
    if (look.kind === 'unavailable') return { ...base, fill: annual || closed ? base.fill : UNAVAILABLE.fill, hatch: UNAVAILABLE.hatch };
    return base;
  };

  const widths = [NAME_W, ...dates.map(() => DAY_W)];
  const gridWidth = sum(widths);

  const tables: SheetTable[] = grid.shifts.map((s) => {
    const rows: SheetRow[] = [
      ...sectionTitleRows(shiftTitle(s.shift, s.times), n + 1, bodyFont),
      ...dateHeaderRows(dates, smallFont),
    ];
    s.rows.forEach((r, k) => {
      const alias = aliasOf(r);
      rows.push({
        height: rowH,
        ruleAbove: k > 0 && r.role !== s.rows[k - 1].role,
        cells: [
          { text: r.name, align: 'left', bold: r.role === 'pharmacist', color: INK },
          ...r.cells.map((c, i) => workCell(c, alias, s.shift, i)),
        ],
      });
    });
    rows.push({
      height: 20,
      ruleAbove: true,
      cells: [
        { text: '人數', align: 'left', color: MUTED, size: smallFont, fill: HEAD_FILL },
        ...s.counts.map((_, i): SheetCell => {
          const { text, flag } = countLabel(s, i);
          return flag
            ? { text, color: COUNT_ALERT.color, fill: COUNT_ALERT.fill, bold: true, size: smallFont, ruleLeft: weekStart(i) }
            : { text, color: INK, size: smallFont, fill: weekend(i) ? WEEKEND_FILL : HEAD_FILL, ruleLeft: weekStart(i) };
        }),
      ],
    });
    return { widths, rows };
  });

  const width = PAD * 2 + gridWidth;
  // The paper is posted for everyone: no 手動調整 ring, no 缺口 red text.
  const noteItems: LegendItem[] = opts.notes?.length ? [{ label: '每人每週天數偏離目標的說明：' }, ...opts.notes.map((label) => ({ label }))] : [];
  const legend = [...wrapLegend(legendItems(grid, { showManual: false }), gridWidth, smallFont), ...holidayLines(dates, gridWidth, smallFont), ...noteItems.map((i) => [i])];
  const tablesHeight = tables.reduce((h, t) => h + sum(t.rows.map((r) => r.height)), 0) + GAP * tables.length;
  return {
    width,
    height: PAD * 2 + TITLE_H + tablesHeight + LEGEND_H * legend.length,
    title: `班表 ${ymd(grid.period.startDate)}（${WEEKDAYS[dates[0].weekday]}）– ${ymd(grid.period.endDate)}（${WEEKDAYS[dates[n - 1].weekday]}）${opts.draft ? '　草稿・尚未發佈' : ''}`,
    note: `列印 ${opts.printedAt}`,
    tables,
    legend,
    bodyFont,
    smallFont,
    baseName: exportBaseName('班表', grid),
  };
}

/** Number of person rows on the roster picture (those stretch to fill the page). */
const personRows = (grid: PeriodGrid) => sum(grid.shifts.map((s) => s.rows.length));

/**
 * Row height that makes a sheet fill the paper's landscape page (clamped, so a short roster is not
 * stretched into a comic). `build` makes the sheet for a given row height; `rows` = how many person
 * rows it has (those are the rows that grow). The width is fixed by the 6 weeks.
 */
export function rowHeightFor(build: (rowHeight: number) => Pick<PrintSheet, 'width' | 'height'>, rows: number, paper: Paper): number {
  const probe = build(MIN_ROW_H);
  const p = PAPER[paper];
  const targetH = (probe.width * (p.h - MARGIN_MM * 2 - 1)) / (p.w - MARGIN_MM * 2 - 1);
  const fixed = probe.height - rows * MIN_ROW_H;
  const k = Math.floor((targetH - fixed) / Math.max(1, rows));
  return Math.max(MIN_ROW_H, Math.min(MAX_ROW_H, k));
}

export function rowHeightForPage(grid: PeriodGrid, paper: Paper, notes: string[] = []): number {
  return rowHeightFor((rowHeight) => buildRosterSheet(grid, { draft: false, printedAt: '', rowHeight, notes }), personRows(grid), paper);
}

/** 正規／目標 cell of the stats picture, coloured like the week cells (fewer = red, more = orange). */
function targetSheetCell(r: NonNullable<PeriodGrid['stats']>['rows'][number]): SheetCell {
  if (r.targetDays == null) return { text: '–', color: INK };
  const mark = r.totalMark === 'low' ? LOW : r.totalMark === 'high' ? HIGH : null;
  return { text: `${r.regularDays}／${r.targetDays}`, fill: mark?.fill, color: mark?.color ?? INK, bold: !!mark };
}

/** 預排休 / 特休 cell: solid alert colour with readable ink when the two add up above the cap (same rule as the screen table). */
function preLeaveSheetCell(n: number | undefined, over: boolean): SheetCell {
  if (!over) return { text: String(n ?? '–'), color: INK };
  const look = preLeaveOverLook('light');
  return { text: String(n ?? '–'), fill: look.fill, color: look.ink, bold: true };
}

/** The 本期統計 picture on its own (image 2). Null for a grid cached before the stats existed, or whose roster is not published. */
export function buildStatsSheet(grid: PeriodGrid, opts: Pick<SheetOptions, 'draft' | 'printedAt'>): PrintSheet | null {
  if (!grid.stats || grid.unpublished) return null;
  const { weeks, rows } = grid.stats;
  const rowH = 28;
  const bodyFont = 16;
  const smallFont = 13;
  const cols = ['總天數', '正規\n／目標', '預排休', '特休', '年假', '早班', '週末', '國定\n假日', '加班'];
  const widths = [90, ...weeks.map(() => 64), ...cols.map(() => 62)];
  const head: SheetCell[] = [
    { text: '', fill: HEAD_FILL },
    ...weeks.map((w, i) => ({ text: `第${i + 1}週\n${md(w)}`, fill: HEAD_FILL, bold: true, size: smallFont })),
    ...cols.map((c) => ({ text: c, fill: HEAD_FILL, bold: true, size: smallFont })),
  ];
  const statRows: SheetRow[] = [
    { height: 40, cells: head },
    ...rows.map((r, k): SheetRow => ({
      height: rowH,
      ruleAbove: k > 0 && r.role !== rows[k - 1].role,
      cells: [
        { text: r.name, align: 'left', bold: r.role === 'pharmacist', color: INK },
        ...r.weeks.map((w): SheetCell => {
          const mark = w.mark === 'low' ? LOW : w.mark === 'high' ? HIGH : null;
          return { text: String(w.days), fill: mark?.fill, color: mark?.color ?? INK, bold: !!mark };
        }),
        { text: String(r.totalDays), bold: true, color: INK },
        targetSheetCell(r),
        preLeaveSheetCell(r.leaveByKind?.designated, preLeaveOver(r.leaveByKind?.designated, r.leaveByKind?.special)),
        preLeaveSheetCell(r.leaveByKind?.special, preLeaveOver(r.leaveByKind?.designated, r.leaveByKind?.special)),
        { text: String(r.leaveByKind?.annual ?? '–'), color: INK },
        ...[r.earlyShifts, r.weekendDays, r.holidayDays, r.overtimeDays].map((v) => ({ text: String(v), color: INK })),
      ],
    })),
  ];
  const tableW = sum(widths);
  const legend = wrapLegend(
    [
      { label: '低於每週彈性下限（每週 4–6 天可彈性調整、以每期總天數為準）', swatch: { fill: LOW.fill } },
      { label: '達每週上限', swatch: { fill: HIGH.fill } },
      { label: '正規／目標：本期正規班天數對每期上班天數扣本期休假與國定假日（初一、初二）天數（紅＝少、橘＝多）' },
      { label: '預排休＝指定休假天數（特休、年假另列，三欄不重複；預排休＋特休超過 6 天，兩格標紅；事假、病假等請假單不在此表）' },
      { label: '每週天數含加班日' },
      { label: '週末不含國定假日與加班日（只計薪、照常排班的假日仍算週末）' },
    ],
    tableW,
    smallFont,
  );
  const d0 = grid.period.startDate;
  const d1 = grid.period.endDate;
  return {
    width: PAD * 2 + tableW,
    height: PAD * 2 + TITLE_H + sum(statRows.map((r) => r.height)) + GAP + LEGEND_H * legend.length,
    title: `本期統計 ${ymd(d0)} – ${ymd(d1)}${opts.draft ? '　草稿・尚未發佈' : ''}`,
    note: `列印 ${opts.printedAt}`,
    tables: [{ widths, rows: statRows }],
    legend,
    bodyFont,
    smallFont,
    baseName: exportBaseName('統計', grid),
  };
}

// ---- drawing ----

const font = (size: number, bold = false) => `${bold ? '700' : '400'} ${size}px ${FONT_FAMILY}`;

/** Diagonal lines over a rectangle (clipped to it). */
function hatchRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, hatch: Hatch): void {
  if (hatch === 'none') return;
  g.save();
  g.beginPath();
  g.rect(x, y, w, h);
  g.clip();
  g.strokeStyle = 'rgba(0,0,0,0.3)';
  g.lineWidth = 1;
  const step = 5;
  if (hatch === 'horizontal' || hatch === 'vertical') {
    g.beginPath();
    for (let o = 0; o < (hatch === 'horizontal' ? h : w); o += step) {
      if (hatch === 'horizontal') {
        g.moveTo(x, y + o + 0.5);
        g.lineTo(x + w, y + o + 0.5);
      } else {
        g.moveTo(x + o + 0.5, y);
        g.lineTo(x + o + 0.5, y + h);
      }
    }
    g.stroke();
    g.restore();
    return;
  }
  const dirs = hatch === 'cross' ? [1, -1] : [1];
  for (const dir of dirs) {
    g.beginPath();
    for (let o = -h; o < w + h; o += step) {
      if (dir === 1) {
        g.moveTo(x + o, y);
        g.lineTo(x + o + h, y + h);
      } else {
        g.moveTo(x + o + h, y);
        g.lineTo(x + o, y + h);
      }
    }
    g.stroke();
  }
  g.restore();
}

/** Draws the sheet; `scale` = device pixels per sheet px. */
export function drawSheet(sheet: PrintSheet, scale: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(sheet.width * scale);
  canvas.height = Math.ceil(sheet.height * scale);
  const g = canvas.getContext('2d')!;
  g.scale(scale, scale);
  g.fillStyle = '#fff';
  g.fillRect(0, 0, sheet.width, sheet.height);
  g.textBaseline = 'middle';

  g.fillStyle = INK;
  g.font = font(18, true);
  g.textAlign = 'left';
  g.fillText(sheet.title, PAD, PAD + TITLE_H / 2 - 4);
  g.fillStyle = MUTED;
  g.font = font(sheet.smallFont);
  g.textAlign = 'right';
  g.fillText(sheet.note, sheet.width - PAD, PAD + TITLE_H / 2 - 4);

  let y = PAD + TITLE_H;
  for (const t of sheet.tables) {
    const tableW = sum(t.widths);
    for (const row of t.rows) {
      let x = PAD;
      let col = 0;
      for (const c of row.cells) {
        const span = c.span ?? 1;
        const w = sum(t.widths.slice(col, col + span));
        if (c.fill) {
          g.fillStyle = c.fill;
          g.fillRect(x, y, w, row.height);
        }
        if (c.hatch) hatchRect(g, x, y, w, row.height, c.hatch);
        if (!row.plain) {
          g.strokeStyle = LINE;
          g.lineWidth = 0.6;
          g.strokeRect(x, y, w, row.height);
        }
        if (c.ruleLeft) {
          g.strokeStyle = RULE;
          g.lineWidth = 1.4;
          g.beginPath();
          g.moveTo(x, y);
          g.lineTo(x, y + row.height);
          g.stroke();
        }
        if (c.ring) {
          g.strokeStyle = c.ring;
          g.lineWidth = 1.6;
          g.strokeRect(x + 1.5, y + 1.5, w - 3, row.height - 3);
        }
        if (c.text) {
          const size = c.size ?? sheet.bodyFont;
          const lines = c.text.split('\n');
          const lh = size * 1.15;
          g.font = font(size, c.bold);
          g.fillStyle = c.color ?? INK;
          g.textAlign = c.align === 'left' ? 'left' : 'center';
          const tx = c.align === 'left' ? x + 5 : x + w / 2;
          lines.forEach((line, k) => {
            g.fillText(line, tx, y + row.height / 2 + (k - (lines.length - 1) / 2) * lh, w - 4);
          });
        }
        x += w;
        col += span;
      }
      if (row.ruleAbove) {
        g.strokeStyle = RULE;
        g.lineWidth = 1.4;
        g.beginPath();
        g.moveTo(PAD, y);
        g.lineTo(PAD + tableW, y);
        g.stroke();
      }
      y += row.height;
    }
    y += GAP;
  }

  // Legend: a swatch (same look as the cells) and its label, wrapped in lines.
  g.font = font(sheet.smallFont);
  g.textAlign = 'left';
  for (const line of sheet.legend) {
    let x = PAD;
    const cy = y + LEGEND_H / 2 - 4;
    for (const item of line) {
      const sw = item.swatch;
      if (sw) {
        const sx = x;
        const sy = cy - 7;
        if (sw.fill) {
          g.fillStyle = sw.fill;
          g.fillRect(sx, sy, 20, 14);
        }
        if (sw.hatch) hatchRect(g, sx, sy, 20, 14, sw.hatch);
        g.strokeStyle = '#8a929a';
        g.lineWidth = 0.7;
        g.strokeRect(sx, sy, 20, 14);
        if (sw.ring) {
          g.strokeStyle = sw.ring;
          g.lineWidth = 1.6;
          g.strokeRect(sx + 1.5, sy + 1.5, 17, 11);
        }
        if (sw.char) {
          g.fillStyle = sw.charColor ?? INK;
          g.font = font(sheet.smallFont, true);
          g.textAlign = 'center';
          g.fillText(sw.char, sx + 10, cy);
          g.textAlign = 'left';
          g.font = font(sheet.smallFont);
        }
        x += 24;
      }
      g.fillStyle = MUTED;
      g.fillText(item.label, x, cy);
      x += g.measureText(item.label).width + 16;
    }
    y += LEGEND_H;
  }
  return canvas;
}

// ---- print and download ----

export type Paper = 'A4' | 'A3';
/** Landscape page size and margin in mm. */
const PAPER: Record<Paper, { w: number; h: number }> = { A4: { w: 297, h: 210 }, A3: { w: 420, h: 297 } };
const MARGIN_MM = 8;

/** Image size in mm that fits one landscape page (1 mm spare so no blank 2nd page). */
export function fitOnPage(sheet: Pick<PrintSheet, 'width' | 'height'>, paper: Paper): { w: number; h: number } {
  const p = PAPER[paper];
  const availW = p.w - MARGIN_MM * 2 - 1;
  const availH = p.h - MARGIN_MM * 2 - 1;
  const k = Math.min(availW / sheet.width, availH / sheet.height);
  return { w: Math.floor(sheet.width * k * 10) / 10, h: Math.floor(sheet.height * k * 10) / 10 };
}

/**
 * Puts the sheet where the print stylesheet looks for it (#print-root, drawn synchronously so it is
 * there when the browser asks for the page) and returns the function that removes it again.
 */
function mountPrintRoot(sheet: PrintSheet, paper: Paper): () => void {
  document.getElementById('print-root')?.remove();
  document.getElementById('print-page')?.remove();
  const size = fitOnPage(sheet, paper);
  const style = document.createElement('style');
  style.id = 'print-page';
  style.textContent = `@page { size: ${paper} landscape; margin: ${MARGIN_MM}mm; }`;
  const root = document.createElement('div');
  root.id = 'print-root';
  // ~300 dpi on A4, ~210 dpi on A3.
  const canvas = drawSheet(sheet, 3);
  canvas.setAttribute('aria-label', sheet.title);
  canvas.style.width = `${size.w}mm`;
  canvas.style.height = `${size.h}mm`;
  root.append(canvas);
  document.head.append(style);
  document.body.append(root);
  // The browser names the print job / saved PDF after the document title.
  const oldTitle = document.title;
  document.title = sheet.baseName;
  return () => {
    document.title = oldTitle;
    root.remove();
    style.remove();
  };
}

/** Opens the browser's print dialog with the sheet on one landscape page. */
export function printSheet(sheet: PrintSheet, paper: Paper): void {
  const cleanup = mountPrintRoot(sheet, paper);
  const done = () => {
    cleanup();
    window.removeEventListener('afterprint', done);
  };
  window.addEventListener('afterprint', done);
  window.print();
}

// ---- Ctrl+P ----
// A page that shows a roster registers what Ctrl+P (or the browser menu) should print. The
// print stylesheet hides everything except #print-root, so without this the paper would be blank.

type CtrlPrint = () => { sheet: PrintSheet; paper: Paper } | null;
let ctrlPrint: CtrlPrint | null = null;
let ctrlCleanup: (() => void) | null = null;

/** The sheet Ctrl+P prints on the page now on screen (null = this page has nothing of its own to print). */
export function setCtrlPrint(provider: CtrlPrint | null): void {
  ctrlPrint = provider;
}

if (typeof window !== 'undefined') {
  window.addEventListener('beforeprint', () => {
    if (document.getElementById('print-root') || !ctrlPrint) return; // our own print button, or no roster here
    const job = ctrlPrint();
    if (job) ctrlCleanup = mountPrintRoot(job.sheet, job.paper);
  });
  window.addEventListener('afterprint', () => {
    ctrlCleanup?.();
    ctrlCleanup = null;
  });
}

function dataUrlToBlob(url: string): Blob {
  const [head, b64] = url.split(',');
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: head.slice(5, head.indexOf(';')) });
}

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function clickDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/** Pause between two downloads: browsers drop (or ask about) clicks that arrive in the same tick. */
const DOWNLOAD_GAP_MS = 500;

/**
 * Saves several sheets as PNG files in one go (roster, then stats).
 * Phones get ONE share sheet holding all the files (save to Photos, send to LINE);
 * everything else downloads them one after the other with distinct file names
 * (Chrome asks once to allow multiple downloads). The canvases are drawn
 * synchronously so the tap still counts as the user gesture that sharing needs.
 */
export async function downloadPngs(sheets: PrintSheet[]): Promise<'shared' | 'downloaded' | 'cancelled'> {
  const files = sheets.map((sheet) => {
    const blob = dataUrlToBlob(drawSheet(sheet, 2).toDataURL('image/png'));
    return { sheet, blob, file: new File([blob], `${sheet.baseName}.png`, { type: 'image/png' }) };
  });
  const touch = window.matchMedia?.('(pointer: coarse)').matches;
  const all = files.map((f) => f.file);
  if (touch && navigator.canShare?.({ files: all })) {
    try {
      await navigator.share({ files: all, title: sheets[0].title });
      return 'shared';
    } catch (err) {
      if ((err as Error).name === 'AbortError') return 'cancelled';
      // Sharing refused: fall through to plain downloads.
    }
  }
  for (const [k, f] of files.entries()) {
    if (k) await wait(DOWNLOAD_GAP_MS);
    clickDownload(f.blob, f.file.name);
  }
  return 'downloaded';
}
