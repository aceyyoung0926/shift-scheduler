import { describe, expect, it } from 'vitest';
import type { PeriodGrid } from '../src/app/getPeriodGrid';
import type { PreLeaveView } from '../src/app/preLeave';
import { LEAVE_FILL, LEAVE_HATCH, UNAVAILABLE } from '../web/src/leavePalette';
import { COUNT_ALERT } from '../web/src/rosterCell';
import { buildPreLeaveSheet, preLeaveRows } from '../web/src/preLeaveSheet';
import { rowHeightFor } from '../web/src/printSheet';
import { annualFillDialogHtml, clampFillDays, defaultFillDays, gridForMode, gridSource, preLeaveSource, preLeaveToolHtml, preLeaveToolsHtml, publishResultNote, rosterToolsHtml, scheduleActionsHtml, scheduleConfirmNote, taipeiStamp, type ScheduleActions } from '../web/src/rosterTools';

const dates = ['2027-01-11', '2027-01-12', '2027-01-13', '2027-01-14', '2027-01-15', '2027-01-16', '2027-01-17'].map((date, i) => ({
  date,
  weekday: i,
  isToday: false,
  special: i === 6 ? ({ kind: 'overtime', note: '加班' } as const) : null,
}));

const shiftGrid = (shift: 'early' | 'late') => ({
  shift,
  times: [],
  rows: [{ staffId: 'a', name: '甲', shortName: '甲', role: 'pharmacist' as const, cells: dates.map(() => ({ kind: 'off' as const })) }],
  counts: dates.map(() => ({ pharmacist: 0, assistant: 0 })),
  mins: [],
});

const grid = (status?: 'published' | 'scheduling'): PeriodGrid =>
  ({
    period: { id: 'P', startDate: '2027-01-11', endDate: '2027-01-17', ...(status ? { status } : {}) },
    periods: [],
    dates,
    shifts: [shiftGrid('early'), shiftGrid('late')],
    stats: null,
  }) as unknown as PeriodGrid;

const view = (published = false): PreLeaveView =>
  ({
    window: { periodId: 'P', startDate: '2027-01-11', endDate: '2027-01-17', state: 'open' },
    published,
    windows: [],
    dates: dates.map((d) => ({ date: d.date, weekday: d.weekday, special: d.special, overtimeQuota: 1 })),
    people: [
      {
        staffId: 'p1', name: '王藥', shortName: '藥', role: 'pharmacist', allowedShifts: ['early', 'late'],
        cells: [
          { kind: 'leave', id: '1', type: 'special', status: 'approved' },
          { kind: 'only', shift: 'early' },
          null, null, null, null, null,
        ],
        overtime: [null, null, null, null, null, null, { early: null, late: 'x' }],
      },
      {
        staffId: 'a1', name: '李助', shortName: '助', role: 'assistant', allowedShifts: ['early', 'late'],
        cells: [{ kind: 'leave', id: '2', type: 'designated', status: 'approved' }, null, null, null, null, null, null],
        overtime: [null, null, null, null, null, null, null],
      },
    ],
    caps: { pharmacist: dates.map(() => 1), assistant: dates.map((_, i) => (i >= 5 ? 3 : 2)) },
    designatedCap: 6,
    lateCap: 4,
    weekendEarlyCap: 4,
    weekendLateCap: 3,
  }) as unknown as PreLeaveView;

describe('title-bar tools', () => {
  it('has 列印 A4 / A3 and 下載圖片 buttons', () => {
    const html = rosterToolsHtml();
    expect(html).toContain('data-print="A4"');
    expect(html).toContain('data-print="A3"');
    expect(html).toContain('data-png');
    expect(html).toContain('下載圖片');
  });
});

describe('預排休 title-bar button', () => {
  it('is a data-open-pre-leave button, absent when the page cannot open 預排休', () => {
    expect(preLeaveToolHtml(true)).toContain('data-open-pre-leave');
    expect(preLeaveToolHtml(false)).toBe('');
    expect(preLeaveToolsHtml(true)).toContain('class="roster-tools"');
    expect(preLeaveToolsHtml(false)).toBe('');
  });

  it('leads the 排班 toolbar, left of 自動排班 and 列印', () => {
    const a = { canSchedule: true, published: false, hasRoster: true, busy: false, confirming: null, gaps: 0, violations: 0 } as const;
    const html = rosterToolsHtml(true, preLeaveToolHtml(true) + scheduleActionsHtml(a));
    expect(html.indexOf('data-open-pre-leave')).toBeGreaterThan(-1);
    expect(html.indexOf('data-open-pre-leave')).toBeLessThan(html.indexOf('data-auto'));
    expect(html.indexOf('data-auto')).toBeLessThan(html.indexOf('data-print="A4"'));
  });
});

describe('gridForMode (the 早班 / 晚班 / 全部 filter)', () => {
  it('keeps one shift, or both', () => {
    expect(gridForMode(grid(), 'early').shifts.map((s) => s.shift)).toEqual(['early']);
    expect(gridForMode(grid(), 'late').shifts.map((s) => s.shift)).toEqual(['late']);
    expect(gridForMode(grid(), 'all').shifts).toHaveLength(2);
  });
});

describe('gridSource', () => {
  it('prints the roster only and names the files after the shift scope and the period', () => {
    const src = gridSource(grid('published'), 'late', () => Date.UTC(2027, 0, 13, 2, 0));
    const sheet = src.forPrint('A4');
    expect(sheet.tables).toHaveLength(1);
    expect(sheet.baseName).toBe('班表-晚班-2027-01-11_2027-01-17');
    expect(sheet.note).toBe('列印 2027/1/13 10:00');
    expect(sheet.title).not.toContain('草稿');
  });

  it('marks an unpublished period as a draft, and a grid cached without a status as published', () => {
    expect(gridSource(grid('scheduling')).forPrint('A4').title).toContain('草稿');
    expect(gridSource(grid()).forPrint('A4').title).not.toContain('草稿');
  });

  it('saves the roster image alone when there are no statistics', () => {
    expect(gridSource(grid('published')).images().map((s) => s.baseName)).toEqual(['班表-全部-2027-01-11_2027-01-17']);
  });
});

describe('buildPreLeaveSheet', () => {
  const sheet = buildPreLeaveSheet(view(), 'all', { printedAt: 'x' });
  const row = (t: number, name: string) => sheet.tables[t].rows.find((r) => r.cells[0].text === name)!;

  it('has an early and a late table over the same people, and the scope in the file name', () => {
    expect(sheet.tables).toHaveLength(2);
    expect(sheet.baseName).toBe('預排休-全部-2027-01-11_2027-01-17');
    expect(buildPreLeaveSheet(view(), 'early', { printedAt: '' }).tables).toHaveLength(1);
    expect(buildPreLeaveSheet(view(), 'late', { printedAt: '' }).baseName).toBe('預排休-晚班-2027-01-11_2027-01-17');
    expect(buildPreLeaveSheet(view(), 'late', { printedAt: '' }).title).toContain('晚班');
  });

  it('colours leave with the one leave palette, in both tables', () => {
    for (const t of [0, 1]) {
      expect(row(t, '王藥').cells[1]).toMatchObject({ text: '特', fill: LEAVE_FILL.special, hatch: LEAVE_HATCH.special });
      expect(row(t, '李助').cells[1]).toMatchObject({ text: '休', fill: LEAVE_FILL.designated, hatch: LEAVE_HATCH.designated });
    }
  });

  it('shows only-early as 早 in the early table and as 不排此班 in the late one', () => {
    expect(row(0, '王藥').cells[2]).toMatchObject({ text: '早' });
    expect(row(1, '王藥').cells[2]).toMatchObject({ text: '', fill: UNAVAILABLE.fill, hatch: UNAVAILABLE.hatch });
  });

  it('shows 加班 only in the shift it was signed up for', () => {
    expect(row(0, '王藥').cells[7].text).toBe('');
    expect(row(1, '王藥').cells[7].text).toBe('加');
  });

  it('counts whole-day leave per day under each table', () => {
    const counts = sheet.tables[0].rows.at(-1)!.cells;
    expect(counts[0].text).toBe('休假人數');
    expect(counts[1].text).toBe('2'); // 1 pharmacist + 1 assistant, within the caps: total only
    expect(counts[2].text).toBe('0');
    expect(counts[1].fill).not.toBe(COUNT_ALERT.fill);
  });

  it('shows 藥師+助理 in red only on a day over a role cap', () => {
    const v = view();
    v.people.push({ staffId: 'p2', name: '張藥', shortName: '張', role: 'pharmacist', allowedShifts: ['early', 'late'], cells: [{ kind: 'leave', id: '9', type: 'designated', status: 'approved' }, null, null, null, null, null, null], overtime: [null, null, null, null, null, null, null] } as never);
    const counts = buildPreLeaveSheet(v, 'all', { printedAt: '' }).tables[0].rows.at(-1)!.cells;
    expect(counts[1]).toMatchObject({ text: '2+1', color: COUNT_ALERT.color, fill: COUNT_ALERT.fill });
    expect(counts[2].text).toBe('0');
    const legend = buildPreLeaveSheet(v, 'all', { printedAt: '' }).legend.flat().map((l) => l.label);
    expect(legend).toContain('休假人數異常');
    expect(buildPreLeaveSheet(view(), 'all', { printedAt: '' }).legend.flat().map((l) => l.label)).not.toContain('休假人數異常');
  });

  it('rowHeightFor stretches the person rows to fill the page, within limits', () => {
    const v = view();
    const h = rowHeightFor((rowHeight) => buildPreLeaveSheet(v, 'all', { printedAt: '', rowHeight }), preLeaveRows(v, 'all'), 'A4');
    expect(h).toBeGreaterThanOrEqual(18);
    expect(h).toBeLessThanOrEqual(30);
    expect(preLeaveRows(v, 'all')).toBe(4);
    expect(preLeaveRows(v, 'early')).toBe(2);
  });

  it('preLeaveSource builds the print sheet and the single image for the shown filter', () => {
    const src = preLeaveSource(view(), 'early', () => Date.UTC(2027, 0, 13, 2, 0));
    expect(src.forPrint('A3').baseName).toBe('預排休-早班-2027-01-11_2027-01-17');
    expect(src.images().map((s) => s.baseName)).toEqual(['預排休-早班-2027-01-11_2027-01-17']);
    expect(taipeiStamp(Date.UTC(2027, 0, 13, 2, 0))).toBe('2027/1/13 10:00');
  });
});

describe('主管 scheduling buttons in the title bar', () => {
  const base = { canSchedule: true, published: false, hasRoster: true, busy: false, confirming: null, gaps: 0, violations: 0 } as const;
  const bar = (a: Partial<ScheduleActions> = {}) => rosterToolsHtml(true, scheduleActionsHtml({ ...base, ...a }));
  const order = (html: string) => [...html.matchAll(/data-(auto|fill-annual|publish|print="A4"|print="A3"|png)/g)].map((m) => m[1]);

  it('sits left of 列印, in order 藥師排班 · 助理排班 · 補排年假 · 發佈 · A4 · A3 · 下載圖片', () => {
    const html = bar();
    expect(order(html)).toEqual(['auto', 'auto', 'fill-annual', 'publish', 'print="A4"', 'print="A3"', 'png']);
    expect(html).toMatch(/data-auto="pharmacist" data-primary [^>]*>藥師排班<\/button>/);
    expect(html).toMatch(/data-auto="assistant" data-primary-pair [^>]*>助理排班<\/button>/);
    expect(html).not.toContain('重新自動排班');
  });
  it('with no draft: the same two buttons (hint: 藥師 first), and 發佈 is disabled', () => {
    const html = bar({ hasRoster: false });
    expect(html).toContain('新的一期建議先排藥師，再排助理');
    expect(html).toMatch(/data-publish[^>]*disabled/);
  });
  it('店長 / 員工 / 模擬使用者 acting as a non-主管 (canSchedule false) get no scheduling buttons', () => {
    const html = bar({ canSchedule: false });
    expect(html).not.toMatch(/data-auto|data-fill-annual|data-publish/);
    expect(order(html)).toEqual(['print="A4"', 'print="A3"', 'png']);
  });
  it('a published period has nothing to re-run or publish', () => {
    expect(bar({ published: true })).not.toMatch(/data-auto|data-fill-annual|data-publish/);
  });
  it('disables them while busy, and turns only the confirming one red', () => {
    expect(bar({ busy: true })).toMatch(/data-auto="pharmacist"[^>]*disabled[\s\S]*data-auto="assistant"[^>]*disabled[\s\S]*data-publish[^>]*disabled/);
    const html = bar({ confirming: 'autoAssistant' });
    expect(html).toMatch(/danger" data-auto="assistant"/);
    expect(html).not.toMatch(/danger" data-auto="pharmacist"/);
    expect(html).toContain('確定重排？');
  });
  it('keeps the overwrite warning and the publish requirements in words', () => {
    expect(scheduleConfirmNote({ confirming: 'autoPharmacist', gaps: 0, violations: 0 })).toBe('確定重排藥師？只重排藥師中自動排的格子（手動調整過的保留），助理的格子完全不動。');
    expect(scheduleConfirmNote({ confirming: 'autoAssistant', gaps: 0, violations: 0 })).toContain('藥師的格子完全不動');
    expect(scheduleConfirmNote({ confirming: 'publish', gaps: 2, violations: 1 })).toContain('仍有 2 個缺口、1 個違規');
    expect(scheduleConfirmNote({ confirming: null, gaps: 0, violations: 0 })).toBe('');
  });
  it('publishing says whether anybody is emailed, as the setting stands', () => {
    const note = (publishMails: number | undefined, gaps = 0) => scheduleConfirmNote({ confirming: 'publish', gaps, violations: 0, publishMails });
    expect(note(12)).toBe('確定發佈？會寄信給全體同事（12 封）。');
    expect(note(0)).toBe('確定發佈？不會寄信，同事在首頁看得到班表。');
    expect(note(12, 2)).toBe('確定發佈？仍有 2 個缺口、0 個違規。會寄信給全體同事（12 封）。');
    expect(note(undefined)).not.toContain('寄信'); // an older server does not say
    expect(scheduleConfirmNote({ confirming: 'publishAgain', gaps: 0, violations: 3, publishMails: 0 })).toContain('再按一次就發佈。不會寄信');
    expect(bar({ publishMails: 0 })).toContain('title="發佈：不會寄信，同事在首頁看得到班表。"');
    expect(publishResultNote({ dryRun: true, sent: ['a', 'b'], deferred: [] })).toBe('沒有寄信，同事在首頁看得到班表。');
    expect(publishResultNote({ dryRun: false, sent: ['a', 'b'], deferred: [] })).toBe('已寄信給同事（2 封）。');
    expect(publishResultNote({ dryRun: false, sent: ['a'], deferred: ['b'] })).toBe('已寄信給同事（1 封）；1 封因今日額度用完沒有寄出，這些同事在首頁也看得到班表。');
    expect(publishResultNote({ dryRun: false, sent: [], deferred: [] })).toContain('沒有寄信');
  });
  it('publishing with 違反規則 left takes one more tap (warns, never blocks)', () => {
    const html = bar({ confirming: 'publishAgain', violations: 3 });
    expect(html).toMatch(/danger" data-publish[^>]*>仍要發佈？</);
    expect(scheduleConfirmNote({ confirming: 'publishAgain', gaps: 0, violations: 3 })).toContain('還有 3 項「違反規則（必須改）」沒修好');
  });
});

describe('補排年假 button and popup', () => {
  const base = { canSchedule: true, published: false, hasRoster: true, busy: false, confirming: null, gaps: 0, violations: 0 } as const;

  it('is 主管-only, hidden on a published period, disabled without a draft or while busy', () => {
    expect(scheduleActionsHtml(base)).toContain('>補排年假<');
    expect(scheduleActionsHtml({ ...base, canSchedule: false })).not.toContain('補排年假');
    expect(scheduleActionsHtml({ ...base, published: true })).not.toContain('補排年假');
    expect(scheduleActionsHtml({ ...base, hasRoster: false })).toMatch(/data-fill-annual[^>]*disabled/);
    expect(scheduleActionsHtml({ ...base, busy: true })).toMatch(/data-fill-annual[^>]*disabled/);
  });

  it('defaults to the whole 待補 (補滿, owner 2026-12-21), 0 for 本季保留 or nothing due', () => {
    expect(defaultFillDays({ toFill: 2, reserve: false })).toBe(2);
    expect(defaultFillDays({ toFill: 3, reserve: false })).toBe(3);
    expect(defaultFillDays({ toFill: 1, reserve: false })).toBe(1);
    expect(defaultFillDays({ toFill: 0, reserve: false })).toBe(0);
    expect(defaultFillDays({ toFill: 2, reserve: true })).toBe(0);
    expect(clampFillDays('5', 2)).toBe(2);
    expect(clampFillDays('-3', 2)).toBe(0);
    expect(clampFillDays('x', 2)).toBe(0);
    expect(clampFillDays('1.9', 2)).toBe(1);
  });

  it('lists each person with 待補 and an input limited to it (disabled for 本季保留 / 0)', () => {
    const html = annualFillDialogHtml(
      [
        { staffId: 'a1', name: 'Ada', toFill: 2, reserve: false, remaining: 2, scheduled: 0 },
        { staffId: 'a2', name: 'Bo', toFill: 0, reserve: true, remaining: 2, scheduled: 0 },
      ],
      false,
    );
    expect(html).toMatch(/data-fill-days="a1" data-fill-max="2"/);
    expect(html).toMatch(/value="2"[^>]*data-fill-days="a1"/);
    expect(html).toContain('預設＝待補天數');
    expect(html).toMatch(/value="0"[^>]*data-fill-days="a2" data-fill-max="0" disabled/);
    expect(html).toContain('保留');
    expect(html).toContain('data-fill-confirm');
    expect(html).not.toContain('annual-quota-warn');
  });

  it('shows the warning about AnnualQuota rows the system ignores, escaped', () => {
    const html = annualFillDialogHtml([{ staffId: 'a1', name: 'Ada', toFill: 1, reserve: false, remaining: 1, scheduled: 0 }], false, '有 2 列 <舊>');
    expect(html).toMatch(/class="over-note annual-quota-warn" role="alert">⚠ 有 2 列 &#60;舊&#62;/);
  });
});
