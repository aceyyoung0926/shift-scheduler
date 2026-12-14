// The 列印 / 下載圖片 buttons every roster page of the 店長 and 主管 carries in its title bar, and what
// they do. One place: the pages only say WHICH sheets the period on screen (and the 早班 / 晚班 / 全部
// filter in effect) turns into; drawing, paper fitting, file names and sharing stay in printSheet.ts.

import type { PeriodGrid } from '../../src/app/getPeriodGrid';
import type { PreLeaveView } from '../../src/app/preLeave';
import type { GridMode } from './preLeaveFace';
import { buildPreLeaveSheet, preLeaveRows } from './preLeaveSheet';
import {
  buildRosterSheet, buildStatsSheet, downloadPngs, printSheet, rowHeightFor, rowHeightForPage, setCtrlPrint,
  type Paper, type PrintSheet,
} from './printSheet';

/** What the buttons print and save for the page on screen. */
export interface RosterSource {
  /** The roster picture sized to fill `paper`. */
  forPrint(paper: Paper): PrintSheet;
  /** The pictures to save (roster, then the statistics where there are any). */
  images(): PrintSheet[];
}

/** "2027/1/13 10:00" in Taipei time. */
export function taipeiStamp(ms: number): string {
  const t = new Date(ms + 8 * 3_600_000).toISOString();
  return `${t.slice(0, 4)}/${Number(t.slice(5, 7))}/${Number(t.slice(8, 10))} ${t.slice(11, 16)}`;
}

/** The grid restricted to the shifts of `mode` (the table titles, the legend and the file names follow). */
export function gridForMode(grid: PeriodGrid, mode: GridMode): PeriodGrid {
  if (mode === 'all') return grid;
  const shifts = grid.shifts.filter((s) => s.shift === mode);
  return shifts.length ? { ...grid, shifts } : grid;
}

/** Six-week roster (the 排班 page and the main page). */
export function gridSource(grid: PeriodGrid, mode: GridMode = 'all', now: () => number = Date.now): RosterSource {
  const g = gridForMode(grid, mode);
  const opts = () => ({ draft: (g.period.status ?? 'published') !== 'published', printedAt: taipeiStamp(now()) });
  return {
    forPrint: (paper) => buildRosterSheet(g, { ...opts(), rowHeight: rowHeightForPage(g, paper) }),
    images: () => [buildRosterSheet(g, opts()), buildStatsSheet(g, opts())].filter((x): x is PrintSheet => x !== null),
  };
}

/** The 預排休 grids as shown (早班 / 晚班 / 全部). */
export function preLeaveSource(view: PreLeaveView, mode: GridMode, now: () => number = Date.now): RosterSource {
  const printedAt = () => taipeiStamp(now());
  return {
    forPrint: (paper) =>
      buildPreLeaveSheet(view, mode, {
        printedAt: printedAt(),
        rowHeight: rowHeightFor((rowHeight) => buildPreLeaveSheet(view, mode, { printedAt: '', rowHeight }), preLeaveRows(view, mode), paper),
      }),
    images: () => [buildPreLeaveSheet(view, mode, { printedAt: printedAt() })],
  };
}

/** What the 主管's 自動排班 / 發佈 buttons (left of 列印 in the title bar) look like right now. */
export interface ScheduleActions {
  /** Only the 主管 gets them (a 模擬使用者 acting as someone else is not the 主管). */
  canSchedule: boolean;
  /** The period is published: nothing to (re-)schedule or publish from here. */
  published: boolean;
  hasRoster: boolean;
  busy: boolean;
  confirming: 'auto' | 'publish' | null;
  gaps: number;
  violations: number;
}

/** The long wording of the second tap, shown beside the bar (the bar itself keeps compact labels). */
export function scheduleConfirmNote(a: Pick<ScheduleActions, 'confirming' | 'gaps' | 'violations'>): string {
  if (a.confirming === 'auto') return '確定重排？重新自動排班會覆蓋目前的草稿，包含手動調整。';
  if (a.confirming === 'publish') {
    return `確定發佈？${a.gaps || a.violations ? `仍有 ${a.gaps} 個缺口、${a.violations} 個違規。` : '會寄信給全體。'}`;
  }
  return '';
}

/** 自動排班 / 重新自動排班 and 發佈, in the same states as the buttons that used to sit under the status panel. */
export function scheduleActionsHtml(a: ScheduleActions): string {
  if (!a.canSchedule || a.published) return '';
  const off = a.busy ? ' disabled' : '';
  const auto = a.confirming === 'auto' ? '確定重排？' : a.hasRoster ? '重新自動排班' : '自動排班';
  const autoTitle = a.confirming === 'auto' ? '再按一次：重新自動排班會覆蓋目前的草稿，包含手動調整' : a.hasRoster ? '重新自動排班會覆蓋目前的草稿，包含手動調整' : '自動排班';
  const publish = a.confirming === 'publish' ? '確定發佈？' : '發佈';
  const publishTitle = a.hasRoster ? scheduleConfirmNote({ ...a, confirming: 'publish' }).replace(/^確定發佈？/, '發佈：') : '還沒有班表，沒有東西可以發佈';
  return `<button type="button" class="tool tool-act${a.confirming === 'auto' ? ' danger' : ''}" data-auto title="${autoTitle}"${off}>${auto}</button><button type="button" class="tool tool-act${a.confirming === 'publish' ? ' danger' : ''}" data-publish title="${publishTitle}"${a.busy || !a.hasRoster ? ' disabled' : ''}>${publish}</button>`;
}

/** The buttons, to put inside a page's sticky <header>. `lead` = extra buttons placed left of 列印. */
export const rosterToolsHtml = (enabled = true, lead = ''): string => {
  const off = enabled ? '' : ' disabled title="這一期還沒有班表"';
  return `<div class="roster-tools" role="group" aria-label="${lead ? '排班、列印與下載' : '列印與下載'}">${lead}
    <button type="button" class="tool" data-print="A4"${off}>列印 A4</button><button type="button" class="tool" data-print="A3"${off}>列印 A3</button><button type="button" class="tool" data-png${off}>下載圖片</button>
  </div>`;
};

/** Registers what Ctrl+P prints on this page (A4), or clears it. */
export function setPageCtrlPrint(source: (() => RosterSource | null) | null): void {
  setCtrlPrint(
    source &&
      (() => {
        const src = source();
        return src ? { sheet: src.forPrint('A4'), paper: 'A4' } : null;
      }),
  );
}

/**
 * Handles a click on one of the buttons above. Returns null when `target` is not one of them; otherwise
 * a promise of the note to show afterwards ('' = nothing to say).
 */
export function rosterToolClick(target: HTMLElement, source: RosterSource | null): Promise<string> | null {
  const print = target.closest<HTMLElement>('[data-print]');
  const png = target.closest<HTMLElement>('[data-png]');
  if (!print && !png) return null;
  if (!source) return Promise.resolve('');
  if (print) {
    printSheet(source.forPrint(print.dataset.print as Paper), print.dataset.print as Paper);
    return Promise.resolve('');
  }
  const sheets = source.images();
  return downloadPngs(sheets).then((how) => (how === 'downloaded' ? `已下載 ${sheets.length} 張圖片：${sheets.map((x) => x.baseName).join('、')}。` : ''));
}

