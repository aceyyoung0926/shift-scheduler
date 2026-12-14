import { afterEach, describe, expect, it } from 'vitest';
import { sanitizeAppearance } from '../src/domain/appearance';
import { sampleGrid, samplePreLeave } from '../web/src/appearanceSample';
import { gridTableHtml } from '../web/src/grid';
import {
  COUNT_ALERT, LEAVE_DEFAULTS, alertColor, alertLook, appearanceDiff, applyAppearance, leavePaletteCss, mergeAppearance,
} from '../web/src/leavePalette';
import { preLeaveGridHtml } from '../web/src/preLeavePage';
import { buildPreLeaveSheet } from '../web/src/preLeaveSheet';
import { buildRosterSheet } from '../web/src/printSheet';
import { legendItems } from '../web/src/rosterCell';

afterEach(() => applyAppearance(null));

describe('異常人數文字顏色 (alert)', () => {
  it('default is the red it always was; old saved rows without it still read', () => {
    expect(LEAVE_DEFAULTS.alert).toEqual({ color: '#c0392b', darkColor: '#e74c3c', alpha: 100 });
    const old = sanitizeAppearance({ months: { odd: { alpha: 50 } }, grid: { spacing: 'small' } });
    expect(old.errors).toEqual([]);
    expect(old.patch.alert).toBeUndefined();
    expect(mergeAppearance(old.patch).alert).toEqual(LEAVE_DEFAULTS.alert);
    expect(appearanceDiff(mergeAppearance(null))).toEqual({});
  });

  it('validates #rrggbb and 0–100 integer alpha (server uses the same function)', () => {
    expect(sanitizeAppearance({ alert: { color: '#ABCDEF', darkColor: null, alpha: 40 } })).toEqual({
      patch: { alert: { color: '#abcdef', darkColor: null, alpha: 40 } },
      errors: [],
    });
    expect(sanitizeAppearance({ alert: { color: 'red' } }).errors.length).toBe(1);
    expect(sanitizeAppearance({ alert: { darkColor: '#12' } }).errors.length).toBe(1);
    for (const bad of [-1, 101, 50.5, '50', null, NaN]) expect(sanitizeAppearance({ alert: { alpha: bad } }).errors.length).toBe(1);
    expect(sanitizeAppearance({ alert: 5 }).errors.length).toBe(1);
  });

  it('diff / merge keep only what differs', () => {
    const a = mergeAppearance({ alert: { color: '#336699', alpha: 70 } });
    expect(appearanceDiff(a)).toEqual({ alert: { color: '#336699', alpha: 70 } });
  });

  it('dark twin: explicit, or auto = the light colour lightened', () => {
    const auto = mergeAppearance({ alert: { color: '#800000', darkColor: null } });
    expect(alertColor(auto, 'light')).toBe('#800000');
    expect(alertColor(auto, 'dark')).not.toBe('#800000');
    expect(alertColor(mergeAppearance(null), 'dark')).toBe('#e74c3c');
  });

  it('css carries text colour and the derived tint for both themes; tint = 15 % of the text opacity', () => {
    applyAppearance({ alert: { color: '#112233', alpha: 60 } });
    const css = leavePaletteCss();
    expect(css).toContain('--alert:rgb(17 34 51 / 0.6);--alert-fill:rgb(17 34 51 / 0.09)');
    expect(css).toContain('--alert:rgb(231 76 60 / 0.6);--alert-fill:rgb(231 76 60 / 0.09)'); // dark theme keeps its own twin
    expect(css).toContain('.grid tr.count td.short');
    expect(css).toContain('.pl-cnt.pl-alert');
  });

  it('COUNT_ALERT (print / images) follows the setting in place', () => {
    expect(COUNT_ALERT).toEqual({ color: '#c0392b', fill: 'rgb(192 57 43 / 0.15)' });
    applyAppearance({ alert: { color: '#0000ff', alpha: 80 } });
    expect(COUNT_ALERT).toEqual(alertLook('light'));
    expect(COUNT_ALERT.color).toBe('rgb(0 0 255 / 0.8)');
    expect(COUNT_ALERT.fill).toBe('rgb(0 0 255 / 0.12)');
  });

  it('print / PNG roster 人數 row, 預排休 休假人數 row and both legends use the chosen colour', () => {
    applyAppearance({ alert: { color: '#0000ff' } });
    const grid = sampleGrid();
    const sheet = buildRosterSheet(grid, { draft: false, printedAt: 'x' } as never);
    const flagged = sheet.tables[0].rows.at(-1)!.cells.filter((c) => c.color === '#0000ff');
    expect(flagged.length).toBeGreaterThan(0);
    for (const c of flagged) expect(c.fill).toBe(COUNT_ALERT.fill);
    const item = legendItems(grid, { showManual: false }).find((l) => l.label.startsWith('人數異常'));
    expect(item?.swatch).toMatchObject({ fill: COUNT_ALERT.fill, charColor: '#0000ff' });

    const pl = buildPreLeaveSheet(samplePreLeave(), 'all', { printedAt: '' });
    const over = pl.tables[0].rows.at(-1)!.cells.filter((c) => c.color === '#0000ff');
    expect(over.length).toBeGreaterThan(0);
    expect(pl.legend.flat().find((l) => l.label === '休假人數異常')?.swatch).toMatchObject({ charColor: '#0000ff' });
  });

  it('screen: the live preview has one normal and one abnormal day on 人數 and on 休假人數', () => {
    const g = gridTableHtml(sampleGrid());
    expect(g).toMatch(/<tr class="count">.*class="[^"]*short/s);
    expect(g).toMatch(/<td class="[^"]*">\d<\/td>/);
    const pl = preLeaveGridHtml(samplePreLeave(), 'early');
    const row = pl.match(/<tr class="pl-count"><th class="pl-name">休假人數.*?<\/tr>/s)?.[0] ?? '';
    expect(row.match(/pl-alert/g)?.length).toBeGreaterThanOrEqual(1);
    expect(row.match(/<td class="pl-cnt/g)!.length).toBeGreaterThan(row.match(/pl-alert/g)!.length);
    expect(row).toMatch(/pl-alert[^>]*>\d\+\d</);
  });
});
