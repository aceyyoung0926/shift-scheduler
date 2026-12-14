import type { DraftView, EditResult, PublishResult } from '../../src/app/rosterAdmin';
import { weekdayIndex } from '../../src/domain/dates';
import type { PeriodStatus, ShiftCode } from '../../src/domain/types';
import type { Flag, Violation } from '../../src/scheduler/types';

import { gridTableHtml, legendHtml } from './grid';
import { legendItems } from './rosterCell';
import { fitRosterGrid, onViewportChange } from './fitGrid';
import { buildRosterSheet, buildStatsSheet, downloadPngs, printSheet, rowHeightForPage, type Paper } from './printSheet';
import { statsTableHtml } from './stats';
import { toTop, userBadge } from './ui';

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];
const SHIFT_NAME: Record<ShiftCode, string> = { early: '早班', late: '晚班' };
const ROLE_NAME = { pharmacist: '藥師', assistant: '助理' } as const;
const STATUS_NAME: Record<PeriodStatus, string> = { notOpen: '未開放', registering: '登記中', scheduling: '排班中', published: '已發佈' };

export interface AdminRosterApi {
  draft(periodId?: string): Promise<DraftView>;
  autoSchedule(periodId: string): Promise<DraftView>;
  edit(p: { periodId: string; date: string; shift: ShiftCode; from?: string; to?: string; makeup?: 'yes' }): Promise<EditResult>;
  publish(periodId: string): Promise<PublishResult>;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const mmdd = (iso: string) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;
const mdw = (iso: string) => `${mmdd(iso)}（${WEEKDAYS[weekdayIndex(iso)]}）`;

function taipei(ms: number | string): string {
  const t = new Date((typeof ms === 'string' ? Date.parse(ms) : ms) + 8 * 3_600_000).toISOString();
  return `${mdw(t.slice(0, 10))}${t.slice(11, 16)}`;
}

/** "2027/1/13 10:00" in Taipei time. */
function taipeiStamp(ms: number): string {
  const t = new Date(ms + 8 * 3_600_000).toISOString();
  return `${t.slice(0, 4)}/${Number(t.slice(5, 7))}/${Number(t.slice(8, 10))} ${t.slice(11, 16)}`;
}

const sheetOpts = (view: DraftView) => ({ draft: view.period.status !== 'published', printedAt: taipeiStamp(Date.now()) });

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
): { refresh: () => Promise<void> } {
  let view: DraftView | null = null;
  let periodId: string | undefined;
  let notice = '';
  let busy = '';
  let selected: Selected | null = null;
  /** Two-step buttons: which one is waiting for the second tap. */
  let confirming: 'auto' | 'publish' | null = null;
  /** Result of the last cell edit, shown at the bottom so the grid stays where it is. */
  let toast = '';

  const nameOf = (id: string) => view?.staff.find((s) => s.id === id)?.name ?? id;

  const flagLines = (flags: Flag[]) => {
    const lte = flags.filter((f) => f.kind === 'lateThenEarly');
    const weeks = flags.filter((f): f is Extract<Flag, { kind: 'weekDays' }> => f.kind === 'weekDays');
    const byPerson = new Map<string, string[]>();
    for (const w of weeks) {
      byPerson.set(w.staffId, [...(byPerson.get(w.staffId) ?? []), `${mmdd(w.weekStart)} 週 ${w.days} 天（目標 ${w.target}）`]);
    }
    return [
      ...lte.map((f) => `<li>${esc(nameOf(f.staffId))}：${mdw(f.date)} 晚班隔天接早班</li>`),
      ...[...byPerson].map(([id, list]) => `<li>${esc(nameOf(id))}：${list.join('、')}</li>`),
    ].join('');
  };

  const violationLines = (vs: Violation[]) => vs.map((v) => `<li>${esc(v.message)}${v.shift ? `（${SHIFT_NAME[v.shift]}）` : ''}</li>`).join('');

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

    if (cell.kind === 'on' && cell.makeup) {
      return `<div class="pick-bar edit-bar"><div><strong>${title}</strong><br><span class="fine">補班（預存時數）：不算上班天數與人數</span>${toast ? `<br>${toast}` : ''}</div>
        <div class="edit-actions">
          <button class="primary small danger" data-remove ${dis}>移除補班</button>
          <button class="link" data-unselect>取消</button>
        </div></div>`;
    }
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
          <button class="link" data-unselect>取消</button>
        </div></div>`;
    }
    const why = cell.kind === 'leave' ? '這天休假，排上會有警告。' : cell.kind === 'unavailable' ? '這天不排此班，排上會有警告。' : '';
    const bank = view.staff.find((p) => p.id === s.staffId)?.timeBank;
    return `<div class="pick-bar edit-bar"><div><strong>${title}</strong>${why ? `<br><span class="over-note">${why}</span>` : ''}</div>
      <div class="edit-actions">
        <button class="primary small" data-add ${dis}>排上</button>
        ${bank ? `<button class="primary small" data-add-makeup ${dis}>排補班</button>` : ''}
        <button class="link" data-unselect>取消</button>
      </div></div>`;
  };

  /**
   * `top`: a new screen (period switch, auto-schedule, publish) starts at the
   * top. Otherwise (tapping and editing cells) the page and the grid's
   * horizontal scroll stay where they were.
   */
  const fit = () => fitRosterGrid(app.querySelector<HTMLElement>('.grid-wrap.fit'), app.querySelector<HTMLElement>('header'));
  const offViewport = onViewportChange(fit, app);

  const render = (top = false) => {
    if (!view) return;
    const gridLeft = app.querySelector('.grid-wrap')?.scrollLeft ?? 0;
    const p = view.period;
    const published = p.status === 'published';
    const idx = view.periods.findIndex((x) => x.id === p.id);
    const prev = view.periods[idx - 1];
    const next = view.periods[idx + 1];

    const w = view.window;
    const reg = w.state === 'open' && !published ? `休假登記中（${taipei(w.closesAt)} 截止），現在排的班可能還會變。` : '';
    const status = published
      ? `已發佈（${p.publishedAt ? taipei(p.publishedAt) : ''}）。同事已看得到；修改會直接生效並留紀錄。`
      : `${view.exists ? STATUS_NAME[p.status] : '尚未排班'}・預定公佈 ${taipei(w.publishesAt)}。發佈前同事看到「班表確認中」。`;
    const hasRoster = view.grid.shifts.some((s) => s.rows.some((r) => r.cells.some((c) => c.kind === 'on')));

    const autoLabel = confirming === 'auto' ? '確定重排？手動調整會被覆蓋' : hasRoster ? '重新自動排班' : '自動排班';
    const publishLabel =
      confirming === 'publish'
        ? `確定發佈？${view.gaps.length || view.violations.length ? `（仍有 ${view.gaps.length} 個缺口、${view.violations.length} 個違規）` : '會寄信給全體'}`
        : '發佈';
    // Auto-schedule and publish: the 主管 only.
    const actions = published
      ? ''
      : `<div class="actions">
          ${canSchedule ? `<button class="primary small${confirming === 'auto' ? ' danger' : ''}" data-auto ${busy ? 'disabled' : ''}>${autoLabel}</button>` : ''}
          ${hasRoster && canSchedule ? `<button class="primary small${confirming === 'publish' ? ' danger' : ''}" data-publish ${busy ? 'disabled' : ''}>${publishLabel}</button>` : ''}
        </div>`;

    const gaps = view.gaps.length
      ? `<ul class="issues">${view.gaps.map((g) => `<li>${mdw(g.date)} ${SHIFT_NAME[g.shift]} ${ROLE_NAME[g.role]} 差 ${g.missing} 人</li>`).join('')}</ul>`
      : '<p class="fine">沒有缺口。</p>';
    const violations = view.violations.length
      ? `<ul class="issues bad">${violationLines(view.violations)}</ul>`
      : '<p class="fine">沒有違反硬規則。</p>';
    const flags = view.flags.length ? `<ul class="issues soft">${flagLines(view.flags)}</ul>` : '<p class="fine">沒有。</p>';

    app.innerHTML = `
      <header><button class="nav" data-back aria-label="返回">✕</button>
        <button class="nav" ${prev ? `data-goto="${prev.id}"` : 'disabled'} aria-label="上一期">◀</button>
        <div class="title"><h1>排班 ${mmdd(p.startDate)} – ${mmdd(p.endDate)}</h1><small>${STATUS_NAME[p.status]}</small></div>
        ${userBadge()}
        <button class="nav" ${next ? `data-goto="${next.id}"` : 'disabled'} aria-label="下一期">▶</button></header>
      <section class="panel"><p class="notice">${status}</p>
        ${reg ? `<p class="over-note">${reg}</p>` : ''}
        ${view.pendingLeaves ? `<p class="over-note">還有 ${view.pendingLeaves} 筆休假待核准：排班不會把它當成休假，請先到休假管理處理。</p>` : ''}
        ${onOpenPreLeave ? '<p><button class="primary small" data-open-pre-leave>預排休</button></p>' : ''}
        ${!canSchedule && !published ? '<p class="fine">自動排班與發佈只有主管可以做；店長可以查看、手動調整、列印。</p>' : ''}
        ${busy ? `<p class="ok">${esc(busy)}</p>` : ''}
        ${actions}</section>
      ${notice ? `<section class="panel result">${notice}</section>` : ''}
      ${hasRoster ? `
        ${gridTableHtml(view.grid, { editable: true, selected })}
        <p class="legend">點格子可排上、移除或換人。</p>
        ${legendHtml(legendItems(view.grid, { showManual: true }))}
        <section class="panel"><h2>缺口（${view.gaps.length}）</h2>${gaps}
          <h2>違反規則（${view.violations.length}）</h2>${violations}
          <h2>軟規則標記（${view.flags.length}）</h2>${flags}</section>
        <section class="panel"><h2>列印與分享</h2>
          <div class="actions">
            <button class="primary small" data-print="A4">列印 A4</button>
            <button class="primary small" data-print="A3">列印 A3</button>
            <button class="primary small" data-png>下載圖片（班表＋統計）</button>
          </div>
          <p class="fine">列印只印班表：一頁六週，上早班、下晚班，格子只寫簡稱，休假用顏色表示。下載圖片會一次存兩張：班表、本期統計。${published ? '' : '尚未發佈，會印上「草稿」。'}</p></section>
        ${statsTableHtml(view.grid)}`
        : `<section class="panel"><p class="fine">這一期還沒有班表。主管按「自動排班」產生草稿。</p></section>`}
      ${editBar() || (toast ? `<div class="pick-bar edit-bar"><div>${toast}</div><button class="link" data-toast-close>關閉</button></div>` : '')}`;
    const wrap = app.querySelector('.grid-wrap');
    fit();
    if (top) toTop();
    else if (wrap) wrap.scrollLeft = gridLeft;
  };

  const reload = async (top = false) => {
    view = await api.draft(periodId);
    periodId = view.period.id;
    render(top);
  };

  const run = async (label: string, fn: () => Promise<string>) => {
    if (busy) return;
    busy = label;
    notice = '';
    toast = '';
    confirming = null;
    render(); // while it runs the screen stays put
    try {
      notice = await fn();
    } catch (err) {
      notice = `<p class="error">${esc((err as Error).message)}</p>`;
      busy = '';
      await reload(true).catch(() => render(true));
      return;
    }
    busy = '';
    render(true);
  };

  const edit = async (from?: string, to?: string, makeup = false) => {
    if (!view || !selected || busy) return;
    const s = selected;
    const pid = view.period.id;
    busy = '儲存中…';
    selected = null;
    toast = '<span class="ok">儲存中…</span>';
    render();
    try {
      const res = await api.edit({ periodId: pid, date: s.date, shift: s.shift, from, to, ...(makeup ? { makeup: 'yes' as const } : {}) });
      view = res.draft;
      const what = from && to ? `${esc(nameOf(from))} → ${esc(nameOf(to))}` : to ? `排上${makeup ? '補班' : ''} ${esc(nameOf(to))}` : `移除 ${esc(nameOf(from!))}`;
      toast = `<span class="ok">已儲存：${mdw(s.date)} ${SHIFT_NAME[s.shift]} ${what}</span>${
        res.warnings.length ? `<br><span class="over-note">違反規則（已儲存）：${res.warnings.map((w) => esc(w.message)).join('；')}</span>` : ''
      }`;
    } catch (err) {
      toast = `<span class="over-note">${esc((err as Error).message)}</span>`;
      await api.draft(pid).then((d) => (view = d)).catch(() => undefined);
    }
    busy = '';
    render();
  };

  app.addEventListener('click', function onClick(e) {
    const target = e.target as HTMLElement;
    const td = target.closest<HTMLElement>('td[data-cell]');
    if (td && view && !busy) {
      const [shift, staffId, date] = td.dataset.cell!.split('|');
      selected = { shift: shift as ShiftCode, staffId, date };
      confirming = null;
      toast = '';
      render();
      return;
    }
    const t = target.closest<HTMLElement>('button');
    if (!t) return;
    if (t.hasAttribute('data-back')) {
      app.removeEventListener('click', onClick);
      offViewport();
      document.body.classList.remove('roster');
      onDone();
      return;
    }
    if (t.hasAttribute('data-open-pre-leave') && onOpenPreLeave) {
      app.removeEventListener('click', onClick);
      offViewport();
      document.body.classList.remove('roster');
      onOpenPreLeave();
      return;
    }
    if (!view) return;
    if (t.dataset.goto) {
      periodId = t.dataset.goto;
      selected = null;
      notice = '';
      confirming = null;
      toast = '';
      void reload(true).catch((err) => {
        notice = `<p class="error">${esc((err as Error).message)}</p>`;
        render(true);
      });
    } else if (t.hasAttribute('data-auto')) {
      const hasRoster = view.grid.shifts.some((s) => s.rows.some((r) => r.cells.some((c) => c.kind === 'on')));
      if (hasRoster && confirming !== 'auto') {
        confirming = 'auto';
        render();
        return;
      }
      const pid = view.period.id;
      selected = null;
      void run('自動排班中…（最多約 1 分鐘）', async () => {
        view = await api.autoSchedule(pid);
        return `<p class="ok">已產生草稿：缺口 ${view.gaps.length} 個、違規 ${view.violations.length} 個。</p>`;
      });
    } else if (t.hasAttribute('data-publish')) {
      if (confirming !== 'publish') {
        confirming = 'publish';
        render();
        return;
      }
      const pid = view.period.id;
      selected = null;
      void run('發佈中…', async () => {
        const res = await api.publish(pid);
        view = await api.draft(pid);
        const mail = res.dryRun
          ? `試跑模式（規則「寄送 Email 通知」不是「是」）：沒有寄信，原本會寄 ${res.sent.length} 封。`
          : `已寄出 ${res.sent.length} 封通知${res.deferred.length ? `，${res.deferred.length} 封因今日額度用完沒寄` : ''}。`;
        return `<p class="ok">已發佈，同事現在看得到這一期班表。</p><p class="fine">${mail}</p>`;
      });
    } else if (t.dataset.print) {
      // The roster only (the statistics are a separate image), stretched to fill the page.
      const paper = t.dataset.print as Paper;
      printSheet(buildRosterSheet(view.grid, { ...sheetOpts(view), rowHeight: rowHeightForPage(view.grid, paper) }), paper);
    } else if (t.hasAttribute('data-png')) {
      // Two images in one go: the roster, then 本期統計 on its own.
      const sheets = [buildRosterSheet(view.grid, sheetOpts(view)), buildStatsSheet(view.grid, sheetOpts(view))].filter((x) => x !== null);
      void downloadPngs(sheets).then((how) => {
        if (how === 'downloaded') {
          toast = `<span class="ok">已下載 ${sheets.length} 張圖片：${sheets.map((x) => esc(x.baseName)).join('、')}。</span>`;
          render();
        }
      });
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
  app.innerHTML = '<div class="center"><p>讀取中…</p></div>';
  reload(true).catch((err) => {
    app.innerHTML = `<div class="center"><p class="error">${esc((err as Error).message)}</p><button class="primary" data-back>返回</button></div>`;
  });
  return { refresh: reload };
}
