import { afterEach, describe, expect, it } from 'vitest';
import type { GridCell, PeriodGrid } from '../src/app/getPeriodGrid';
import { contrastRatio, pickRed, rgbOf } from '../src/domain/appearance';
import type { SpecialDayKind } from '../src/domain/types';
import { samplePreLeave } from '../web/src/appearanceSample';
import { gridTableHtml, legendHtml } from '../web/src/grid';
import { LEAVE_FILL, applyAppearance, leaveInk, leavePaletteCss, overtimeInk } from '../web/src/leavePalette';
import { preLeaveGridHtml } from '../web/src/preLeavePage';
import { buildPreLeaveSheet } from '../web/src/preLeaveSheet';
import { buildRosterSheet } from '../web/src/printSheet';
import { SHIFT_INK, isOvertimeWork, legendItems } from '../web/src/rosterCell';

// Owner 2026-12-24: 「如果班表中是加班的人，字樣用紅色字體顯示」. 加班 = regular work on a SpecialDays 加班日.
afterEach(() => applyAppearance(null));

const KINDS: (SpecialDayKind | null)[] = [null, 'holiday', 'earlyOnly', 'overtime'];
const DATES = ['2027-03-09', '2027-03-10', '2027-03-11', '2027-03-12']; // no real holiday: the kind decides, not the date
const on: GridCell = { kind: 'on' };
const manual: GridCell = { kind: 'on', manual: { at: '2027-03-01T00:00:00Z', originalName: null } };
const rowsOf = (cells: GridCell[][]) =>
  cells.map((c, i) => ({ staffId: `s${i}`, name: `${'甲乙丙丁戊'[i]}員`, shortName: '甲乙丙丁戊'[i], role: 'assistant' as const, isMe: i === 0, cells: c }));
const grid = (kinds = KINDS): PeriodGrid => ({
  period: { id: 'P', startDate: DATES[0], endDate: DATES[3] }, periods: [],
  dates: DATES.map((date, i) => ({ date, weekday: i + 1, isToday: false, special: kinds[i] ? { kind: kinds[i], note: '' } : null })),
  shifts: (['early', 'late'] as const).map((shift) => ({
    shift, mins: null, times: [], counts: DATES.map(() => ({ pharmacist: 0, assistant: 1 })),
    rows: rowsOf([
      [on, on, on, on],
      [on, on, on, { kind: 'on', makeup: true }],
      [{ kind: 'off' }, { kind: 'off' }, { kind: 'off' }, { kind: 'off' }],
      [on, on, on, { kind: 'leave', leaveType: 'special' }],
      [manual, on, on, manual],
    ]),
  })),
  stats: { weeks: [], rows: [] },
});
const cell = (html: string, staff: string, i: number) => new RegExp(`<td class="([^"]*)" title="([^"]*)" data-cell="early\\|${staff}\\|${DATES[i]}"`).exec(html);
const isRed = (hex: string) => { const [r, g, b] = rgbOf(hex); return r > g + 25 && r > b + 25; };

describe('加班 = red text', () => {
  it('screen: only regular work on a 加班日; plain work, 國定假日, 除夕, 補班, 休假 and empty cells are not', () => {
    const html = gridTableHtml(grid(), { editable: true });
    expect(cell(html, 's0', 3)![1].split(' ')).toEqual(expect.arrayContaining(['ot-day', 'on', 'ot-work']));
    expect(cell(html, 's0', 3)![2]).toContain('加班');
    expect(cell(html, 's4', 3)![1]).toMatch(/ot-work ring-manual/); // the red frame stays
    for (const i of [0, 1, 2]) for (const s of ['s0', 's1', 's3', 's4']) expect(cell(html, s, i)![1]).not.toContain('ot-work');
    expect(cell(html, 's1', 3)![1]).toMatch(/ring-makeup/);
    expect(html.match(/ot-work/g)).toHaveLength(4); // 2 people x 2 tables
    expect(isOvertimeWork(undefined, on)).toBe(false);
  });

  it('print / image: red text on the 年假 fill; the others keep their ink', () => {
    const rows = buildRosterSheet(grid(), { draft: false, printedAt: '' }).tables[0].rows;
    const at = (name: string, i: number) => rows.find((r) => r.cells[0].text === name)!.cells[1 + i];
    expect(at('甲員', 3)).toMatchObject({ text: '甲', color: overtimeInk(), fill: LEAVE_FILL.annual, bold: true });
    expect(at('乙員', 3)).toMatchObject({ text: '乙', color: leaveInk('annual') });
    for (const i of [0, 1, 2]) expect(at('甲員', i).color).toBe(SHIFT_INK.early);
  });

  it('legend: only when somebody is on 加班', () => {
    const items = legendItems(grid(), { showManual: true });
    expect(items.find((l) => l.label === '紅字＝加班')!.swatch).toMatchObject({ char: '字', charColor: overtimeInk(), fill: LEAVE_FILL.annual });
    expect(legendHtml(items)).toContain('sw lv-annual sw-ot');
    expect(legendItems(grid([null, 'holiday', 'earlyOnly', null]), { showManual: true }).some((l) => l.label.includes('加班'))).toBe(false);
  });

  it('預排休 page, sheet and their legends: 加 is red', () => {
    const v = samplePreLeave();
    expect(preLeaveGridHtml(v, 'early')).toMatch(/pl-overtime ot-day[^>]*>加</);
    const sheet = buildPreLeaveSheet(v, 'all', { printedAt: '' });
    expect(sheet.tables[0].rows.flatMap((r) => r.cells).filter((c) => c.color === overtimeInk()).map((c) => c.text)).toEqual(['加']);
    expect(sheet.legend.flat().find((l) => l.label === '加＝加班報名')!.swatch!.charColor).toBe(overtimeInk());
  });

  it('the red reads on the 年假 colour in both themes, whatever the 主管 saves, and stays red', () => {
    for (const fill of ['#a5d6a7', '#ffffff', '#fff176', '#1b5e20', '#123456', '#000000']) {
      applyAppearance({ kinds: { annual: { fill } } });
      for (const t of ['light', 'dark'] as const) {
        expect(contrastRatio(overtimeInk(t), fill)).toBeGreaterThanOrEqual(4.5);
        expect(isRed(overtimeInk(t))).toBe(true);
      }
    }
    // Mid-tones: no red reaches 4.5, the best one still clears the 3:1 of large / bold text.
    for (const fill of ['#777777', '#4caf50', '#2e9e5b', '#c0392b']) expect(contrastRatio(pickRed(fill), fill)).toBeGreaterThanOrEqual(3);
    applyAppearance({ kinds: { annual: { fill: '#a5d6a7', darkFill: '#1b5e20' } } });
    expect(overtimeInk('light')).not.toBe(overtimeInk('dark'));
    const css = leavePaletteCss();
    for (const t of ['light', 'dark'] as const) expect(css).toContain(`--ot-ink:${overtimeInk(t)};`);
  });
});
