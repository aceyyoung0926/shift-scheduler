// The 列印 / 下載圖片 buttons every roster page of the 店長 and 主管 carries in its title bar, and what
// they do. One place: the pages only say WHICH sheets the period on screen (and the 早班 / 晚班 / 全部
// filter in effect) turns into; drawing, paper fitting, file names and sharing stay in printSheet.ts.

import type { PeriodGrid } from '../../src/app/getPeriodGrid';
import type { PublishResult, UndoInfo } from '../../src/app/rosterAdmin';
import type { AnnualUndo } from '../../src/app/rosterUndo';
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
export function gridSource(grid: PeriodGrid, mode: GridMode = 'all', now: () => number = Date.now, notes: string[] = []): RosterSource {
  const g = gridForMode(grid, mode);
  const opts = () => ({ draft: (g.period.status ?? 'published') !== 'published', printedAt: taipeiStamp(now()), notes });
  return {
    forPrint: (paper) => buildRosterSheet(g, { ...opts(), rowHeight: rowHeightForPage(g, paper, notes) }),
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
  /**
   * 'autoPharmacist' / 'autoAssistant': the second tap of 藥師排班 / 助理排班 (asked only when that role already has
   * cells); 'publishAgain': the extra tap when 違反規則 (hard rules) remain; it warns, never blocks.
   */
  confirming: 'autoPharmacist' | 'autoAssistant' | 'publish' | 'publishAgain' | 'restore' | 'clearManual' | null;
  /** Which roles already have cells (a role without any is planned at once, no confirmation); missing = like `hasRoster`. */
  roleHas?: { pharmacist: boolean; assistant: boolean };
  gaps: number;
  /** 違反規則（必須改）: the hard rules `testRoster` lists. */
  violations: number;
  /** What 「退回上一個版本」 would go back to (null / missing: nothing, the button is disabled). */
  undo?: UndoInfo | null;
  /** Staged drag-and-drop changes not saved yet: 退回 waits until they are saved or discarded. */
  pending?: number;
  /** Hand-set (紅框) cells on screen: what 移除手排 would unmark (missing = 0, button disabled). */
  manualCells?: number;
  /** `DraftView.publishMails`: how many emails 發佈 would send (0 = none; missing = an older server: mail is not mentioned). */
  publishMails?: number;
}

/** Whether 發佈 emails anybody, as the 寄送 Email 通知 setting stands now. Says nothing when the server did not tell. */
export const publishMailNote = (mails: number | undefined): string =>
  mails === undefined ? '發佈後同事在首頁看得到班表。' : mails > 0 ? `會寄信給全體同事（${mails} 封）。` : '不會寄信，同事在首頁看得到班表。';

/** The line under 「已發佈」: what really happened to the emails. */
export function publishResultNote(r: Pick<PublishResult, 'dryRun' | 'sent' | 'deferred'>): string {
  if (r.dryRun || (!r.sent.length && !r.deferred.length)) return '沒有寄信，同事在首頁看得到班表。';
  const late = r.deferred.length ? `${r.deferred.length} 封因今日額度用完沒有寄出，這些同事在首頁也看得到班表。` : '';
  return `${r.sent.length ? `已寄信給同事（${r.sent.length} 封）${late ? '；' : '。'}` : ''}${late}`;
}

/** "12/21（一）10:05" in Taipei time. */
function taipeiShort(iso: string): string {
  const t = new Date(Date.parse(iso) + 8 * 3_600_000).toISOString();
  const wd = '日一二三四五六'[new Date(`${t.slice(0, 10)}T00:00:00Z`).getUTCDay()];
  return `${Number(t.slice(5, 7))}/${Number(t.slice(8, 10))}（${wd}）${t.slice(11, 16)}`;
}

/** 「12/21（一）10:05「重新自動排班」（王小明）之前」: the point 退回 goes back to. */
export const undoPointText = (u: UndoInfo): string => `${taipeiShort(u.at)}「${u.action}」（${u.by}）之前`;

/** The 年假 of a 補排年假 that 退回 leaves alone: 「王小明 2/4（已改登記特休）」. */
const keptList = (kept: AnnualUndo['kept']): string => kept.map((k) => `${k.name} ${Number(k.date.slice(5, 7))}/${Number(k.date.slice(8, 10))}（${k.why}）`).join('、');

/** What 退回 does to the 年假, before it is done. '' unless it goes back over a 補排年假. */
export function annualUndoText(u: AnnualUndo | undefined): string {
  if (!u) return '';
  const back = u.days ? `這次補排的 ${u.days} 天年假會一起取消，天數還給同事；同事自己登記和代登記的休假不會動。` : '這次補排的年假都已經改過，不會取消任何年假。';
  return `${back}${u.kept.length ? `補排後改過的不退，登記和當天班表都維持現在的樣子：${keptList(u.kept)}。` : ''}`;
}

/** The same once it is done. */
export function annualUndoneText(u: AnnualUndo | undefined): string {
  if (!u) return '';
  return `${u.days ? `這次補排的 ${u.days} 天年假已一起取消，天數已還給同事。` : '沒有取消任何年假。'}${u.kept.length ? `補排後改過的沒有動，請自己確認：${keptList(u.kept)}。` : ''}`;
}

/**
 * 「退回上一個版本」 (主管, drafts only): sits in the bar right of 助理排班 (`data-primary-side`). Two taps, like
 * 重排 / 發佈.
 */
export function restoreButtonHtml(a: ScheduleActions): string {
  const u = a.undo ?? null;
  if (!a.hasRoster && !u) return ''; // nothing scheduled yet: no button before the first 自動排班
  const confirming = a.confirming === 'restore' && !!u;
  const blocked = a.busy || !u || !!a.pending;
  const title = !u
    ? '退回上一個版本：沒有可以退回的版本'
    : a.pending
      ? '退回上一個版本：請先儲存或放棄尚未儲存的變更'
      : confirming
        ? `再按一次：退回到 ${undoPointText(u)}的版本`
        : `退回上一個版本：回到 ${undoPointText(u)}的版本`;
  const label = confirming ? '確定退回？' : '退回<span class="wide-only">上一個版本</span>'; // a phone shows 「↶ 退回」
  return `<button type="button" class="tool tool-act${confirming ? ' danger' : ''}" data-restore data-primary-side title="${escHtml(title)}" aria-label="${escHtml(title)}"${blocked ? ' disabled' : ''}><span aria-hidden="true">↶</span> ${label}</button>`;
}

/** The long wording of the second tap, shown beside the bar (the bar itself keeps compact labels). */
export function scheduleConfirmNote(a: Pick<ScheduleActions, 'confirming' | 'gaps' | 'violations' | 'undo' | 'manualCells' | 'publishMails'>): string {
  if (a.confirming === 'clearManual') {
    return `確定移除手排？會取消 ${a.manualCells ?? 0} 格的手排標記（紅框）：班和人都留著，改回一般（自動），下次按藥師排班／助理排班時可以重新安排這些格子。按「退回上一個版本」可以復原。`;
  }
  if (a.confirming === 'autoPharmacist') return '確定重排藥師？只重排藥師中自動排的格子（手動調整過的保留），助理的格子完全不動。';
  if (a.confirming === 'autoAssistant') return '確定重排助理？只重排助理中自動排的格子（手動調整過的保留），藥師的格子完全不動。';
  if (a.confirming === 'restore' && a.undo) {
    const more = a.undo.count - 1;
    return `確定退回？會回到 ${undoPointText(a.undo)}的版本（班表與偏離說明一起退回），之後的變更會消失。${annualUndoText(a.undo.annual)}${more ? `之後還可以再退 ${more} 次。` : '這是最後一個可以退回的版本。'}`;
  }
  if (a.confirming === 'publish') {
    return `確定發佈？${a.gaps || a.violations ? `仍有 ${a.gaps} 個缺口、${a.violations} 個違規。` : ''}${publishMailNote(a.publishMails)}`;
  }
  if (a.confirming === 'publishAgain') {
    return `仍要發佈？還有 ${a.violations} 項「違反規則（必須改）」沒修好（可以先按「測試排班」看清單）。再按一次就發佈。${publishMailNote(a.publishMails)}`;
  }
  return '';
}

/** The `confirming` state of each role's button. */
export const AUTO_CONFIRM = { pharmacist: 'autoPharmacist', assistant: 'autoAssistant' } as const;

/**
 * 藥師排班 / 助理排班 (owner 2026-12-21, in place of 重新自動排班): each plans only its own role; the other role's
 * cells stay as they are. 藥師排班 is the page's main action (`data-primary`), 助理排班 stands right after it
 * (`data-primary-pair`). Two taps when the role already has cells.
 */
export function autoButtonsHtml(a: ScheduleActions): string {
  const off = a.busy ? ' disabled' : '';
  const has = a.roleHas ?? { pharmacist: a.hasRoster, assistant: a.hasRoster };
  const one = (role: 'pharmacist' | 'assistant', mark: string) => {
    const name = role === 'pharmacist' ? '藥師' : '助理';
    const other = role === 'pharmacist' ? '助理' : '藥師';
    const confirming = a.confirming === AUTO_CONFIRM[role];
    const label = confirming ? '確定重排？' : `${name}排班`;
    const title = confirming
      ? `再按一次：重排${name}（手動調整過的保留），${other}的格子不動`
      : has[role]
        ? `${name}排班：只重排${name}中自動排的格子（手動調整過的保留），${other}的格子不動`
        : `${name}排班：只排${name}，${other}的格子不動${a.hasRoster ? '' : '（新的一期建議先排藥師，再排助理）'}`;
    return `<button type="button" class="tool tool-act${confirming ? ' danger' : ''}" data-auto="${role}" ${mark} title="${title}" aria-label="${title}"${off}>${label}</button>`;
  };
  return one('pharmacist', 'data-primary') + one('assistant', 'data-primary-pair');
}

/** 藥師排班 · 助理排班 · 退回上一個版本 · 補排年假 · 發佈, in the same states as the buttons that used to sit under the status panel. */
export function scheduleActionsHtml(a: ScheduleActions): string {
  if (!a.canSchedule || a.published) return '';
  const publish = a.confirming === 'publishAgain' ? '仍要發佈？' : a.confirming === 'publish' ? '確定發佈？' : '發佈';
  const publishTitle = a.hasRoster ? scheduleConfirmNote({ ...a, confirming: 'publish' }).replace(/^確定發佈？/, '發佈：') : '還沒有班表，沒有東西可以發佈';
  return `${autoButtonsHtml(a)}${restoreButtonHtml(a)}${annualFillButtonHtml(a)}${clearManualButtonHtml(a)}<button type="button" class="tool tool-act${a.confirming === 'publish' || a.confirming === 'publishAgain' ? ' danger' : ''}" data-publish title="${publishTitle}"${a.busy || !a.hasRoster ? ' disabled' : ''}>${publish}</button>`;
}

/**
 * 移除手排 (owner 2026-12-21; 主管 only, drafts only, like 重排): takes the 手動 mark off every red-framed cell.
 * Two taps; the second names how many cells (`scheduleConfirmNote`). Disabled with nothing to unmark or with
 * unsaved drags (they would be marked 手動 again once saved).
 */
export function clearManualButtonHtml(a: ScheduleActions): string {
  if (!a.hasRoster) return '';
  const n = a.manualCells ?? 0;
  const confirming = a.confirming === 'clearManual' && n > 0;
  const off = a.busy || !n || !!a.pending;
  const title = !n
    ? '移除手排：這一期沒有手排（紅框）的格子'
    : a.pending
      ? '移除手排：請先儲存或放棄尚未儲存的變更'
      : confirming
        ? `再按一次：取消 ${n} 格的手排標記（班和人不變）`
        : `移除手排：取消 ${n} 格的手排標記（班和人不變，下次排班可以重新安排）`;
  return `<button type="button" class="tool tool-act${confirming ? ' danger' : ''}" data-clear-manual title="${escHtml(title)}" aria-label="${escHtml(title)}"${off ? ' disabled' : ''}>${confirming ? `確定移除 ${n} 格？` : '移除手排'}</button>`;
}

/** The 補排年假 button (主管 only, draft only), right of 自動排班; it opens the popup of `annualFillDialogHtml`. */
export function annualFillButtonHtml(a: Pick<ScheduleActions, 'busy' | 'hasRoster'>): string {
  const off = a.busy || !a.hasRoster;
  return `<button type="button" class="tool tool-act" data-fill-annual title="${a.hasRoster ? '補排年假：把每人還沒排的年假寫進這份草稿（不重排班表、不動別人）' : '還沒有草稿，沒有東西可以補'}"${off ? ' disabled' : ''}>補排年假</button>`;
}

/** The popup's default 「這期補幾天」 (owner 2026-12-21): the whole 待補, 0 for 本季保留. */
export const defaultFillDays = (r: { toFill: number; reserve: boolean }): number => (r.reserve ? 0 : Math.max(0, r.toFill));

/** An input value clamped to 0 … 待補 (whole numbers; anything else = 0). */
export function clampFillDays(raw: string | number, toFill: number): number {
  const n = Math.floor(Number(raw));
  return Number.isFinite(n) ? Math.max(0, Math.min(toFill, n)) : 0;
}

const escHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The red line for AnnualQuota rows the system ignores (`annualQuotaWarning`); '' when there are none. */
export const annualQuotaWarningHtml = (text: string | null | undefined): string =>
  text ? `<p class="over-note annual-quota-warn" role="alert">⚠ ${escHtml(text)}</p>` : '';

/** The 補排年假 popup: everyone with 待補天數 and a number input for 這期補幾天. */
export function annualFillDialogHtml(rows: { staffId: string; name: string; toFill: number; reserve: boolean; remaining: number; scheduled: number }[], busy: boolean, quotaWarning: string | null = null): string {
  const body = rows
    .map((r) => {
      const max = r.reserve ? 0 : r.toFill;
      return `<tr><th class="name">${escHtml(r.name)}</th><td class="num">${r.remaining}</td><td class="num">${r.scheduled}</td><td class="num">${r.reserve ? '保留' : r.toFill}</td>
        <td><input type="number" inputmode="numeric" min="0" max="${max}" step="1" value="${defaultFillDays({ toFill: r.toFill, reserve: r.reserve })}" data-fill-days="${escHtml(r.staffId)}" data-fill-max="${max}"${max === 0 ? ' disabled' : ''} aria-label="${escHtml(r.name)}這期補幾天"></td></tr>`;
    })
    .join('');
  return `<div class="pl-overlay" data-fill-close><div class="pl-menu fill-dialog" role="dialog" aria-label="補排年假">
      <h3>補排年假<small>只動這份草稿，不重排班表</small></h3>
      ${annualQuotaWarningHtml(quotaWarning)}
      <div class="grid-wrap"><table class="grid stats"><tr><th class="name"></th><th>剩餘</th><th>已預排</th><th>待補</th><th>這期補幾天</th></tr>${body}</table></div>
      <p class="fine">「這期補幾天」預設＝待補天數（補滿），可以改小。每人挑這一期、年假季內「上班人數最多」的日子（避開週一、不會讓當天低於最少人數）。補完後該員工當天改成年假、其他人不動。</p>
      <div class="pl-menu-actions"><button type="button" class="link" data-fill-close${busy ? ' disabled' : ''}>取消</button><button type="button" class="primary small" data-fill-confirm${busy ? ' disabled' : ''}>確定補排</button></div>
    </div></div>`;
}

/** The 預排休 button: the first button of a 主管 / 店長 page's title bar (it opens the 預排休 page). '' when the page cannot open it. */
export const preLeaveToolHtml = (available: boolean): string =>
  available ? '<button type="button" class="tool tool-act" data-open-pre-leave title="開啟預排休">預排休</button>' : '';

/** 儲存（N 項變更） / 放棄變更: shown in the title bar while drag-and-drop changes are staged ('' when none). */
export const pendingToolHtml = (n: number, busy: boolean): string =>
  n
    ? `<button type="button" class="tool tool-act pending-save" data-save-pending title="把 ${n} 項變更一次存到班表"${busy ? ' disabled' : ''}>儲存（${n} 項變更）</button><button type="button" class="tool tool-act danger" data-discard-pending title="放棄尚未儲存的變更"${busy ? ' disabled' : ''}>放棄變更</button>`
    : '';

/** A title-bar group holding only the 預排休 button (pages without 列印 / 下載圖片, e.g. 休假管理). '' when unavailable. */
export const preLeaveToolsHtml = (available: boolean): string =>
  available ? `<div class="roster-tools" role="group" aria-label="預排休">${preLeaveToolHtml(true)}</div>` : '';

/** One button of a title-bar group: `attr` is the raw attribute text the page's click handler looks for (e.g. `data-csv="work"`). */
export interface ToolButton {
  attr: string;
  label: string;
  title?: string;
  /** Red (a destructive or confirming second tap). */
  danger?: boolean;
  disabled?: boolean;
  /**
   * The page's main action: filled, and the one next to the name in the title bar (`collapseHeaderTools`). At most one per page; the first marked one wins.
   */
  primary?: boolean;
}

/** A page's own action buttons in the sticky title bar (same look as 列印 / 自動排班). '' when there are none. */
export function pageToolsHtml(label: string, buttons: (ToolButton | null | false | undefined)[]): string {
  const list = buttons.filter((b): b is ToolButton => !!b);
  if (!list.length) return '';
  const html = list
    .map((b) => `<button type="button" class="tool tool-act${b.danger ? ' danger' : ''}" ${b.attr}${b.primary ? ' data-primary' : ''}${b.title ? ` title="${escHtml(b.title)}"` : ''}${b.disabled ? ' disabled' : ''}>${escHtml(b.label)}</button>`)
    .join('');
  return `<div class="roster-tools" role="group" aria-label="${escHtml(label)}">${html}</div>`;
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

