import type { ImportPayload } from '../app/importPeriod';
import type { LeaveType, ShiftCode } from '../domain/types';
import type { SheetCells } from './xlsx';

// Reads the manager's hand-made roster workbook. Layout (one sheet):
//   - a date row (Excel serial dates, one column per day, 42 days),
//     then a weekday row, then one row per person with their name in the
//     column just left of the first date; the block ends at "班別人數".
//   - the first such block is the early shift, the second the late shift.
//     Further blocks (next period's leave sheet) are ignored.
//   - a cell holding text (the person's one-character alias) = on that shift.
//   - an empty cell with a background colour = leave; the colour is the kind.

/** Background fill -> kind of leave, as used on the manager's workbook. */
export const LEAVE_FILLS: { match: (fill: string) => boolean; type: LeaveType }[] = [
  // Grey: the default white theme colour darkened, or an explicit grey RGB.
  { match: (f) => /^theme:0:-/.test(f) || /^rgb:FF([0-9A-F]{2})\1\1$/.test(f) && f !== 'rgb:FFFFFFFF', type: 'designated' },
  { match: (f) => f.startsWith('theme:7:'), type: 'annual' }, // green
  { match: (f) => f.startsWith('theme:8:'), type: 'special' }, // yellow
];

const BLOCK_END = '班別人數';
const MIN_DAYS = 28;

export interface ParsedRoster {
  payload: ImportPayload;
  /** Things the reader skipped or could not interpret, for the preview. */
  notes: string[];
}

function colToNum(col: string): number {
  return [...col].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
}

function numToCol(n: number): string {
  let s = '';
  for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

/** Excel serial day number (1900 date system) -> YYYY-MM-DD. */
export function excelSerialToIso(serial: number): string {
  return new Date(Date.UTC(1899, 11, 30) + serial * 86_400_000).toISOString().slice(0, 10);
}

interface DateRow {
  row: number;
  firstCol: number;
  dates: string[];
}

/** Rows whose cells hold a run of consecutive Excel dates. */
function findDateRows(cells: SheetCells): DateRow[] {
  const byRow = new Map<number, Map<number, string>>();
  for (const [ref, c] of cells) {
    const m = ref.match(/^([A-Z]+)(\d+)$/);
    if (!m) continue;
    const row = Number(m[2]);
    if (!byRow.has(row)) byRow.set(row, new Map());
    byRow.get(row)!.set(colToNum(m[1]), c.value);
  }
  const found: DateRow[] = [];
  for (const row of [...byRow.keys()].sort((a, b) => a - b)) {
    const cols = byRow.get(row)!;
    for (const start of [...cols.keys()].sort((a, b) => a - b)) {
      const first = Number(cols.get(start));
      if (!Number.isInteger(first) || first < 40000 || first > 60000) continue;
      let n = 0;
      while (Number(cols.get(start + n)) === first + n) n++;
      if (n >= MIN_DAYS) {
        found.push({ row, firstCol: start, dates: Array.from({ length: n }, (_, i) => excelSerialToIso(first + i)) });
        break;
      }
    }
  }
  return found;
}

export function parseRosterSheet(cells: SheetCells): ParsedRoster {
  const notes: string[] = [];
  const dateRows = findDateRows(cells);
  if (dateRows.length < 2) throw new Error('找不到早班與晚班兩個日期列，這份 Excel 的格式跟預期不同');
  const blocks = dateRows.slice(0, 2);
  const [early, late] = blocks;
  if (early.dates[0] !== late.dates[0] || early.dates.length !== late.dates.length) {
    throw new Error('早班表與晚班表的日期範圍不一致');
  }
  if (dateRows.length > 2) notes.push(`第 ${dateRows[2].row} 列以後（下一期的表）未讀取`);

  const get = (col: number, row: number) => cells.get(`${numToCol(col)}${row}`);
  const shifts: ImportPayload['shifts'] = [];
  const leaves: ImportPayload['leaves'] = [];

  blocks.forEach((block, i) => {
    const shift: ShiftCode = i === 0 ? 'early' : 'late';
    const nameCol = block.firstCol - 1;
    const stopRow = i === 0 ? late.row : Number.MAX_SAFE_INTEGER;
    for (let row = block.row + 1; row < stopRow; row++) {
      const name = get(nameCol, row)?.value ?? '';
      if (name === BLOCK_END) break;
      if (!name) continue; // weekday row, blank rows
      block.dates.forEach((date, d) => {
        const ref = `${numToCol(block.firstCol + d)}${row}`;
        const c = cells.get(ref);
        if (!c) return;
        if (c.value) {
          shifts.push({ date, shift, who: c.value });
        } else if (c.fill) {
          const kind = LEAVE_FILLS.find((f) => f.match(c.fill!));
          if (kind) leaves.push({ date, who: name, type: kind.type, shift });
          else notes.push(`${ref}（${name} ${date}）：無法辨識的底色 ${c.fill}，略過`);
        }
      });
    }
  });

  return {
    payload: { startDate: early.dates[0], days: early.dates.length, shifts, leaves },
    notes,
  };
}
