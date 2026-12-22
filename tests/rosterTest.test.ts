import { describe, expect, it } from 'vitest';
import { defaultRequirementRows, loadRequirements } from '../src/app/requirements';
import type { DraftView } from '../src/app/rosterAdmin';
import type { GridCell, PeriodGrid } from '../src/app/getPeriodGrid';
import { InMemoryRepository } from '../src/adapters/memory/InMemoryRepository';
import { testRoster, type Finding } from '../src/scheduler/testRoster';
import { collapseHeaderTools } from '../web/src/toolsMenu';
import { assignmentsOf, withPending } from '../web/src/rosterPending';
import { rosterToolsHtml, scheduleActionsHtml } from '../web/src/rosterTools';
import { findingAt, findingWhere, rosterTestHtml, testToolHtml } from '../web/src/rosterTest';

const START = '2027-01-11'; // a Monday
const dates = Array.from({ length: 7 }, (_, i) => `2027-01-${11 + i}`);
const on: GridCell = { kind: 'on' };
const off: GridCell = { kind: 'off' };
const row = (staffId: string, cells: GridCell[]) => ({ staffId, name: staffId.toUpperCase(), shortName: staffId, role: 'pharmacist' as const, isMe: false, cells: [...cells] });

/** p1 early Mon–Fri, p2 late Mon–Fri; one pharmacist a shift needed, target 5 a week. */
function draft(): DraftView {
  const five = [on, on, on, on, on, off, off];
  const grid = {
    period: { id: START, startDate: START, endDate: dates[6], status: 'scheduling' },
    periods: [],
    dates: dates.map((date, i) => ({ date, weekday: i, isToday: false, special: null })),
    shifts: [
      { shift: 'early', rows: [row('p1', five), row('p2', dates.map(() => off))], counts: [], mins: null, times: [] },
      { shift: 'late', rows: [row('p1', dates.map(() => off)), row('p2', five)], counts: [], mins: null, times: [] },
    ],
    stats: { weeks: [START], rows: [{ staffId: 'p1', name: 'P1', role: 'pharmacist', isMe: false }, { staffId: 'p2', name: 'P2', role: 'pharmacist', isMe: false }] },
  } as unknown as PeriodGrid;
  const staff = ['p1', 'p2'].map((id) => ({ id, name: id.toUpperCase(), shortName: id, role: 'pharmacist' as const, allowedShifts: ['early', 'late'] as ('early' | 'late')[], email: '', startDate: null, endDate: null }));
  const repo = new InMemoryRepository({
    staff: [], periods: [], roster: [],
    requirements: defaultRequirementRows().map((r) => ({ ...r, min: r.role === 'pharmacist' ? 1 : 0, ideal: r.role === 'pharmacist' ? 1 : 0 })),
  });
  const checkInput = {
    startDate: START, days: 7, staff, requirements: loadRequirements(repo), leaves: [], unavailability: [], history: [], specialDays: [], overtime: [],
    rules: { maxDaysPerWeek: 6, maxConsecutiveDays: 6, targetDaysPerWeek: 5 },
  };
  // The last 自動排班 explained nothing (everyone on target); weekend shifts are 缺口 from the start.
  return { grid, checkInput, savedWeekNotes: [], gaps: [], flags: [], violations: [], score: {}, staff: [], pendingLeaves: 0 } as unknown as DraftView;
}

const test = (v: DraftView) => testRoster(v.checkInput, assignmentsOf(v.grid), v.savedWeekNotes);

describe('測試排班 on the 排班 page', () => {
  it('checks the staged (unsaved) roster: a drag that breaks a rule shows up, and the week note says 手動調整', () => {
    const base = draft();
    expect(test(base).violations).toEqual([]);
    // Drag p1's Monday early to Monday late, where p2 already works → Monday early has no pharmacist.
    const staged = withPending(base, [{ staffId: 'p1', from: { date: dates[0], shift: 'early' }, to: { date: dates[5], shift: 'early' } }, { staffId: 'p2', from: { date: dates[0], shift: 'late' }, to: { date: dates[6], shift: 'late' } }], 'x');
    const t = test(staged);
    expect(t.gaps.map((g) => `${g.date}/${g.shift}`)).toContain(`${dates[0]}/early`);
    expect(staged.weekNotes).toEqual([]); // still 5 days each: nothing off target
    const moreDays = withPending(base, [{ staffId: 'p1', from: { date: dates[0], shift: 'early' }, to: { date: dates[0], shift: 'late' } }], 'x');
    expect(test(moreDays).violations.map((v) => v.rule)).toEqual([]);
    const fewer = withPending(base, [{ staffId: 'p1', from: { date: dates[4], shift: 'early' }, to: { date: dates[3], shift: 'late' } }], 'x');
    // p1 now works Thursday twice: a hard violation, and the week drops to 4 days: 手動調整.
    expect(test(fewer).violations.map((v) => v.rule)).toContain('twoShiftsInADay');
    expect(fewer.weekNotes.find((n) => n.staffId === 'p1')?.reason).toBe('手動調整');
  });

  it('renders three lists with jump keys, and says plainly when the check ran on unsaved changes', () => {
    const staged = withPending(draft(), [{ staffId: 'p1', from: { date: dates[4], shift: 'early' }, to: { date: dates[3], shift: 'late' } }], 'x');
    const t = test(staged);
    const html = rosterTestHtml(t, 1, '12/21（一）15:00');
    expect(html).toContain('違反規則（必須改）');
    expect(html).toContain('缺口（');
    expect(html).toContain('提醒（軟規則）');
    expect(html).toContain('這是用<strong>未儲存</strong>的班表檢查（1 項變更尚未儲存）');
    expect(html).toContain('建議：');
    const key = /data-jump="(violation:\d+)"/.exec(html)![1];
    expect(findingAt(t, key)).toBe(t.violations[0]);
    expect(findingAt(t, 'gap:99')).toBeNull();
    expect(rosterTestHtml(t, 0, 'x')).toContain('用目前已儲存的班表檢查');
  });

  it('splits the result into 藥師 / 助理 blocks (共同 only when it has something); jump keys index the whole list', () => {
    const f = (role: 'pharmacist' | 'assistant' | undefined, level: Finding['level'], rule: string): Finding => ({
      level, rule, ruleName: rule, date: dates[1], shift: 'early', role, message: `${role}-${rule}`, fix: '', at: { date: dates[1], shift: 'early' },
    });
    const t = {
      violations: [f('assistant', 'violation', 'onLeave'), f('pharmacist', 'violation', 'tooManyDaysInWeek')],
      gaps: [f('pharmacist', 'gap', 'gap')],
      reminders: [f('assistant', 'reminder', 'idealShortfall')],
    };
    const html = rosterTestHtml(t, 0, 'x');
    const block = (g: string) => new RegExp(`data-group="${g}"[\\s\\S]*?</section>`).exec(html)?.[0] ?? '';
    expect(block('pharmacist')).toContain('pharmacist-tooManyDaysInWeek');
    expect(block('pharmacist')).toContain('data-jump="violation:1"');
    expect(block('pharmacist')).toContain('data-jump="gap:0"');
    expect(block('pharmacist')).not.toContain('assistant-');
    expect(block('assistant')).toContain('data-jump="violation:0"');
    expect(block('assistant')).toContain('違反 1</span>・<span class="warn">缺口 0');
    expect(html).not.toContain('data-group="common"');
    const withCap = rosterTestHtml({ ...t, violations: [...t.violations, f(undefined, 'violation', 'lateOverCap')] }, 0, 'x');
    expect(withCap).toMatch(/data-group="common"[\s\S]*lateOverCap/);
  });

  it('shows 全部符合 when nothing is left', () => {
    expect(rosterTestHtml({ violations: [], gaps: [], reminders: [] }, 0, 'x')).toContain('✓ 全部符合');
    const r: Finding = { level: 'reminder', rule: 'lateThenEarly', ruleName: '晚班隔天接早班', date: dates[1], shift: 'early', staffId: 'p1', name: 'P1', message: 'm', fix: 'f', at: { date: dates[1], shift: 'early', staffId: 'p1' } };
    const html = rosterTestHtml({ violations: [], gaps: [], reminders: [r] }, 0, 'x');
    expect(html).toContain('✓ 全部符合');
    expect(html).toContain('另有 1 則提醒');
    expect(findingWhere(r)).toBe('1/12（二） 早班・P1');
  });

  it('the button sits in the title bar for 店長 and 主管; 自動排班 keeps the place left of the name', () => {
    const a = { canSchedule: true, published: false, hasRoster: true, busy: false, confirming: null, gaps: 0, violations: 0 } as const;
    const header = `<header>${rosterToolsHtml(true, testToolHtml(true, false) + scheduleActionsHtml(a))}<span class="who">主管</span></header>`;
    const collapsed = collapseHeaderTools(header);
    expect(collapsed).toMatch(/head-primary[^>]*data-auto[\s\S]*<span class="who"/);
    expect(collapsed).toMatch(/class="tool tool-act" data-test-roster/);
    expect(collapsed).not.toContain('menu-item');
    // 店長: no scheduling buttons, the test is still there.
    expect(rosterToolsHtml(true, testToolHtml(true, false) + scheduleActionsHtml({ ...a, canSchedule: false }))).toContain('data-test-roster');
    expect(testToolHtml(false, false)).toMatch(/disabled/);
  });
});
