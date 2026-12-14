import { describe, expect, it } from 'vitest';
import type { PreLeaveCell, PreLeaveOvertime } from '../src/app/preLeave';
import { cellFace, closedReason, overtimeTaken, specialLabel, markOf, markRefusal, optimistic, optimisticOvertime, clearOvertimeMark, overtimeMark, overtimeRefusal, parseGridMode, toggleHighlight, rowLit, colLit, highlightAfterCellUse } from '../web/src/preLeaveFace';

const leave: PreLeaveCell = { kind: 'leave', id: 'l1', type: 'designated', status: 'approved' };
const onlyLate: PreLeaveCell = { kind: 'only', shift: 'late' };
const onlyEarly: PreLeaveCell = { kind: 'only', shift: 'early' };
const otEarly: PreLeaveOvertime = { early: 'o1', late: null };
const otBoth: PreLeaveOvertime = { early: 'o1', late: 'o2' };
const both = { name: 'A', allowedShifts: ['early', 'late'] as ('early' | 'late')[] };
const earlyOnlyPerson = { name: 'E', allowedShifts: ['early'] as ('early' | 'late')[] };
const plain = { special: null };
const otDay = { special: { kind: 'overtime' } };

describe('預排休 two-grid faces', () => {
  it('whole-day leave shows the same in both grids', () => {
    expect(cellFace(leave, 'early').text).toBe('休');
    expect(cellFace(leave, 'late').text).toBe('休');
    expect(cellFace({ ...leave, type: 'special' }, 'late').text).toBe('特');
  });
  it('only-late is × (不排) in the early grid and 晚 in the late grid; mirrored for only-early', () => {
    expect(cellFace(onlyLate, 'early')).toMatchObject({ text: '×', cls: 'pl-blocked' });
    expect(cellFace(onlyLate, 'late')).toMatchObject({ text: '晚', cls: 'pl-only pl-late' });
    expect(cellFace(onlyEarly, 'late')).toMatchObject({ text: '×', cls: 'pl-blocked' });
    expect(cellFace(onlyEarly, 'early')).toMatchObject({ text: '早', cls: 'pl-only pl-early' });
  });
  it('overtime shows only in the grid of its shift', () => {
    expect(cellFace(null, 'early', otEarly).text).toBe('加');
    expect(cellFace(null, 'late', otEarly).text).toBe('');
    // both shifts: each grid shows its own
    expect(cellFace(null, 'early', otBoth).text).toBe('加');
    expect(cellFace(null, 'late', otBoth).text).toBe('加');
    // over an only-one-shift mark the 加 wins in its grid, the other grid still shows the mark
    expect(cellFace(onlyEarly, 'early', otEarly).text).toBe('加');
    expect(cellFace(onlyEarly, 'early', otEarly).title).toContain('只上早班');
    expect(cellFace(onlyEarly, 'late', otEarly).text).toBe('×');
  });
  it('marks round-trip', () => {
    for (const c of [leave, onlyLate, onlyEarly]) expect(markOf(optimistic(markOf(c)))).toBe(markOf(c));
    expect(markOf(null)).toBe('');
    expect(optimistic('')).toBeNull();
  });
  it('overtime is chosen for the shift of the grid, on overtime days, whoever the person is', () => {
    expect(overtimeMark('early')).toBe('overtimeEarly');
    expect(overtimeMark('late')).toBe('overtimeLate');
    expect(overtimeRefusal(both, plain, 'late')).toMatch(/不是加班日/);
    expect(overtimeRefusal(earlyOnlyPerson, otDay, 'late')).toBe(''); // 可上班別 does not limit overtime
    expect(overtimeRefusal(earlyOnlyPerson, otDay, 'early')).toBe('');
    expect(overtimeRefusal(both, otDay, 'late', onlyEarly)).toBe(''); // nor does an only-one-shift mark
    expect(overtimeRefusal(both, otDay, 'late', leave)).toMatch(/不能並存/); // whole-day leave does
    expect(markRefusal(both, otDay, 'designated', null, otEarly)).toMatch(/不能並存/);
    expect(markRefusal(both, otDay, 'designated', null, null)).toBe('');
  });
  it('single-shift marks are refused for people who cannot do them', () => {
    expect(markRefusal(earlyOnlyPerson, plain, 'lateOnly')).toMatch(/不能上晚班/);
    expect(markRefusal(earlyOnlyPerson, plain, 'earlyOnly')).toMatch(/本來就只上早班/);
    expect(markRefusal(both, plain, 'lateOnly')).toBe('');
    expect(markRefusal(both, plain, 'overtimeLate')).toMatch(/不是加班日/);
  });
});

describe('parseGridMode', () => {
  it('keeps early / late and falls back to all', () => {
    expect(parseGridMode('early')).toBe('early');
    expect(parseGridMode('late')).toBe('late');
    expect(parseGridMode('all')).toBe('all');
    expect(parseGridMode(null)).toBe('all');
    expect(parseGridMode('junk')).toBe('all');
  });
});

describe('special days on the 預排休 grids', () => {
  const eve = { special: { kind: 'earlyOnly' as const, note: '除夕' } };
  it('closes only the late grid of an early-only day', () => {
    expect(closedReason(eve, 'late')).toContain('除夕只開早班');
    expect(closedReason(eve, 'early')).toBe('');
    expect(closedReason(otDay, 'late')).toBe('');
    expect(closedReason(plain, 'late')).toBe('');
  });
  it('refuses late marks and overtime in the late grid of an early-only day, early stays open', () => {
    expect(markRefusal(both, eve, 'lateOnly')).toContain('只開早班');
    expect(markRefusal(both, eve, 'overtimeLate')).toContain('只開早班');
    expect(markRefusal(both, eve, 'earlyOnly')).toBe('');
    expect(markRefusal(both, eve, 'designated')).toBe('');
    expect(overtimeRefusal(both, eve, 'late')).toContain('只開早班');
  });
  it('offers 加班 in both grids of an overtime day', () => {
    expect(overtimeRefusal(both, otDay, 'early')).toBe('');
    expect(overtimeRefusal(both, otDay, 'late')).toBe('');
    expect(markRefusal(both, otDay, 'overtimeLate')).toBe('');
  });
  it('labels special days for the header', () => {
    expect(specialLabel(eve)).toBe('除夕');
    expect(specialLabel({ special: { kind: 'earlyOnly', note: '' } })).toBe('只開早班');
    expect(specialLabel({ special: { kind: 'overtime', note: '初一' } })).toBe('初一');
    expect(specialLabel({ special: { kind: 'holiday', note: '' } })).toBe('國定假日');
    expect(specialLabel({ special: { kind: 'overtime', note: '春節初一' } })).toBe('初一');
    expect(specialLabel({ special: { kind: 'overtime', note: '春節初二' } })).toBe('初二');
    expect(specialLabel({ special: { kind: 'overtime', note: '初三' } })).toBe('初三');
    expect(specialLabel({ special: { kind: 'overtime', note: '春節加班' } })).toBe('加班日');
    expect(specialLabel({ special: { kind: 'holiday', note: '春節初一' } })).toBe('國定假日');
    expect(specialLabel({ special: { kind: 'earlyOnly', note: '除夕' } })).toBe('除夕');
    expect(specialLabel(plain)).toBe('');
  });
  it('counts overtime sign-ups per shift for the 1/3 display', () => {
    const people = [{ overtime: [otEarly] }, { overtime: [{ early: null, late: 'x' }] }, { overtime: [otBoth] }, { overtime: [null] }];
    expect(overtimeTaken(people, 0, 'early')).toBe(2);
    expect(overtimeTaken(people, 0, 'late')).toBe(2);
  });
  it('shows an overtime change before the server answers, one shift at a time', () => {
    expect(optimisticOvertime(null, 'overtimeLate')).toEqual({ early: null, late: 'pending' });
    expect(optimisticOvertime(otEarly, 'overtimeLate')).toEqual({ early: 'o1', late: 'pending' });
    expect(optimisticOvertime(otBoth, 'clearOvertimeEarly')).toEqual({ early: null, late: 'o2' });
    expect(optimisticOvertime(otEarly, 'clearOvertimeEarly')).toBeNull();
    expect(optimisticOvertime(otEarly, 'designated')).toBeUndefined();
    expect(clearOvertimeMark('late')).toBe('clearOvertimeLate');
  });
});

describe('header highlight', () => {
  it('picks a row or a column, clears on the same header, replaces on another', () => {
    const a = { kind: 'row', staffId: 's1' } as const;
    const d = { kind: 'col', date: '2027-02-06' } as const;
    expect(toggleHighlight(null, a)).toEqual(a);
    expect(toggleHighlight(a, a)).toBeNull();
    expect(toggleHighlight(a, { kind: 'row', staffId: 's2' })).toEqual({ kind: 'row', staffId: 's2' });
    expect(toggleHighlight(a, d)).toEqual(d);
    expect(toggleHighlight(d, d)).toBeNull();
    expect(toggleHighlight(d, { kind: 'col', date: '2027-02-07' })).toEqual({ kind: 'col', date: '2027-02-07' });
  });
  it('a cell used outside the lit row / column clears it; inside keeps it', () => {
    const row = { kind: 'row', staffId: 's1' } as const;
    const col = { kind: 'col', date: 'd1' } as const;
    expect(highlightAfterCellUse(row, 's1', 'd9')).toBe(row);
    expect(highlightAfterCellUse(row, 's2', 'd1')).toBeNull();
    expect(highlightAfterCellUse(col, 's9', 'd1')).toBe(col);
    expect(highlightAfterCellUse(col, 's1', 'd2')).toBeNull();
    expect(highlightAfterCellUse(null, 's1', 'd1')).toBeNull();
  });
  it('lights only the picked line', () => {
    expect(rowLit({ kind: 'row', staffId: 's1' }, 's1')).toBe(true);
    expect(rowLit({ kind: 'row', staffId: 's1' }, 's2')).toBe(false);
    expect(rowLit({ kind: 'col', date: 'x' }, 'x')).toBe(false);
    expect(colLit({ kind: 'col', date: 'x' }, 'x')).toBe(true);
    expect(colLit(null, 'x')).toBe(false);
  });
});
