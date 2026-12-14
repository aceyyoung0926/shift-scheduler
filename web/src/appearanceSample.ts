import type { GridCell, GridRow, PeriodGrid } from '../../src/app/getPeriodGrid';
import type { PreLeaveCell, PreLeaveOvertime, PreLeavePerson, PreLeaveView } from '../../src/app/preLeave';
import { datesFrom, weekdayIndex } from '../../src/domain/dates';
import type { LeaveType, Role } from '../../src/domain/types';

// A small made-up period (fake names) for the 顏色與格線設定 preview. It is fed to the very same
// renderers as the real pages (gridTableHtml, preLeaveGridHtml, legendHtml), so the preview cannot drift.

const START = '2027-01-25'; // a Monday; the 14 days run 1/25–2/7, so the header crosses a month boundary (1/31 → 2/1)
const DAYS = 14;
const PEOPLE: { id: string; name: string; short: string; role: Role }[] = [
  { id: 's1', name: '藥師甲', short: '甲', role: 'pharmacist' },
  { id: 's2', name: '藥師乙', short: '乙', role: 'pharmacist' },
  { id: 's3', name: '助理丙', short: '丙', role: 'assistant' },
  { id: 's4', name: '助理丁', short: '丁', role: 'assistant' },
  { id: 's5', name: '助理戊', short: '戊', role: 'assistant' },
];

const dates = datesFrom(START, DAYS);

/** One row of leave / blocked marks per person: [personIndex][dayIndex]. */
const MARKS: Record<number, Record<number, LeaveType | 'unknown' | 'x' | 'only-early' | 'only-late'>> = {
  0: { 2: 'designated', 3: 'designated', 5: 'designated', 9: 'special' }, // day 5 + 藥師乙 off too = an abnormal 休假人數
  1: { 5: 'annual', 6: 'annual', 10: 'designated' },
  2: { 1: 'unknown', 4: 'designated', 7: 'special', 11: 'x' },
  3: { 0: 'x', 8: 'designated', 12: 'annual' },
  4: { 3: 'only-early', 6: 'special', 9: 'only-late', 13: 'designated' },
};

function gridCell(pi: number, di: number, shift: 'early' | 'late'): GridCell {
  const m = MARKS[pi]?.[di];
  if (m === 'unknown') return { kind: 'leave', leaveType: null };
  if (m === 'designated' || m === 'special' || m === 'annual') return { kind: 'leave', leaveType: m };
  if (m === 'x') return { kind: 'unavailable' };
  if (m === 'only-early') return shift === 'late' ? { kind: 'unavailable' } : { kind: 'on' };
  if (m === 'only-late') return shift === 'early' ? { kind: 'unavailable' } : { kind: 'on' };
  // Everyone alternates early / late by day so both tables look lived in.
  return (pi + di) % 2 === (shift === 'early' ? 0 : 1) ? { kind: 'on' } : { kind: 'off' };
}

export function sampleGrid(): PeriodGrid {
  const shifts = (['early', 'late'] as const).map((shift) => {
    const rows: GridRow[] = PEOPLE.map((p, pi) => ({
      staffId: p.id,
      name: p.name,
      shortName: p.short,
      role: p.role,
      isMe: false,
      cells: dates.map((_, di) => gridCell(pi, di, shift)),
    }));
    const counts = dates.map((_, di) => ({
      pharmacist: rows.filter((r) => r.role === 'pharmacist' && r.cells[di].kind === 'on').length,
      assistant: rows.filter((r) => r.role === 'assistant' && r.cells[di].kind === 'on').length,
    }));
    return { shift, rows, counts, mins: null, times: [] as string[] };
  });
  return {
    period: { id: START, startDate: START, endDate: dates[dates.length - 1] },
    periods: [],
    dates: dates.map((date, i) => ({ date, weekday: weekdayIndex(date), isToday: i === 3, special: null })),
    shifts,
    stats: { weeks: [], rows: [] },
  };
}

export function samplePreLeave(): PreLeaveView {
  const people: PreLeavePerson[] = PEOPLE.map((p, pi) => {
    const cells: (PreLeaveCell | null)[] = dates.map((_, di) => {
      const m = MARKS[pi]?.[di];
      if (m === 'designated' || m === 'special' || m === 'annual') return { kind: 'leave', id: `l${pi}${di}`, type: m, status: 'approved' };
      if (m === 'unknown') return { kind: 'leave', id: `l${pi}${di}`, type: 'designated', status: 'pending' }; // a pending own leave (dashed outline)
      if (m === 'x') return { kind: 'blocked' };
      if (m === 'only-early') return { kind: 'only', shift: 'early' };
      if (m === 'only-late') return { kind: 'only', shift: 'late' };
      return null;
    });
    const overtime: (PreLeaveOvertime | null)[] = dates.map((_, di) => (pi === 4 && di === 11 ? { early: 'o1', late: null } : null));
    return { staffId: p.id, name: p.name, shortName: p.short, role: p.role, allowedShifts: ['early', 'late'], cells, overtime, annual: { remaining: 2, isDefault: true, manual: cells.filter((c) => c?.kind === 'leave' && c.type === 'annual').length, auto: 0, toPlace: 0, over: false } };
  });
  return {
    window: { periodId: START, startDate: START, endDate: dates[dates.length - 1], opensAt: 0, closesAt: 0, publishesAt: 0, state: 'open' },
    published: false,
    windows: [],
    dates: dates.map((date, i) => ({
      date,
      weekday: weekdayIndex(date),
      special: i === 11 ? { kind: 'overtime' as const, note: '' } : null,
      overtimeQuota: i === 11 ? 3 : 0,
    })),
    people,
    caps: { pharmacist: dates.map(() => 1), assistant: dates.map(() => 2) },
    designatedCap: 6,
    lateCap: 4,
    annualDefault: 2,
    canSetAnnual: false,
  };
}
