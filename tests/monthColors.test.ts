import { afterEach, describe, expect, it } from 'vitest';
import { contrastRatio, monthParity, pickInk, sanitizeAppearance } from '../src/domain/appearance';
import { gridTableHtml } from '../web/src/grid';
import { sampleGrid, samplePreLeave } from '../web/src/appearanceSample';
import { LEAVE_DEFAULTS, appearanceDiff, applyAppearance, leavePaletteCss, mergeAppearance, monthFill, monthHead } from '../web/src/leavePalette';
import { preLeaveGridHtml } from '../web/src/preLeavePage';
import { buildRosterSheet } from '../web/src/printSheet';

afterEach(() => applyAppearance(null));

describe('單月 / 雙月 date header colours', () => {
  it('parity: odd months 1,3,5,7,9,11; even months 2,4,…,12', () => {
    for (const m of [1, 3, 5, 7, 9, 11]) expect(monthParity(`2027-${String(m).padStart(2, '0')}-15`)).toBe('odd');
    for (const m of [2, 4, 6, 8, 10, 12]) expect(monthParity(`2027-${String(m).padStart(2, '0')}-15`)).toBe('even');
  });

  it('defaults: blue odd, orange even, with readable auto ink in both themes', () => {
    expect(LEAVE_DEFAULTS.months.odd.fill).toBe('#4584d3');
    expect(LEAVE_DEFAULTS.months.even.fill).toBe('#f5c040');
    for (const m of ['odd', 'even'] as const) for (const t of ['light', 'dark'] as const) {
      const { fill, ink } = monthHead(m, t);
      expect(ink).toBe(pickInk(fill));
      expect(contrastRatio(fill, ink)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('validates #rrggbb, drops unknown months, and an old row without months still reads', () => {
    expect(sanitizeAppearance({ months: { odd: { fill: '#ABCDEF', darkFill: null } } }).patch.months).toEqual({ odd: { fill: '#abcdef', darkFill: null } });
    expect(sanitizeAppearance({ months: { even: { fill: 'orange' } } }).errors.length).toBe(1);
    expect(sanitizeAppearance({ months: { even: { darkFill: 'x' } } }).errors.length).toBe(1);
    expect(sanitizeAppearance({ months: 3 }).errors.length).toBe(1);
    expect(sanitizeAppearance({ months: { june: { fill: '#000000' } } }).patch.months).toEqual({});
    const old = sanitizeAppearance({ kinds: { annual: { hatch: 'none' } }, grid: { spacing: 'small' } });
    expect(old.errors).toEqual([]);
    expect(old.patch.months).toBeUndefined();
    expect(mergeAppearance(old.patch).months).toEqual(LEAVE_DEFAULTS.months);
  });

  it('diff / merge / dark twin', () => {
    const a = mergeAppearance({ months: { even: { fill: '#336699' } } });
    expect(appearanceDiff(a)).toEqual({ months: { even: { fill: '#336699' } } });
    expect(appearanceDiff(mergeAppearance(null))).toEqual({});
    const auto = mergeAppearance({ months: { odd: { darkFill: null } } });
    expect(monthFill(auto, 'odd', 'dark')).not.toBe(auto.months.odd.fill);
  });

  it('css carries both colours and inks, light and dark', () => {
    applyAppearance({ months: { odd: { fill: '#112233' } } });
    const css = leavePaletteCss();
    expect(css).toContain('--mo-odd:#112233;--mo-ink-odd:#ffffff');
    expect(css).toContain('--mo-even:#f5c040;--mo-ink-even:#111111');
    expect(css).toContain('th.mo-odd');
  });

  it('every date header: 預排休 (both shifts) and six-week grid carry the parity class across a month boundary', () => {
    const pl = preLeaveGridHtml(samplePreLeave(), 'early');
    const g = gridTableHtml(sampleGrid());
    for (const html of [pl, g]) {
      expect(html).toContain('mo-odd');
      expect(html).toContain('mo-even');
    }
    expect(preLeaveGridHtml(samplePreLeave(), 'late')).toContain('mo-even');
    // the sample header spans 1/31 → 2/1
    const dates = sampleGrid().dates.map((d) => d.date);
    expect(dates).toContain('2027-01-31');
    expect(dates).toContain('2027-02-01');
    // weekend markers keep their class
    expect(g).toMatch(/class="we[^"]*mo-/);
  });

  it('print / exported image header uses the month fill, ink and a weekend underline', () => {
    applyAppearance({ months: { odd: { fill: '#112233' } } });
    const sheet = buildRosterSheet(sampleGrid(), { draft: false, printedAt: 'x' } as never);
    const head = sheet.tables[0].rows[1].cells.slice(1);
    const dates = sampleGrid().dates;
    head.forEach((c, i) => {
      const odd = monthParity(dates[i].date) === 'odd';
      expect(c.fill).toBe(odd ? '#112233' : '#f5c040');
      expect(c.color).toBe(odd ? '#ffffff' : '#111111');
      expect(!!c.underline).toBe(dates[i].weekday >= 5);
    });
  });
});
