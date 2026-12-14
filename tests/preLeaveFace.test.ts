import { describe, expect, it } from 'vitest';
import type { PreLeaveCell } from '../src/app/preLeave';
import { cellFace, markOf, markRefusal, optimistic, overtimeMark, overtimeRefusal, parseGridMode } from '../web/src/preLeaveFace';

const leave: PreLeaveCell = { kind: 'leave', id: 'l1', type: 'designated', status: 'approved' };
const onlyLate: PreLeaveCell = { kind: 'only', shift: 'late' };
const onlyEarly: PreLeaveCell = { kind: 'only', shift: 'early' };
const otEarly: PreLeaveCell = { kind: 'overtime', id: 'o1', shift: 'early' };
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
    expect(cellFace(otEarly, 'early').text).toBe('加');
    expect(cellFace(otEarly, 'late').text).toBe('');
  });
  it('marks round-trip', () => {
    for (const c of [leave, onlyLate, onlyEarly, otEarly]) expect(markOf(optimistic(markOf(c)))).toBe(markOf(c));
    expect(markOf(null)).toBe('');
    expect(optimistic('')).toBeNull();
  });
  it('overtime is chosen for the shift of the grid, on overtime days, for people who can work it', () => {
    expect(overtimeMark('early')).toBe('overtimeEarly');
    expect(overtimeMark('late')).toBe('overtimeLate');
    expect(overtimeRefusal(both, plain, 'late')).toMatch(/不是加班日/);
    expect(overtimeRefusal(earlyOnlyPerson, otDay, 'late')).toMatch(/不能上晚班/);
    expect(overtimeRefusal(earlyOnlyPerson, otDay, 'early')).toBe('');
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
