// Printable six-week roster (T13): one sheet laid out as data, drawn on a
// canvas. The same picture is printed (A4 / A3 landscape, one page) and
// downloaded as a PNG for the LINE group, so both always look the same.

import type { GridCell, PeriodGrid } from '../../src/app/getPeriodGrid';
import type { SpecialDayKind } from '../../src/domain/types';

export interface SheetCell {
  /** Lines are separated by "\n". */
  text: string;
  span?: number;
  fill?: string;
  color?: string;
  bold?: boolean;
  align?: 'left' | 'center';
  /** Font size in sheet px; default BODY_FONT. */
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
  legend: string;
}

export const PAD = 16;
export const TITLE_H = 34;
export const GAP = 8;
export const LEGEND_H = 22;
const NAME_W = 70;
const DAY_W = 29;
const ROW_H = 18;
const BODY_FONT = 13;
const SMALL_FONT = 11;

const FONT_FAMILY = '"PingFang TC", "Noto Sans TC", "Noto Sans CJK TC", "Microsoft JhengHei", "Heiti TC", sans-serif';
const INK = '#1d2329';
const MUTED = '#6b7580';
const ACCENT = '#1f7a5c';
const LINE = '#c9ced4';
const RULE = '#5b636b';
const HEAD_FILL = '#f1f3f5';
const WEEKEND_FILL = '#fdeeee';
const WEEKEND_INK = '#c0392b';
const LEAVE_FILL = '#d9dcdf';
const SHIFT_INK = { early: '#a35f00', late: '#3b4fb0' } as const;
const LOW = { fill: '#fde2df', color: '#c0392b' };
const HIGH = { fill: '#ffe8cc', color: '#c25700' };
const SPECIAL_FILL: Record<SpecialDayKind, string> = { holiday: '#ffe7a8', earlyOnly: '#ffd7a8', overtime: '#e6dcf7' };
const SPECIAL_TAG: Record<SpecialDayKind, string> = { holiday: '假', earlyOnly: '早', overtime: '加' };

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];
const SHIFT_TITLE = { early: '早班 07:30–16:00', late: '晚班 15:00–23:00' } as const;

const md = (iso: string) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;
const ymd = (iso: string) => `${iso.slice(0, 4)}/${md(iso)}`;

export interface SheetOptions {
  /** The period is not published yet. */
  draft: boolean;
  /** "2026/12/22 15:30" or similar, printed in the corner. */
  printedAt: string;
}

/**
 * The paper roster: early table on top, late table below, each person's
 * one-character alias in the days they work, "休" for any kind of leave
 * (the paper is posted for everyone), the per-period stats underneath.
 */
export function buildPrintSheet(grid: PeriodGrid, opts: SheetOptions): PrintSheet {
  const dates = grid.dates;
  const n = dates.length;
  const weekStart = (i: number) => i > 0 && dates[i].weekday === 0;
  const weekend = (i: number) => dates[i].weekday >= 5;
  const hasSpecial = dates.some((d) => d.special);

  const dayHeader = (i: number): SheetCell => {
    const d = dates[i];
    const day = Number(d.date.slice(8, 10));
    const label = i === 0 || day === 1 ? md(d.date) : String(day);
    const lines = [label, WEEKDAYS[d.weekday]];
    if (hasSpecial) lines.push(d.special ? SPECIAL_TAG[d.special.kind] : '');
    return {
      text: lines.join('\n'),
      fill: d.special ? SPECIAL_FILL[d.special.kind] : weekend(i) ? WEEKEND_FILL : HEAD_FILL,
      color: weekend(i) ? WEEKEND_INK : INK,
      bold: true,
      size: SMALL_FONT,
      ruleLeft: weekStart(i),
    };
  };

  const workCell = (c: GridCell, alias: string, shift: 'early' | 'late', i: number): SheetCell => {
    const base: SheetCell = { text: '', fill: weekend(i) ? WEEKEND_FILL : undefined, ruleLeft: weekStart(i) };
    if (c.kind === 'on') return { ...base, text: alias, color: SHIFT_INK[shift], bold: true };
    if (c.kind === 'leave') return { ...base, text: '休', fill: LEAVE_FILL, color: INK, bold: true };
    return base; // off, or not this shift: nothing on paper
  };

  const widths = [NAME_W, ...dates.map(() => DAY_W)];
  const gridWidth = NAME_W + n * DAY_W;

  const shiftTables: SheetTable[] = grid.shifts.map((s) => {
    const rows: SheetRow[] = [
      { height: 22, plain: true, cells: [{ text: SHIFT_TITLE[s.shift], span: n + 1, color: ACCENT, bold: true, align: 'left', size: 13 }] },
      { height: hasSpecial ? 40 : 30, cells: [{ text: '', fill: HEAD_FILL }, ...dates.map((_, i) => dayHeader(i))] },
    ];
    s.rows.forEach((r, k) => {
      const alias = r.shortName || r.name.slice(0, 1);
      rows.push({
        height: ROW_H,
        ruleAbove: k > 0 && r.role !== s.rows[k - 1].role,
        cells: [
          { text: r.name, align: 'left', bold: r.role === 'pharmacist', color: INK },
          ...r.cells.map((c, i) => workCell(c, alias, s.shift, i)),
        ],
      });
    });
    rows.push({
      height: 18,
      ruleAbove: true,
      cells: [
        { text: '人數', align: 'left', color: MUTED, size: SMALL_FONT, fill: HEAD_FILL },
        ...s.counts.map((c, i) => ({
          text: `${c.pharmacist}+${c.assistant}`,
          color: MUTED,
          size: SMALL_FONT,
          fill: weekend(i) ? WEEKEND_FILL : HEAD_FILL,
          ruleLeft: weekStart(i),
        })),
      ],
    });
    return { widths, rows };
  });

  const tables = [...shiftTables];
  if (grid.stats) {
    const { weeks, rows } = grid.stats;
    const cols = ['總天數', '早班', '週末', '國定\n假日', '加班'];
    const statWidths = [NAME_W, ...weeks.map(() => 48), ...cols.map(() => 46)];
    const head: SheetCell[] = [
      { text: '', fill: HEAD_FILL },
      ...weeks.map((w, i) => ({ text: `第${i + 1}週\n${md(w)}`, fill: HEAD_FILL, bold: true, size: SMALL_FONT })),
      ...cols.map((c) => ({ text: c, fill: HEAD_FILL, bold: true, size: SMALL_FONT })),
    ];
    const statRows: SheetRow[] = [
      { height: 22, plain: true, cells: [{ text: '本期統計', span: statWidths.length, color: ACCENT, bold: true, align: 'left', size: 13 }] },
      { height: 30, cells: head },
      ...rows.map((r, k): SheetRow => ({
        height: ROW_H,
        ruleAbove: k > 0 && r.role !== rows[k - 1].role,
        cells: [
          { text: r.name, align: 'left', bold: r.role === 'pharmacist', color: INK },
          ...r.weeks.map((w): SheetCell => {
            const mark = w.mark === 'low' ? LOW : w.mark === 'high' ? HIGH : null;
            return { text: String(w.days), fill: mark?.fill, color: mark?.color ?? INK, bold: !!mark };
          }),
          { text: String(r.totalDays), bold: true, color: INK },
          ...[r.earlyShifts, r.weekendDays, r.holidayDays, r.overtimeDays].map((v) => ({ text: String(v), color: INK })),
        ],
      })),
    ];
    tables.push({ widths: statWidths, rows: statRows });
  }

  const tablesHeight = tables.reduce((h, t) => h + t.rows.reduce((a, r) => a + r.height, 0), 0) + GAP * tables.length;
  const legend =
    '休＝休假　人數＝藥師+助理　假＝國定假日　早＝只開早班　加＝加班日' +
    (grid.stats ? '　統計：紅＝低於每週目標　橘＝達每週上限　週末不含國定假日與加班日' : '');
  return {
    width: PAD * 2 + Math.max(gridWidth, ...tables.map((t) => t.widths.reduce((a, b) => a + b, 0))),
    height: PAD * 2 + TITLE_H + tablesHeight + LEGEND_H,
    title: `班表 ${ymd(grid.period.startDate)}（${WEEKDAYS[dates[0].weekday]}）– ${ymd(grid.period.endDate)}（${WEEKDAYS[dates[n - 1].weekday]}）${opts.draft ? '　草稿・尚未發佈' : ''}`,
    note: `列印 ${opts.printedAt}`,
    tables,
    legend,
  };
}

// ---- drawing ----

const font = (size: number, bold = false) => `${bold ? '700' : '400'} ${size}px ${FONT_FAMILY}`;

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
  g.font = font(SMALL_FONT);
  g.textAlign = 'right';
  g.fillText(sheet.note, sheet.width - PAD, PAD + TITLE_H / 2 - 4);

  let y = PAD + TITLE_H;
  for (const t of sheet.tables) {
    const tableW = t.widths.reduce((a, b) => a + b, 0);
    for (const row of t.rows) {
      let x = PAD;
      let col = 0;
      for (const c of row.cells) {
        const span = c.span ?? 1;
        const w = t.widths.slice(col, col + span).reduce((a, b) => a + b, 0);
        if (c.fill) {
          g.fillStyle = c.fill;
          g.fillRect(x, y, w, row.height);
        }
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
        if (c.text) {
          const size = c.size ?? BODY_FONT;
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

  g.fillStyle = MUTED;
  g.font = font(SMALL_FONT);
  g.textAlign = 'left';
  g.fillText(sheet.legend, PAD, y + LEGEND_H / 2 - 4);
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

/** Opens the browser's print dialog with the sheet on one landscape page. */
export function printSheet(sheet: PrintSheet, paper: Paper): void {
  document.getElementById('print-root')?.remove();
  document.getElementById('print-page')?.remove();
  const size = fitOnPage(sheet, paper);
  const style = document.createElement('style');
  style.id = 'print-page';
  style.textContent = `@page { size: ${paper} landscape; margin: ${MARGIN_MM}mm; }`;
  const root = document.createElement('div');
  root.id = 'print-root';
  const img = new Image();
  img.alt = sheet.title;
  img.style.width = `${size.w}mm`;
  img.style.height = `${size.h}mm`;
  // ~300 dpi on A4, ~210 dpi on A3.
  img.src = drawSheet(sheet, 3).toDataURL('image/png');
  root.append(img);
  document.head.append(style);
  document.body.append(root);
  const cleanup = () => {
    root.remove();
    style.remove();
    window.removeEventListener('afterprint', cleanup);
  };
  window.addEventListener('afterprint', cleanup);
  const go = () => window.print();
  if (img.complete) go();
  else img.onload = go;
}

function dataUrlToBlob(url: string): Blob {
  const [head, b64] = url.split(',');
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: head.slice(5, head.indexOf(';')) });
}

/**
 * Saves the sheet as a PNG. Phones get the share sheet (save to Photos, send
 * to LINE); everything else downloads the file. Built synchronously so the
 * tap still counts as the user gesture that sharing needs.
 */
export async function downloadPng(sheet: PrintSheet, fileName: string): Promise<'shared' | 'downloaded' | 'cancelled'> {
  const blob = dataUrlToBlob(drawSheet(sheet, 2).toDataURL('image/png'));
  const file = new File([blob], fileName, { type: 'image/png' });
  const touch = window.matchMedia?.('(pointer: coarse)').matches;
  if (touch && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: sheet.title });
      return 'shared';
    } catch (err) {
      if ((err as Error).name === 'AbortError') return 'cancelled';
      // Sharing refused: fall through to a plain download.
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return 'downloaded';
}
