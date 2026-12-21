import { describe, expect, it } from 'vitest';
import { adminLeaveTools } from '../web/src/adminLeavePage';
import { appearanceTools } from '../web/src/appearancePage';
import { batchTool } from '../web/src/formPrint';
import { leaveTools } from '../web/src/leavePage';
import { ownerAwayTools } from '../web/src/ownerAwayPage';
import { pageToolsHtml } from '../web/src/rosterTools';
import { csvTool } from '../web/src/yearStatsPage';

const labels = (b: { label: string }[]) => b.map((x) => x.label);

describe('pageToolsHtml', () => {
  it('renders title-bar buttons in the shared toolbar look, skipping empty entries', () => {
    const html = pageToolsHtml('測試', [{ attr: 'data-a', label: 'A' }, null, false, { attr: 'data-b', label: 'B', danger: true, disabled: true, title: 'tip' }]);
    expect(html).toContain('class="roster-tools"');
    expect(html).toContain('<button type="button" class="tool tool-act" data-a>A</button>');
    expect(html).toContain('class="tool tool-act danger" data-b title="tip" disabled>B</button>');
  });

  it('renders nothing when no button applies', () => {
    expect(pageToolsHtml('x', [null, false, undefined])).toBe('');
  });

  it('escapes labels', () => {
    expect(pageToolsHtml('x', [{ attr: 'data-a', label: '<b>' }])).toContain('&#60;b&#62;');
  });
});

describe('休假管理 title bar', () => {
  const base = { readOnly: false, hasPreLeave: true, pending: 2, picked: 0, cancelPicked: 0, proxyDays: 0, busy: false };

  it('starts with 預排休, then the pending batch (disabled until something is picked)', () => {
    const t = adminLeaveTools(base);
    expect(labels(t)).toEqual(['預排休', '全選待核准', '核准', '退回']);
    expect(t.find((b) => b.attr === 'data-approve')?.disabled).toBe(true);
    const picked = adminLeaveTools({ ...base, picked: 2 });
    expect(labels(picked)).toEqual(['預排休', '全選待核准', '核准 2', '退回 2']);
    expect(picked.find((b) => b.attr === 'data-reject')?.disabled).toBe(false);
  });

  it('adds 代取消 and 代登記 only while days are picked, and locks while busy', () => {
    const t = adminLeaveTools({ ...base, pending: 0, cancelPicked: 3, proxyDays: 2, busy: true });
    expect(labels(t)).toEqual(['預排休', '代取消 3 筆', '清除代登記', '代登記 2 天']);
    expect(t.filter((b) => b.disabled).map((b) => b.attr)).toEqual(['data-cancel-for', 'data-proxy-submit']);
  });

  it('店長 view-only mode keeps only 預排休', () => {
    expect(labels(adminLeaveTools({ ...base, readOnly: true, picked: 1, cancelPicked: 1, proxyDays: 1 }))).toEqual(['預排休']);
    expect(adminLeaveTools({ ...base, readOnly: true, hasPreLeave: false })).toEqual([]);
  });
});

describe('年度統計 CSV button', () => {
  it('管理者 gets the work CSV on 上班 and the payroll / attendance CSVs only as 主管', () => {
    expect(csvTool('work', { owner: false }, true)?.attr).toBe('data-csv="work"');
    expect(csvTool('leave', { owner: false }, true)).toBeNull();
    expect(csvTool('attendance', { owner: false }, true)).toBeNull();
    expect(csvTool('leave', { owner: true }, true)?.attr).toBe('data-csv="leave"');
    expect(csvTool('attendance', { owner: true }, true)?.attr).toBe('data-csv="attendance"');
  });

  it('colleagues get no download', () => {
    for (const tab of ['work', 'leave', 'attendance'] as const) expect(csvTool(tab, { owner: true }, false)).toBeNull();
  });
});

describe('出勤異常 / 請假單 batch print', () => {
  it('shows only when something was approved this month', () => {
    expect(batchTool(0)).toBeNull();
    expect(batchTool(3)).toEqual({ attr: 'data-print-batch', label: '批次列印本月已核准（3 張）' });
  });
});

describe('主管不在 title bar', () => {
  it('新增 on the list, 儲存 / 取消 while the form is open', () => {
    expect(labels(ownerAwayTools(false, false))).toEqual(['新增']);
    const t = ownerAwayTools(true, true);
    expect(labels(t)).toEqual(['儲存中…', '取消']);
    expect(t[0].disabled).toBe(true);
    expect(ownerAwayTools(true, false)[0].disabled).toBe(false);
  });
});

describe('顏色與格線設定 title bar', () => {
  it('disables 儲存 / 取消更動 until something changed and arms 還原預設 on the first tap', () => {
    const clean = appearanceTools({ busy: false, dirty: false, confirmReset: false });
    expect(labels(clean)).toEqual(['沒有更動', '還原預設', '取消更動']);
    expect(clean.map((b) => !!b.disabled)).toEqual([true, false, true]);
    const armed = appearanceTools({ busy: false, dirty: true, confirmReset: true });
    expect(labels(armed)).toEqual(['儲存', '再按一次：全部還原預設', '取消更動']);
    expect(armed[1].danger).toBe(true);
  });
});

describe('休假登記 title bar', () => {
  it('is empty until days are picked, then offers 清除 plus 登記 and / or 取消休假', () => {
    expect(leaveTools({ picked: 0, toCancel: 0, busy: false })).toEqual([]);
    expect(labels(leaveTools({ picked: 2, toCancel: 0, busy: false }))).toEqual(['清除', '登記']);
    expect(labels(leaveTools({ picked: 0, toCancel: 1, busy: false }))).toEqual(['清除', '取消休假']);
    expect(labels(leaveTools({ picked: 1, toCancel: 1, busy: true }))).toEqual(['清除', '處理中…', '處理中…']);
  });
});

describe('main action (shown left of the name)', () => {
  const primaryOf = (b: { label: string; primary?: boolean }[]) => b.filter((x) => x.primary).map((x) => x.label);
  const base = { readOnly: false, hasPreLeave: true, pending: 2, picked: 1, cancelPicked: 0, proxyDays: 0, busy: false };

  it('休假管理: 核准, or 代登記 while registering for someone; nothing when read only', () => {
    expect(primaryOf(adminLeaveTools(base))).toEqual(['核准 1']);
    expect(primaryOf(adminLeaveTools({ ...base, proxyDays: 2 }))).toEqual(['代登記 2 天']);
    expect(primaryOf(adminLeaveTools({ ...base, pending: 0 }))).toEqual([]);
    expect(primaryOf(adminLeaveTools({ ...base, readOnly: true }))).toEqual([]);
  });

  it('休假登記: 登記, or 取消休假 when only cancelling', () => {
    expect(primaryOf(leaveTools({ picked: 2, toCancel: 0, busy: false }))).toEqual(['登記']);
    expect(primaryOf(leaveTools({ picked: 2, toCancel: 1, busy: false }))).toEqual(['登記']);
    expect(primaryOf(leaveTools({ picked: 0, toCancel: 1, busy: false }))).toEqual(['取消休假']);
  });

  it('主管不在 / 顏色與格線設定: 新增 or 儲存', () => {
    expect(primaryOf(ownerAwayTools(false, false))).toEqual(['新增']);
    expect(primaryOf(ownerAwayTools(true, false))).toEqual(['儲存']);
    expect(primaryOf(appearanceTools({ busy: false, dirty: true, confirmReset: false }))).toEqual(['儲存']);
  });

  it('年度統計 CSV and 批次列印 are not main actions', () => {
    expect(csvTool('work', { owner: true }, true)?.primary).toBeFalsy();
    expect(batchTool(3)?.primary).toBeFalsy();
  });

  it('pageToolsHtml marks it with data-primary', () => {
    expect(pageToolsHtml('x', [{ attr: 'data-a', label: 'A', primary: true }, { attr: 'data-b', label: 'B' }])).toContain('data-a data-primary>A<');
    expect(pageToolsHtml('x', [{ attr: 'data-b', label: 'B' }])).not.toContain('data-primary');
  });
});
