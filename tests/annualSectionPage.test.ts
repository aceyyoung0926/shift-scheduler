import { describe, expect, it } from 'vitest';
import type { AnnualSection } from '../src/app/annualLeave';
import { annualSectionHtml } from '../web/src/yearStatsPage';

const section = (over: Partial<AnnualSection> = {}): AnnualSection => ({
  periodId: '2027-01-11',
  startDate: '2027-01-11',
  endDate: '2027-02-21',
  season: { chuyi: '2027-02-06', startDate: '2026-12-26', endDate: '2027-03-20', countStartDate: '2026-11-30' },
  perSeason: 2,
  canEdit: false,
  published: false,
  rows: [
    { staffId: 'a1', name: 'Ada', remaining: 2, overridden: false, scheduled: 1, reserve: false, toFill: 1 },
    { staffId: 'a2', name: 'Bo', remaining: 1, overridden: true, scheduled: 0, reserve: true, toFill: 0 },
  ],
  ...over,
});

describe('年假 section of the 休假統計 page', () => {
  it('shows 姓名 | 剩餘年假天數 | 已預排年假 | 本季保留 | 待補天數 as plain text for everyone but the 主管', () => {
    const html = annualSectionHtml(section());
    expect(html).toContain('<h2 class="stats-title">年假</h2>');
    for (const head of ['剩餘年假', '已預排', '本季', '待補']) expect(html).toContain(head);
    expect(html).not.toContain('<input');
    expect(html).toMatch(/Ada[\s\S]*?<td class="num">2<\/td>\s*<td class="num">1<\/td>\s*<td class="num"><\/td>\s*<td class="num sum">1<\/td>/);
    expect(html).toMatch(/Bo[\s\S]*?<td class="num">是<\/td>\s*<td class="num sum">0<\/td>/);
  });

  it('gives the 主管 a number box and a checkbox per person', () => {
    const html = annualSectionHtml(section({ canEdit: true }));
    expect(html).toContain('data-annual-days="a1"');
    expect(html).toMatch(/data-annual-reserve="a2" checked/);
    expect(html).not.toMatch(/data-annual-reserve="a1" checked/);
  });

  it('says so when the period is outside the 年假季', () => {
    const html = annualSectionHtml(section({ season: null, rows: [] }));
    expect(html).toContain('不在年假季內');
    expect(html).not.toContain('<table');
  });
});
