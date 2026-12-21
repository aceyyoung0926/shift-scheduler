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
    { staffId: 'a1', name: 'Ada', remaining: 2, auto: 2, adjust: 0, overridden: false, scheduled: 1, reserve: false, toFill: 1 },
    { staffId: 'a2', name: 'Bo', remaining: 1, auto: 2, adjust: -1, overridden: true, scheduled: 0, reserve: true, toFill: 0 },
  ],
  quotaWarning: null,
  ...over,
});

describe('年假 section of the 休假統計 page', () => {
  it('shows 姓名 | 自動 | 調整（＋／−） | 剩餘 | 已預排 | 本季保留 | 待補 as plain text for everyone but the 主管', () => {
    const html = annualSectionHtml(section());
    expect(html).toContain('<h2 class="stats-title">年假</h2>');
    for (const head of ['自動', '調整<br>（＋／−）', '剩餘<br>年假', '已預排', '本季', '待補']) expect(html).toContain(head);
    expect(html).not.toContain('<input');
    expect(html).toMatch(/Ada<\/th>\s*<td class="num">2<\/td>\s*<td class="num">0<\/td>\s*<td class="num"[^>]*>2<\/td>\s*<td class="num">1<\/td>\s*<td class="num"><\/td>\s*<td class="num sum">1<\/td>/);
    expect(html).toMatch(/Bo<\/th>\s*<td class="num">2<\/td>\s*<td class="num">-1<\/td>\s*<td class="num" title="自動 2 − 調整 1">1<\/td>/);
    expect(html).toMatch(/Bo[\s\S]*?<td class="num">是<\/td>\s*<td class="num sum">0<\/td>/);
    expect(html).toContain('調整＝主管填的加減天數');
  });

  it('gives the 主管 a signed adjustment box (not the 剩餘 itself) and a checkbox per person', () => {
    const html = annualSectionHtml(section({ canEdit: true }));
    expect(html).toMatch(/min="-31" max="31" step="1" value="0" data-annual-adjust="a1"/);
    expect(html).toMatch(/value="-1" data-annual-adjust="a2"/);
    expect(html).not.toContain('data-annual-days');
    expect(html).toMatch(/data-annual-reserve="a2" checked/);
    expect(html).not.toMatch(/data-annual-reserve="a1" checked/);
  });

  it('shows the warning about ignored AnnualQuota rows when there is one', () => {
    expect(annualSectionHtml(section())).not.toContain('annual-quota-warn');
    expect(annualSectionHtml(section({ quotaWarning: '舊列' }))).toContain('<p class="over-note annual-quota-warn" role="alert">⚠ 舊列</p>');
    expect(annualSectionHtml(section({ season: null, rows: [], quotaWarning: '舊列' }))).toContain('annual-quota-warn');
  });

  it('says so when the period is outside the 年假季', () => {
    const html = annualSectionHtml(section({ season: null, rows: [] }));
    expect(html).toContain('不在年假季內');
    expect(html).not.toContain('<table');
  });
});
