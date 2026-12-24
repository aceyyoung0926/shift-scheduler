import { afterEach, describe, expect, it } from 'vitest';
import type { GridCell, PeriodGrid } from '../src/app/getPeriodGrid';
import { contrastRatio } from '../src/domain/appearance';
import type { SpecialDayKind } from '../src/domain/types';
import { gridTableHtml, legendHtml } from '../web/src/grid';
import { CLOSED_SHIFT, LEAVE_DEFAULTS, LEAVE_FILL, UNAVAILABLE, applyAppearance, closedInk, leavePaletteCss } from '../web/src/leavePalette';
import { buildRosterSheet } from '../web/src/printSheet';
import { isShiftClosed, legendItems } from '../web/src/rosterCell';
import { cellLocked, checkDrop, dropTargets, slotClosed } from '../web/src/rosterMove';

// Owner 2026-12-24: 「除夕晚班不能排班也是全部底色變成灰色，也不能去點排班」. Closed = 晚班 of a SpecialDays 只開早班 day.
afterEach(() => applyAppearance(null));

const DATES = ['2027-03-09', '2027-03-10', '2027-03-11']; // not the real 除夕: the kind decides, not the date
const EVE = DATES[1];
const on: GridCell = { kind: 'on' };
const off: GridCell = { kind: 'off' };
const row = (staffId: string, name: string, cells: GridCell[], isMe = false) => ({ staffId, name, shortName: name[0], role: 'assistant' as const, isMe, cells });
const grid = (kind: SpecialDayKind | null = 'earlyOnly'): PeriodGrid => ({
  period: { id: 'P', startDate: DATES[0], endDate: DATES[2] }, periods: [],
  dates: DATES.map((date, i) => ({ date, weekday: i + 1, isToday: false, special: i === 1 && kind ? { kind, note: '' } : null })),
  shifts: [
    { shift: 'early', mins: null, times: [], counts: DATES.map(() => ({ pharmacist: 0, assistant: 0 })), rows: [
      row('a', '甲員', [on, off, off], true), row('b', '乙員', [off, off, off]), row('c', '丙員', [off, { kind: 'leave', leaveType: 'special' }, off]), row('d', '丁員', [off, off, off])] },
    { shift: 'late', mins: null, times: [], counts: DATES.map(() => ({ pharmacist: 0, assistant: 0 })), rows: [
      row('a', '甲員', [off, off, off], true), row('b', '乙員', [off, on, off]), row('c', '丙員', [off, { kind: 'leave', leaveType: 'special' }, off]),
      row('d', '丁員', [off, { kind: 'unavailable' }, off]), row('e', '戊員', [on, off, off])] },
  ],
  stats: { weeks: [], rows: [] },
});
const td = (html: string, shift: string, id: string, date: string) => new RegExp(`<td class="([^"]*)"[^>]*data-cell="${shift}\\|${id}\\|${date}"[^>]*>([^<]*)<`).exec(html)!;

describe('晚班 of a 只開早班 day', () => {
  it('screen: grey for everybody in the 晚班 table only; leave keeps its colour, a person already there is shown', () => {
    const html = gridTableHtml(grid(), { editable: true });
    for (const id of ['a', 'b', 'd', 'e']) expect(td(html, 'late', id, EVE)[1]).toContain('shift-closed');
    expect(td(html, 'late', 'c', EVE)[1]).toMatch(/leave lv-special/);
    expect(td(html, 'late', 'c', EVE)[1]).not.toContain('shift-closed');
    expect(td(html, 'late', 'd', EVE)[1]).toContain('unavailable');
    expect(td(html, 'late', 'b', EVE)[2]).toBe('乙');
    expect(html.match(/shift-closed/g)).toHaveLength(4);
    expect(td(html, 'late', 'a', EVE)[0]).toContain('title="不開晚班"');
    // tapping: only the cell with somebody on it
    for (const id of ['a', 'c', 'd', 'e']) expect(td(html, 'late', id, EVE)[0]).toContain('aria-disabled="true"');
    expect(td(html, 'late', 'b', EVE)[0]).not.toContain('aria-disabled');
    expect(html.match(/aria-disabled/g)).toHaveLength(4);
  });

  it('the kind decides: 國定假日, 加班日 and plain days are not closed', () => {
    for (const k of ['holiday', 'overtime', null] as const) {
      expect(gridTableHtml(grid(k), { editable: true })).not.toMatch(/shift-closed|aria-disabled/);
      expect(legendItems(grid(k), { showManual: true }).some((l) => l.label.includes('不開晚班'))).toBe(false);
    }
    expect(isShiftClosed(grid().dates[1], 'early')).toBe(false);
    expect(isShiftClosed(undefined, 'late')).toBe(false);
  });

  it('by hand: nobody can be put there, 早班 still can, and somebody there can be moved away', () => {
    const g = grid();
    expect(slotClosed(g, { date: EVE, shift: 'late' })).toBe(true);
    expect(cellLocked(g, 'a', { date: EVE, shift: 'late' })).toBe(true);
    expect(cellLocked(g, 'c', { date: EVE, shift: 'late' })).toBe(true);
    expect(cellLocked(g, 'b', { date: EVE, shift: 'late' })).toBe(false); // to remove them
    expect(cellLocked(g, 'a', { date: EVE, shift: 'early' })).toBe(false);
    const early = { date: DATES[0], shift: 'early' as const };
    expect(checkDrop(g, 'a', early, { date: EVE, shift: 'early' })).toEqual({ ok: true, to: { date: EVE, shift: 'early' } });
    expect(checkDrop(g, 'a', early, { date: EVE, shift: 'late' })).toEqual({ ok: false, reason: '那天不開晚班' });
    expect([...dropTargets(g, 'a', early)]).not.toContain(`late|${EVE}`);
    // a 晚班-only person: no way in, from either row
    for (const shift of ['early', 'late'] as const) expect(checkDrop(g, 'e', { date: DATES[0], shift: 'late' }, { date: EVE, shift }).ok).toBe(false);
    const there = { date: EVE, shift: 'late' as const };
    expect(checkDrop(g, 'b', there, { date: DATES[2], shift: 'late' }).ok).toBe(true);
    expect(checkDrop(g, 'b', there, { date: EVE, shift: 'early' }).ok).toBe(true);
  });

  it('print / image and the legend', () => {
    const s = buildRosterSheet(grid(), { draft: false, printedAt: '' });
    const at = (t: number, name: string) => s.tables[t].rows.find((r) => r.cells[0].text === name)!.cells[2];
    expect(at(1, '甲員')).toMatchObject({ text: '', fill: CLOSED_SHIFT.fill });
    expect(at(1, '乙員')).toMatchObject({ text: '乙', fill: CLOSED_SHIFT.fill, color: closedInk() });
    expect(at(1, '丙員').fill).toBe(LEAVE_FILL.special);
    expect(at(1, '丁員')).toMatchObject({ fill: CLOSED_SHIFT.fill, hatch: UNAVAILABLE.hatch });
    expect(at(0, '甲員').fill).toBeUndefined();
    const items = legendItems(grid(), { showManual: true });
    expect(items.find((l) => l.label === '不開晚班（只開早班的日子）')!.swatch!.fill).toBe(CLOSED_SHIFT.fill);
    expect(legendHtml(items)).toContain('sw sw-closed');
    expect(s.legend.flat().some((l) => l.label.startsWith('不開晚班'))).toBe(true);
  });

  it('the grey is told apart from 指定休假 and 不排此班, and text reads on it', () => {
    const k = LEAVE_DEFAULTS.kinds;
    for (const [fill, others] of [[CLOSED_SHIFT.fill, [k.designated.fill, k.unavailable.fill, '#ffffff']], [CLOSED_SHIFT.darkFill, [k.designated.fill, k.unavailable.darkFill!, '#1e2328']]] as const) {
      for (const o of others) expect(contrastRatio(fill, o)).toBeGreaterThan(1.9);
    }
    expect(contrastRatio(closedInk('light'), CLOSED_SHIFT.fill)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(closedInk('dark'), CLOSED_SHIFT.darkFill)).toBeGreaterThanOrEqual(4.5);
    const css = leavePaletteCss();
    expect(css).toContain(`--closed:${CLOSED_SHIFT.fill};`);
    expect(css).toContain(`--closed:${CLOSED_SHIFT.darkFill};`);
  });
});
