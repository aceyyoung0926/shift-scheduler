import { weekNoteLine } from '../../src/scheduler/weekNotes';
import type { AnnualFillPlan, AnnualFillResult } from '../../src/app/annualLeave';
import type { ChangeOp, ChangesResult, DraftView, EditResult, LiteEditResult, PublishResult, RestoreResult } from '../../src/app/rosterAdmin';
import { weekdayIndex } from '../../src/domain/dates';
import type { PeriodStatus, Role, ShiftCode } from '../../src/domain/types';
import type { Flag, Violation } from '../../src/scheduler/types';

import { gridTableHtml, legendHtml } from './grid';
import { holidayNoteHtml } from './holidayNote';
import { CLOSED_NAME, legendItems } from './rosterCell';
import { attachRosterDrag } from './rosterDrag';
import { moveText, type MoveSpec, cellLocked, slotClosed } from './rosterMove';
import { createPendingStack } from './pendingStack';
import { assignmentsOf, pendingWarnings, settle, withPending } from './rosterPending';
import { testRoster, type RosterTest } from '../../src/scheduler/testRoster';
import { GROUP_NAME, findingAt, findingWhere, rosterTestHtml, testToolHtml } from './rosterTest';
import { fitRosterGrid, onViewportChange } from './fitGrid';
import { AUTO_CONFIRM, annualFillDialogHtml, annualUndoneText, clampFillDays, type ScheduleActions, gridSource, undoPointText, pendingToolHtml, publishResultNote, rosterToolClick, preLeaveToolHtml, rosterToolsHtml, scheduleActionsHtml, scheduleConfirmNote, setPageCtrlPrint } from './rosterTools';
import { type PageHandle } from './refreshPage';
import { NO_MEMORY, firstLoad, type PageMemory } from './routeMemory';
import { statsTableHtml } from './stats';
import { toTop, userBadge } from './ui';
import { ALL_IN_FULL, pageNoteHtml, type PageNote, type PageNotes } from './announcements';
import { rosterNotes } from './autoPublishNote';

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];
const SHIFT_NAME: Record<ShiftCode, string> = { early: '早班', late: '晚班' };
const ROLE_NAME = { pharmacist: '藥師', assistant: '助理' } as const;
const STATUS_NAME: Record<PeriodStatus, string> = { notOpen: '未開放', registering: '登記中', scheduling: '排班中', published: '已發佈' };

export interface AdminRosterApi {
  draft(periodId?: string): Promise<DraftView>;
  autoSchedule(periodId: string, role: Role): Promise<DraftView>;
  edit(p: { periodId: string; date: string; shift: ShiftCode; from?: string; to?: string; makeup?: 'yes' }): Promise<EditResult | LiteEditResult>;
  /** The staged drag-and-drop moves, saved together (all or nothing). */
  applyChanges(periodId: string, ops: ChangeOp[]): Promise<ChangesResult>;
  publish(periodId: string): Promise<PublishResult>;
  /** 退回上一個版本 (主管): `at` = the snapshot the page offered. */
  restore(periodId: string, at: string): Promise<RestoreResult>;
  /** 移除手排 (no cell: every hand-set cell) / 取消手排 of one cell (主管): the 手動 mark only, shift and person stay. */
  clearManual(periodId: string, cell?: Selected): Promise<DraftView>;
  /** 補排年假 (主管): the popup's rows, then the write. */
  annualPreview(periodId: string): Promise<AnnualFillPlan>;
  fillAnnual(periodId: string, fill: Record<string, number>): Promise<AnnualFillResult>;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const mmdd = (iso: string) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;
const mdw = (iso: string) => `${mmdd(iso)}（${WEEKDAYS[weekdayIndex(iso)]}）`;

function taipei(ms: number | string): string {
  const t = new Date((typeof ms === 'string' ? Date.parse(ms) : ms) + 8 * 3_600_000).toISOString();
  return `${mdw(t.slice(0, 10))}${t.slice(11, 16)}`;
}

type Selected = { shift: ShiftCode; staffId: string; date: string };

/**
 * 店長's roster page: auto-schedule, preview (gaps, warnings, soft-rule
 * flags on the six-week grid), tap a cell to add / remove / replace someone,
 * then publish. `canSchedule` (the 主管 only): auto-schedule, re-run and publish; the 店長 and the 主管 both edit cells by hand.
 */
export function showAdminRosterPage(
  app: HTMLElement,
  api: AdminRosterApi,
  onDone: () => void,
  canSchedule = false,
  onOpenPreLeave?: () => void,
  /** Drag-and-drop moves (店長 / 主管 only; the caller decides with `canDragRoster`). */
  canDrag = false,
  mem: PageMemory = NO_MEMORY,
  /** The messages at the top: in full once, then behind the 「公告」 button. */
  pageNotes: PageNotes = ALL_IN_FULL,
): PageHandle {
  let view: DraftView | null = null;
  let periodId: string | undefined = mem.initial.period;
  /** Result (or error) of the last action, at the top; `at` tells two with the same text apart. */
  let notice: { html: string; failed: boolean; at: number } | null = null;
  const say = (html: string, failed = false) => {
    notice = html ? { html, failed, at: Date.now() } : null;
  };
  const sayError = (err: unknown) => say(`<p class="error">${esc((err as Error).message)}</p>`, true);
  let busy = '';
  let selected: Selected | null = null;
  /** Two-step buttons: which one is waiting for the second tap. */
  let confirming: ScheduleActions['confirming'] = null;
  /** 測試排班: when the result panel was opened (null = closed). The list itself follows every change on screen. */
  let testedAt: string | null = null;
  /** The findings of the last render (what a `data-jump` index refers to). */
  let lastTest: RosterTest | null = null;
  /** Result of the last cell edit, shown at the bottom so the grid stays where it is. */
  let toast = '';
  /** Server-confirmed draft; `view` is this with the staged drag moves applied. */
  let base: DraftView | null = null;
  /** Staged drops (復原 takes the last one off) and the save-or-discard guard. Nothing reaches the server until 儲存. */
  const pending = createPendingStack();
  /** The 補排年假 popup (null = closed). */
  let fillRows: AnnualFillPlan['rows'] | null = null;
  let fillWarning: string | null = null;

  const pendingCount = () => pending.count();
  /** Goes up with every roster shown: a slow refresh must not put an older copy over a newer one. */
  let shownRev = 0;
  const setBase = (v: DraftView) => {
    shownRev++;
    base = v;
    pending.clear();
    view = v;
  };
  const restage = () => {
    view = base ? withPending(base, [...pending.moves], new Date().toISOString()) : null;
  };
  const nameOf = (id: string) => view?.staff.find((s) => s.id === id)?.name ?? id;
  /** Red-framed (手動) cells on screen: what 移除手排 unmarks. */
  const manualCount = (v: DraftView) =>
    v.grid.shifts.reduce((n, sh) => n + sh.rows.reduce((m, r) => m + r.cells.filter((c) => c.kind === 'on' && !c.makeup && !!c.manual).length, 0), 0);
  /** The roster on screen (staged changes included) through the scheduler's own rules; null without a roster or an older server. */
  const runTest = (v: DraftView): RosterTest | null =>
    v.checkInput ? testRoster(v.checkInput, assignmentsOf(v.grid), v.savedWeekNotes ?? []) : null;
  /** 「回到測試結果」 in the bottom bars while the panel is open. */
  const backToTest = () => (testedAt ? '<button class="link" data-test-back>回到測試結果</button>' : '');
  /** 偏離說明 lines for the page, print and images: none while Rules 顯示偏離說明 is not 是. */
  const noteLines = (v: DraftView): string[] => (v.showWeekNotes ? v.weekNotes.map(weekNoteLine) : []);

  const flagLines = (flags: Flag[]) => {
    const lte = flags.filter((f) => f.kind === 'lateThenEarly');
    const weeks = flags.filter((f): f is Extract<Flag, { kind: 'weekDays' }> => f.kind === 'weekDays');
    const byPerson = new Map<string, string[]>();
    for (const w of weeks) {
      byPerson.set(w.staffId, [...(byPerson.get(w.staffId) ?? []), `${mmdd(w.weekStart)} 週 ${w.days} 天（目標 ${w.target}，低於彈性下限）`]);
    }
    return [
      ...lte.map((f) => `<li>${esc(nameOf(f.staffId))}：${mdw(f.date)} 晚班隔天接早班</li>`),
      ...[...byPerson].map(([id, list]) => `<li>${esc(nameOf(id))}：${list.join('、')}</li>`),
    ].join('');
  };

  const violationLines = (vs: Violation[]) => vs.map((v) => `<li>${esc(v.message)}${v.shift ? `（${SHIFT_NAME[v.shift]}）` : ''}</li>`).join('');

  const guardBarHtml = () =>
    `<div class="pick-bar edit-bar"><div><strong>有 ${pendingCount()} 項變更尚未儲存</strong><br><span class="fine">要先儲存嗎？不儲存的話這些變更會消失。</span></div>
      <div class="edit-actions"><button class="primary small" data-guard-save${busy ? ' disabled' : ''}>儲存並繼續</button><button class="link" data-guard-discard${busy ? ' disabled' : ''}>放棄並繼續</button><button class="link" data-guard-cancel>取消</button></div></div>`;

  /** The bottom bar for the tapped cell. */
  const editBar = () => {
    if (!view || !selected) return '';
    const s = selected;
    const grid = view.grid;
    const i = grid.dates.findIndex((d) => d.date === s.date);
    const row = grid.shifts.find((x) => x.shift === s.shift)?.rows.find((r) => r.staffId === s.staffId);
    if (!row || i < 0) return '';
    const cell = row.cells[i];
    const other = grid.shifts.find((x) => x.shift !== s.shift)!;
    const onSlot = (id: string) => grid.shifts.find((x) => x.shift === s.shift)!.rows.find((r) => r.staffId === id)?.cells[i].kind === 'on';
    const hint = (id: string) => {
      const here = grid.shifts.find((x) => x.shift === s.shift)!.rows.find((r) => r.staffId === id)?.cells[i];
      const there = other.rows.find((r) => r.staffId === id)?.cells[i];
      if (here?.kind === 'leave' || there?.kind === 'leave') return '（休假）';
      if (there?.kind === 'on') return `（當天已排${SHIFT_NAME[other.shift]}）`;
      if (!here || here.kind === 'unavailable') return '（不排此班）';
      return '';
    };
    const title = `${mdw(s.date)} ${SHIFT_NAME[s.shift]}・${esc(row.name)}`;
    const manual = cell.kind === 'on' && cell.manual
      ? `<br><span class="fine">手動調整 ${taipei(cell.manual.at)}${cell.manual.originalName ? `，原本：${esc(cell.manual.originalName)}` : ''}</span>`
      : '';
    const dis = busy ? 'disabled' : '';
    // 取消手排 of this one cell (主管, drafts): an item of the cell's own bar, so tapping a cell still only selects it.
    const unmark = cell.kind === 'on' && cell.manual && !cell.makeup && canSchedule && view.period.status !== 'published'
      ? `<button class="unmark" data-unmark ${dis} title="取消這一格的手排標記：班和人不變，下次排班可以重新安排">取消手排</button>`
      : '';

    if (cell.kind === 'on' && cell.makeup) {
      return `<div class="pick-bar edit-bar"><div><strong>${title}</strong><br><span class="fine">補班（預存時數）：不算上班天數與人數</span>${toast ? `<br>${toast}` : ''}</div>
        <div class="edit-actions">
          <button class="primary small danger" data-remove ${dis}>移除補班</button>
          <button class="link" data-unselect>取消</button>${backToTest()}
        </div></div>`;
    }
    if (cell.kind === 'on' && slotClosed(grid, s)) {
      return `<div class="pick-bar edit-bar"><div><strong>${title}</strong><br><span class="over-note">這天${CLOSED_NAME}，只能移除，不能換人。</span>${manual}${toast ? `<br>${toast}` : ''}</div>
        <div class="edit-actions">
          <button class="primary small danger" data-remove ${dis}>移除</button>
          ${unmark}
          <button class="link" data-unselect>取消</button>${backToTest()}
        </div></div>`;
    }
    if (cellLocked(grid, s.staffId, s)) return ''; // nothing can be done there
    if (cell.kind === 'on') {
      const subs = view.staff
        .filter((p) => p.role === row.role && p.id !== s.staffId && !onSlot(p.id))
        .sort((a, b) => Number(!!hint(a.id)) - Number(!!hint(b.id)))
        .map((p) => `<option value="${p.id}">${esc(p.name)}${hint(p.id)}</option>`)
        .join('');
      return `<div class="pick-bar edit-bar"><div><strong>${title}</strong>${manual}${toast ? `<br>${toast}` : ''}</div>
        <div class="edit-actions">
          <select data-sub><option value="">換成…</option>${subs}</select>
          <button class="primary small" data-replace ${dis}>換人</button>
          <button class="primary small danger" data-remove ${dis}>移除</button>
          ${unmark}
          <button class="link" data-unselect>取消</button>${backToTest()}
        </div></div>`;
    }
    const why = cell.kind === 'leave' ? '這天休假，排上會有警告。' : cell.kind === 'unavailable' ? '這天不排此班，排上會有警告。' : '';
    const bank = view.staff.find((p) => p.id === s.staffId)?.timeBank;
    return `<div class="pick-bar edit-bar"><div><strong>${title}</strong>${why ? `<br><span class="over-note">${why}</span>` : ''}</div>
      <div class="edit-actions">
        <button class="primary small" data-add ${dis}>排上</button>
        ${bank ? `<button class="primary small" data-add-makeup ${dis}>排補班</button>` : ''}
        <button class="link" data-unselect>取消</button>${backToTest()}
      </div></div>`;
  };

  /**
   * `top`: a new screen (period switch, auto-schedule, publish) starts at the
   * top. Otherwise (tapping and editing cells) the page and the grid's
   * horizontal scroll stay where they were.
   */
  const fit = () => fitRosterGrid(app.querySelector<HTMLElement>('.grid-wrap.fit'), app.querySelector<HTMLElement>('header'));
  const offViewport = onViewportChange(fit, app);
  const detachDrag = canDrag
    ? attachRosterDrag({
        root: app,
        getGrid: () => view?.grid ?? null,
        enabled: () => !busy && !fillRows && !pending.asking,
        onDrop: (m) => stage(m),
        onReject: (reason) => {
          toast = `<span class="over-note">不能移到那裡：${esc(reason)}</span>`;
          render();
        },
      })
    : () => undefined;

  const render = (top = false) => {
    if (!view) return;
    const gridLeft = app.querySelector('.grid-wrap')?.scrollLeft ?? 0;
    const p = view.period;
    const published = p.status === 'published';
    const idx = view.periods.findIndex((x) => x.id === p.id);
    const prev = view.periods[idx - 1];
    const next = view.periods[idx + 1];

    const hasRoster = view.grid.shifts.some((s) => s.rows.some((r) => r.cells.some((c) => c.kind === 'on')));

    const test = hasRoster ? runTest(view) : null;
    lastTest = test;
    // 違反規則（必須改）= the hard rules of 測試排班 (the weekly band is a 提醒), for the publish confirmation too.
    const hardViolations = test ? test.violations.length : view.violations.length;
    const roleOfId = new Map(view.staff.map((x) => [x.id, x.role]));
    const roleHas = { pharmacist: false, assistant: false };
    for (const sh of view.grid.shifts) for (const r of sh.rows) if (r.cells.some((c) => c.kind === 'on' && !c.makeup)) { const role = roleOfId.get(r.staffId); if (role) roleHas[role] = true; }
    const actionState: ScheduleActions = {
      canSchedule, published, hasRoster, busy: !!busy, confirming, gaps: view.gaps.length, violations: hardViolations,
      undo: view.undo ?? null, pending: pendingCount(), roleHas, manualCells: manualCount(view), publishMails: view.publishMails,
    };
    const confirmNote = scheduleConfirmNote(actionState);

    // 藥師 / 助理 / 共同 (owner 2026-12-21): each block lists its own 缺口, 違反規則 and 軟規則標記.
    const groupOfStaff = (id: string, role?: Role): 'pharmacist' | 'assistant' | 'common' => (id ? roleOfId.get(id) : role) ?? 'common';
    const reviewBlock = (g: 'pharmacist' | 'assistant' | 'common') => {
      const gs = view!.gaps.filter((x) => x.role === g);
      const vs = view!.violations.filter((v) => groupOfStaff(v.staffId, v.role) === g);
      const fs = view!.flags.filter((f) => groupOfStaff(f.staffId) === g);
      if (g === 'common' && !gs.length && !vs.length && !fs.length) return '';
      const ok = !gs.length && !vs.length;
      return `<section class="rt-group" data-group="${g}"><h3 class="rt-g">${GROUP_NAME[g]}<small>${ok ? '<span class="rt-ok">✓ 沒有缺口、沒有違規</span>' : `<span class="warn">缺口 ${gs.length}</span>・<span class="bad">違規 ${vs.length}</span>`}${fs.length ? `・軟規則 ${fs.length}` : ''}</small></h3>
        <h4 class="rt-h warn">缺口（${gs.length}）</h4>${gs.length ? `<ul class="issues">${gs.map((x) => `<li>${mdw(x.date)} ${SHIFT_NAME[x.shift]} ${ROLE_NAME[x.role]} 差 ${x.missing} 人</li>`).join('')}</ul>` : '<p class="fine">沒有缺口。</p>'}
        <h4 class="rt-h bad">違反規則（${vs.length}）</h4>${vs.length ? `<ul class="issues bad">${violationLines(vs)}</ul>` : '<p class="fine">沒有違反硬規則。</p>'}
        <h4 class="rt-h">軟規則標記（${fs.length}）</h4>${fs.length ? `<ul class="issues soft">${flagLines(fs)}</ul>` : '<p class="fine">沒有。</p>'}</section>`;
    };

    const notes: PageNote[] = rosterNotes(base ?? view, Date.now(), canSchedule);
    if (notice) notes.push({ kind: 'result', tone: 'result', parts: [{ id: String(notice.at) }], html: notice.html, todo: notice.failed });
    const inFull = pageNotes.show(`admin-roster|${p.id}`, notes);
    const topLines = [
      ...inFull.filter((n) => n.tone !== 'result').map(pageNoteHtml),
      busy ? `<p class="ok">${esc(busy)}</p>` : '',
      confirmNote ? `<p class="over-note">${esc(confirmNote)}</p>` : '',
    ].join('');

    app.innerHTML = `
      <header><button class="nav" data-back aria-label="返回">✕</button>
        <button class="nav" ${prev ? `data-goto="${prev.id}"` : 'disabled'} aria-label="上一期">◀</button>
        <div class="title"><h1>排班 ${mmdd(p.startDate)} – ${mmdd(p.endDate)}</h1><small>${STATUS_NAME[p.status]}</small></div>
        ${rosterToolsHtml(hasRoster, pendingToolHtml(pendingCount(), !!busy) + preLeaveToolHtml(!!onOpenPreLeave) + testToolHtml(hasRoster, !!busy) + scheduleActionsHtml(actionState))}
        ${userBadge()}
        <button class="nav" ${next ? `data-goto="${next.id}"` : 'disabled'} aria-label="下一期">▶</button></header>
      ${topLines ? `<section class="panel page-notes">${topLines}</section>` : ''}
      ${inFull.filter((n) => n.tone === 'result').map(pageNoteHtml).join('')}
      ${hasRoster ? `
        ${pendingCount() ? `<div class="pending-pill"><span>${pendingCount()} 項變更尚未儲存</span><button type="button" data-undo-move ${busy ? 'disabled' : ''}>復原</button><button type="button" data-save-pending ${busy ? 'disabled' : ''}>儲存</button><button type="button" data-discard-pending ${busy ? 'disabled' : ''}>放棄</button></div>` : ''}
        ${gridTableHtml(view.grid, { editable: true, selected })}
        ${holidayNoteHtml(view.grid.dates)}
        <p class="legend">點格子可排上、移除或換人。${canDrag ? '拖曳（手機：長按再拖）上班的格子到同一個人的空白日可以換班；可以連拖好幾個，確認沒問題再按「儲存」才會送出。' : ''}</p>
        ${legendHtml(legendItems(view.grid, { showManual: true }))}
        ${view.showWeekNotes ? `<section class="panel week-notes"><h2>每人每週天數偏離目標的說明（${view.weekNotes.length}）</h2>${
          view.weekNotes.length
            ? `<ul class="issues soft">${view.weekNotes.map((n) => `<li>${esc(weekNoteLine(n))}</li>`).join('')}</ul>`
            : '<p class="fine">每個人每週都剛好排到目標天數。</p>'
        }<p class="fine">目標＝每週 5 天，扣掉特休、年假與國定假日（初一、初二）。自動排班時寫下原因；之後手動調整造成的偏離寫「手動調整」。只有主管、店長看得到；列印與下載圖片也會附上。</p></section>` : ''}
        ${testedAt && test
          ? rosterTestHtml(test, pendingCount(), testedAt)
          : `<section class="panel review-groups"><h2>規則檢查（缺口 ${view.gaps.length}・違規 ${view.violations.length}）</h2>${reviewBlock('pharmacist')}${reviewBlock('assistant')}${reviewBlock('common')}</section>`}
        ${statsTableHtml(view.grid)}`
        : `<section class="panel"><p class="fine">這一期還沒有班表。主管先按「藥師排班」，再按「助理排班」產生草稿。</p></section>`}
      ${fillRows ? annualFillDialogHtml(fillRows, !!busy, fillWarning) : ''}
      ${pending.asking ? guardBarHtml() : editBar() || (toast ? `<div class="pick-bar edit-bar"><div>${toast}</div><div class="edit-actions">${backToTest()}<button class="link" data-toast-close>關閉</button></div></div>` : '')}`;
    const wrap = app.querySelector('.grid-wrap');
    fit();
    if (top) toTop();
    else if (wrap) wrap.scrollLeft = gridLeft;
  };

  const reload = async (top = false) => {
    setBase(await api.draft(periodId));
    periodId = view!.period.id;
    mem.save({ period: periodId });
    render(top);
  };

  const run = async (label: string, fn: () => Promise<string>) => {
    if (busy) return;
    busy = label;
    notice = null;
    toast = '';
    confirming = null;
    render(); // while it runs the screen stays put
    try {
      say(await fn());
    } catch (err) {
      sayError(err);
      busy = '';
      await reload(true).catch(() => render(true));
      return;
    }
    busy = '';
    render(true);
  };

  const edit = async (from?: string, to?: string, makeup = false) => {
    if (!view || !selected || busy || pendingCount()) return;
    const s = selected;
    if (to && slotClosed(view.grid, s)) return; // the page offers no such button; never send it
    const pid = view.period.id;
    busy = '儲存中…';
    selected = null;
    toast = '<span class="ok">儲存中…</span>';
    render();
    try {
      const res = await api.edit({ periodId: pid, date: s.date, shift: s.shift, from, to, ...(makeup ? { makeup: 'yes' as const } : {}) });
      // A current server sends only the touched cells; an older one the whole draft.
      if ('draft' in res) setBase(res.draft);
      else setBase({ ...settle(view!, res.cells), ...('undo' in res ? { undo: res.undo } : {}) });
      const what = from && to ? `${esc(nameOf(from))} → ${esc(nameOf(to))}` : to ? `排上${makeup ? '補班' : ''} ${esc(nameOf(to))}` : `移除 ${esc(nameOf(from!))}`;
      toast = `<span class="ok">已儲存：${mdw(s.date)} ${SHIFT_NAME[s.shift]} ${what}</span>${
        res.warnings.length ? `<br><span class="over-note">違反規則（已儲存）：${res.warnings.map((w) => esc(w.message)).join('；')}</span>` : ''
      }`;
    } catch (err) {
      toast = `<span class="over-note">${esc((err as Error).message)}</span>`;
      await api.draft(pid).then(setBase).catch(() => undefined);
    }
    busy = '';
    render();
  };

  const warningText = () => {
    const w = base && view ? pendingWarnings(base, view) : [];
    return w.length ? `<br><span class="over-note">這樣排會違反規則（仍可儲存）：${w.map((x) => esc(x.message)).join('；')}</span>` : '';
  };

  /** A drop: only the page changes; the manager saves (or discards) the whole stack later. */
  const stage = (m: MoveSpec) => {
    if (!view || busy) return;
    pending.push(m);
    selected = null;
    restage();
    toast = `<span class="ok">${esc(moveText(nameOf(m.staffId), m))}（尚未儲存，共 ${pendingCount()} 項變更）</span>${warningText()}`;
    render();
  };

  /** 復原: takes the last staged drop off. */
  const undoLast = () => {
    if (busy || !pending.undo()) return;
    restage();
    toast = pendingCount() ? `<span class="ok">已復原上一次拖曳（還有 ${pendingCount()} 項變更尚未儲存）</span>${warningText()}` : '<span class="ok">已復原，沒有待儲存的變更</span>';
    render();
  };

  const discard = () => {
    pending.clear();
    restage();
    toast = '<span class="ok">已放棄尚未儲存的變更</span>';
    render();
  };

  /** 儲存: ONE request for the whole stack. Any failing step writes nothing and the stack stays. Returns whether it was saved. */
  const savePending = async (): Promise<boolean> => {
    if (!base || !view || busy) return false;
    const pid = base.period.id;
    const ops = pending.ops();
    if (!ops.length) {
      discard();
      return true;
    }
    const staged = view;
    busy = '儲存中…';
    toast = `<span class="ok">儲存中…（${pendingCount()} 項變更）</span>`;
    render();
    let ok = false;
    try {
      let result: { warnings: { message: string }[]; cells: ChangesResult['cells']; undo?: ChangesResult['undo'] };
      try {
        result = await api.applyChanges(pid, ops);
      } catch (err) {
        if ((err as { code?: string }).code !== 'UNKNOWN_ACTION') throw err;
        // Server without the batch action yet: the same steps one by one (older, slower path).
        const warnings: { message: string }[] = [];
        for (const op of ops) warnings.push(...(await api.edit({ periodId: pid, ...op, shift: op.shift as ShiftCode })).warnings);
        result = { warnings: [...new Map(warnings.map((w) => [w.message, w])).values()], cells: [] };
        setBase(await api.draft(pid));
      }
      if (result.cells.length) setBase({ ...settle(staged, result.cells), ...(result.undo !== undefined ? { undo: result.undo } : {}) });
      toast = `<span class="ok">已儲存 ${ops.length / 2} 項變更</span>${
        result.warnings.length ? `<br><span class="over-note">違反規則（已儲存）：${result.warnings.map((w) => esc(w.message)).join('；')}</span>` : ''
      }`;
      ok = true;
    } catch (err) {
      // Nothing was written: the staged changes stay, so the manager can fix the roster and save again.
      toast = `<span class="over-note">沒有儲存：${esc((err as Error).message)}（變更還在，可以調整後再按儲存）</span>`;
    }
    busy = '';
    render();
    return ok;
  };

  /** Runs `go` now, or after the manager decided about staged changes. */
  const afterPending = (go: () => void) => {
    if (pending.ask(go)) return;
    selected = null;
    render();
  };

  /** Brings the result panel's heading just under the sticky title bar (and the 尚未儲存 pill when shown). */
  const scrollToTest = () => {
    const el = app.querySelector<HTMLElement>('#roster-test');
    if (!el) return;
    const cover = Math.max(0, ...[...app.querySelectorAll<HTMLElement>('header, .pending-pill')].map((x) => x.getBoundingClientRect().bottom));
    window.scrollTo({ top: Math.max(0, el.getBoundingClientRect().top + window.scrollY - cover - 8), behavior: 'smooth' });
  };

  /** A finding tapped: select the person's cell (the edit bar opens on it), or point at the shift's 人數 cell. */
  const jump = (key: string) => {
    const f = lastTest ? findingAt(lastTest, key) : null;
    if (!f) return;
    const { at } = f;
    const cellSel = (shift: ShiftCode) => `td[data-cell="${shift}|${CSS.escape(at.staffId ?? '')}|${at.date}"]`;
    let el: HTMLElement | null = null;
    const shift = at.staffId ? ([at.shift, at.shift === 'early' ? 'late' : 'early'] as ShiftCode[]).find((sh) => app.querySelector(cellSel(sh))) : undefined;
    confirming = null;
    if (at.staffId && shift) {
      selected = { shift, staffId: at.staffId, date: at.date };
      toast = '';
      render();
      el = app.querySelector<HTMLElement>(cellSel(shift));
    } else {
      selected = null;
      toast = `<span class="ok">${esc(findingWhere(f))}：${esc(f.ruleName)}</span>`;
      render();
      el = app.querySelector<HTMLElement>(`td[data-count="${at.shift}|${at.date}"]`);
    }
    if (!el) return;
    el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'smooth' });
    el.classList.add('rt-flash');
    setTimeout(() => el?.classList.remove('rt-flash'), 2400);
  };

  const onKey = (e: KeyboardEvent) => {
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z' && pending.moves.length && !(e.target as HTMLElement)?.closest('input, select, textarea')) {
      e.preventDefault();
      undoLast();
    }
  };
  const onBeforeUnload = (e: BeforeUnloadEvent) => {
    if (!pending.shouldWarnOnUnload()) return;
    e.preventDefault();
    e.returnValue = '';
  };
  document.addEventListener('keydown', onKey);
  window.addEventListener('beforeunload', onBeforeUnload);
  const detachPending = () => {
    document.removeEventListener('keydown', onKey);
    window.removeEventListener('beforeunload', onBeforeUnload);
  };

  app.addEventListener('click', function onClick(e) {
    const target = e.target as HTMLElement;
    const td = target.closest<HTMLElement>('td[data-cell]');
    if (td && view && !busy) {
      const [shift, staffId, date] = td.dataset.cell!.split('|');
      if (cellLocked(view.grid, staffId, { shift: shift as ShiftCode, date })) return;
      afterPending(() => {
        selected = { shift: shift as ShiftCode, staffId, date };
        confirming = null;
        toast = '';
        render();
      });
      return;
    }
    const t = target.closest<HTMLElement>('button');
    if (!t) return;
    const tool = view ? rosterToolClick(t, gridSource(view.grid, 'all', Date.now, noteLines(view))) : null;
    if (tool) {
      // Print: the roster only. Images: the roster and 本期統計 as two files.
      void tool.then((note) => {
        if (!note) return;
        toast = `<span class="ok">${esc(note)}</span>`;
        render();
      });
      return;
    }
    // Staged drag changes first: save or discard them before anything that would replace or leave the roster.
    if (t.hasAttribute('data-save-pending')) {
      void savePending();
      return;
    }
    if (t.hasAttribute('data-discard-pending')) {
      if (!busy) discard();
      return;
    }
    if (t.hasAttribute('data-guard-cancel')) {
      pending.cancel();
      render();
      return;
    }
    if (t.hasAttribute('data-guard-discard') || t.hasAttribute('data-guard-save')) {
      if (!pending.asking || busy) return;
      const saving = t.hasAttribute('data-guard-save');
      void (saving ? savePending() : Promise.resolve(true)).then((ok) => {
        if (!ok) {
          pending.cancel();
          return render();
        }
        if (!saving) {
          pending.clear();
          restage();
        }
        pending.resolve(false);
      });
      return;
    }
    // 測試排班: never guarded (checking the unsaved roster is the point).
    if (t.hasAttribute('data-test-roster')) {
      if (!view || busy) return;
      if (!view.checkInput) {
        toast = '<span class="over-note">伺服器版本太舊，不能測試排班：請先更新 GAS（npm run deploy:gas）。</span>';
        render();
        return;
      }
      testedAt = taipei(Date.now());
      selected = null;
      confirming = null;
      toast = '';
      render();
      scrollToTest();
      return;
    }
    if (t.hasAttribute('data-test-close')) {
      testedAt = null;
      render();
      return;
    }
    if (t.hasAttribute('data-test-back')) {
      selected = null;
      toast = '';
      render();
      scrollToTest();
      return;
    }
    if (t.dataset.jump) {
      jump(t.dataset.jump);
      return;
    }
    const GUARDED = ['data-back', 'data-open-pre-leave', 'data-goto', 'data-auto', 'data-fill-annual', 'data-publish', 'data-clear-manual'];
    const gated = GUARDED.find((a) => t.hasAttribute(a));
    if (gated && !busy && pendingCount() && !pending.asking) {
      const value = t.dataset.goto ?? t.dataset.auto;
      const sel = `button[${gated}${value ? `="${value}"` : ''}]`;
      afterPending(() => app.querySelector<HTMLElement>(sel)?.click());
      return;
    }
    if (t.hasAttribute('data-back')) {
      app.removeEventListener('click', onClick);
      detachPending();
      offViewport();
      detachDrag();
      setPageCtrlPrint(null);
      document.body.classList.remove('roster');
      onDone();
      return;
    }
    if (t.hasAttribute('data-open-pre-leave') && onOpenPreLeave) {
      app.removeEventListener('click', onClick);
      detachPending();
      offViewport();
      detachDrag();
      setPageCtrlPrint(null);
      document.body.classList.remove('roster');
      onOpenPreLeave();
      return;
    }
    if (!view) return;
    if (t.dataset.goto) {
      periodId = t.dataset.goto;
      selected = null;
      testedAt = null;
      notice = null;
      pageNotes.settle();
      confirming = null;
      toast = '';
      void reload(true).catch((err) => {
        sayError(err);
        render(true);
      });
    } else if (t.hasAttribute('data-auto')) {
      // 藥師排班 / 助理排班: only that role is planned again; two taps when the role already has cells.
      const role: Role = t.dataset.auto === 'assistant' ? 'assistant' : 'pharmacist';
      const name = ROLE_NAME[role];
      const roleIds = new Set(view.staff.filter((x) => x.role === role).map((x) => x.id));
      const has = view.grid.shifts.some((s) => s.rows.some((r) => roleIds.has(r.staffId) && r.cells.some((c) => c.kind === 'on' && !c.makeup)));
      if (has && confirming !== AUTO_CONFIRM[role]) {
        confirming = AUTO_CONFIRM[role];
        render();
        return;
      }
      const pid = view.period.id;
      selected = null;
      void run(`${name}排班中…（最多約 1 分鐘）`, async () => {
        setBase(await api.autoSchedule(pid, role));
        const gaps = view!.gaps.filter((g) => g.role === role).length;
        const bad = view!.violations.filter((v) => (v.staffId ? view!.staff.find((x) => x.id === v.staffId)?.role : v.role) === role).length;
        return `<p class="ok">已重排${name}（${role === 'pharmacist' ? '助理' : '藥師'}的格子沒有動）：${name}缺口 ${gaps} 個、${name}違規 ${bad} 個。</p>`;
      });
    } else if (t.hasAttribute('data-restore')) {
      const undo = view.undo;
      if (!canSchedule || busy || !undo || pendingCount()) return;
      if (confirming !== 'restore') {
        confirming = 'restore';
        render();
        return;
      }
      const pid = view.period.id;
      selected = null;
      void run('退回中…', async () => {
        const { annual, ...draft } = await api.restore(pid, undo.at);
        setBase(draft);
        const left = view!.undo ? `還可以再退 ${view!.undo.count} 次。` : '已經沒有更早的版本可以退回。';
        return `<p class="ok">已退回到 ${esc(undoPointText(undo))}的版本。${esc(annualUndoneText(annual))}${left}</p>`;
      });
    } else if (t.hasAttribute('data-clear-manual')) {
      // 移除手排: two taps, the second names how many cells; 退回上一個版本 undoes it.
      const n = manualCount(view);
      if (!canSchedule || busy || !n || pendingCount()) return;
      if (confirming !== 'clearManual') {
        confirming = 'clearManual';
        render();
        return;
      }
      const pid = view.period.id;
      selected = null;
      void run('移除手排中…', async () => {
        setBase(await api.clearManual(pid));
        return `<p class="ok">已移除 ${n} 格的手排標記：班和人都沒變，下次按藥師排班／助理排班時這些格子可以重新安排。要復原請按「退回上一個版本」。</p>`;
      });
    } else if (t.hasAttribute('data-unmark') && selected) {
      if (!canSchedule || busy || pendingCount()) return;
      const s = selected;
      const pid = view.period.id;
      selected = null;
      busy = '取消手排中…';
      toast = '<span class="ok">取消手排中…</span>';
      confirming = null;
      render();
      void api
        .clearManual(pid, s)
        .then((d) => {
          setBase(d);
          toast = `<span class="ok">已取消手排：${mdw(s.date)} ${SHIFT_NAME[s.shift]} ${esc(nameOf(s.staffId))}（班和人不變，改回自動）</span>`;
        })
        .catch(async (err) => {
          toast = `<span class="over-note">${esc((err as Error).message)}</span>`;
          await api.draft(pid).then(setBase).catch(() => undefined);
        })
        .finally(() => {
          busy = '';
          render();
        });
    } else if (t.hasAttribute('data-fill-annual')) {
      if (!canSchedule || busy) return;
      const pid = view.period.id;
      selected = null;
      confirming = null;
      void api
        .annualPreview(pid)
        .then((plan) => {
          fillRows = plan.rows;
          fillWarning = plan.quotaWarning ?? null; // an older server sends none
          render();
        })
        .catch((err) => {
          sayError(err);
          render(true);
        });
    } else if (t.hasAttribute('data-fill-close')) {
      if (e.target !== t || busy) return; // a click inside the dialog must not close it
      fillRows = null;
      render();
    } else if (t.hasAttribute('data-fill-confirm') && fillRows) {
      const fill: Record<string, number> = {};
      for (const input of app.querySelectorAll<HTMLInputElement>('input[data-fill-days]')) {
        const n = clampFillDays(input.value, Number(input.dataset.fillMax));
        if (n > 0) fill[input.dataset.fillDays!] = n;
      }
      const pid = view.period.id;
      fillRows = null;
      void run('補排年假中…', async () => {
        const res = await api.fillAnnual(pid, fill);
        setBase(await api.draft(pid));
        const lines = res.placed.map((x) => `<li>${esc(x.name)}：${mdw(x.date)}</li>`).join('');
        const short = res.shortfalls.map((x) => `<li>${esc(x.name)}：要補 ${x.wanted} 天，只找到 ${x.placed} 天可以補（${esc(x.reasonText ?? '其餘日子上班人數不夠')}）</li>`).join('');
        return `<p class="ok">${res.placed.length ? `已補排 ${res.placed.length} 天年假。` : '沒有補排任何年假。'}</p>${res.placed.length ? '<p class="fine">要復原請按「退回上一個版本」：班表和這次補的年假會一起退回。</p>' : ''}${lines ? `<ul class="issues">${lines}</ul>` : ''}${short ? `<p class="over-note">沒補滿：</p><ul class="issues">${short}</ul>` : ''}`;
      });
    } else if (t.hasAttribute('data-publish')) {
      if (confirming !== 'publish' && confirming !== 'publishAgain') {
        confirming = 'publish';
        render();
        return;
      }
      // 違反規則 left: one more tap (a warning, never a block).
      if (confirming === 'publish' && (lastTest ? lastTest.violations.length : view.violations.length) > 0) {
        confirming = 'publishAgain';
        render();
        return;
      }
      const pid = view.period.id;
      selected = null;
      void run('發佈中…', async () => {
        const res = await api.publish(pid);
        setBase(await api.draft(pid));
        return `<p class="ok">已發佈這一期班表。</p><p class="fine">${publishResultNote(res)}</p>`;
      });
    } else if (t.hasAttribute('data-undo-move')) {
      undoLast();
    } else if (t.hasAttribute('data-toast-close')) {
      toast = '';
      render();
    } else if (t.hasAttribute('data-unselect')) {
      selected = null;
      render();
    } else if (t.hasAttribute('data-add') && selected) {
      void edit(undefined, selected.staffId);
    } else if (t.hasAttribute('data-add-makeup') && selected) {
      void edit(undefined, selected.staffId, true);
    } else if (t.hasAttribute('data-remove') && selected) {
      void edit(selected.staffId, undefined);
    } else if (t.hasAttribute('data-replace') && selected) {
      const to = app.querySelector<HTMLSelectElement>('[data-sub]')?.value;
      if (!to) {
        toast = '<span class="over-note">請先在「換成…」選一位同事。</span>';
        render();
        return;
      }
      void edit(selected.staffId, to);
    }
  });

  document.body.classList.add('roster'); // the grid needs the full width
  setPageCtrlPrint(() => (view && view.grid.shifts.some((x) => x.rows.length) ? gridSource(view.grid, 'all', Date.now, noteLines(view)) : null)); // Ctrl+P prints the roster
  app.innerHTML = '<div class="center"><p>讀取中…</p></div>';
  firstLoad(() => reload(true), !!periodId, () => (periodId = undefined)).catch((err) => {
    app.innerHTML = `<div class="center"><p class="error">${esc((err as Error).message)}</p><button class="primary" data-back>返回</button></div>`;
  });
  return {
    refresh: async () => {
      if (busy) return '還在處理中，完成後再重新整理。';
      // Staged changes: save, discard or cancel first (the bar at the bottom), then the refresh goes on.
      if (pendingCount()) {
        afterPending(() => document.querySelector<HTMLElement>('[data-refresh]')?.click());
        return null;
      }
      const rev = shownRev;
      const asked = periodId;
      const fresh = await api.draft(asked);
      // Something was changed, dragged or opened meanwhile: that is newer than what just arrived.
      if (busy || pendingCount() || rev !== shownRev || asked !== periodId) return '讀取時班表有新的變更，畫面保留目前的內容。';
      confirming = null; // a second tap must never confirm something the person has not seen
      toast = ''; // e.g. 「已把…移到…（尚未儲存）」 after 放棄並繼續
      setBase(fresh);
      periodId = fresh.period.id;
      render();
      return;
    },
  };
}
