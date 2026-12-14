import { describe, expect, it } from 'vitest';
import type { GridCell, PeriodGrid } from '../src/app/getPeriodGrid';
import { canDragRoster, canPickUp, checkDrop, dropTargets, mergeWarnings, moveOps, moveText, rollbackOp, undoOps } from '../web/src/rosterMove';

const dates = ['2027-01-18', '2027-01-19', '2027-01-20', '2027-01-21', '2027-01-22'];
const row = (staffId: string, cells: GridCell[]) => ({ staffId, name: staffId, shortName: staffId, role: 'pharmacist' as const, isMe: false, cells });
const off: GridCell = { kind: 'off' };
const on: GridCell = { kind: 'on' };
const leave: GridCell = { kind: 'leave', leaveType: 'designated' } as GridCell;

// Li: early on day0, leave day1, off day2, late on day3, unavailable-early day4.
const grid = {
  dates: dates.map((date) => ({ date, weekday: 0, isToday: false, special: null })),
  shifts: [
    { shift: 'early', rows: [row('li', [on, leave, off, off, { kind: 'unavailable' }]), row('wu', [off, off, off, off, off])] },
    { shift: 'late', rows: [row('li', [off, leave, off, on, off]), row('wu', [on, off, off, off, off])] },
  ],
} as unknown as PeriodGrid;

const A = { date: dates[0], shift: 'early' as const };

describe('roster drag move', () => {
  it('only 店長 and 主管 may drag', () => {
    expect(canDragRoster({ isAdmin: true, isOwner: false })).toBe(true);
    expect(canDragRoster({ isAdmin: true, isOwner: true })).toBe(true);
    expect(canDragRoster({ isAdmin: false, isOwner: false })).toBe(false);
  });

  it('picks up working cells only (not off, leave or 補班)', () => {
    expect(canPickUp(grid, 'li', A)).toBe(true);
    expect(canPickUp(grid, 'li', { date: dates[2], shift: 'early' })).toBe(false);
    expect(canPickUp(grid, 'li', { date: dates[1], shift: 'early' })).toBe(false);
    const makeup = { ...grid, shifts: [{ ...grid.shifts[0], rows: [row('li', [{ kind: 'on', makeup: true }, off, off, off, off])] }, grid.shifts[1]] } as unknown as PeriodGrid;
    expect(canPickUp(makeup, 'li', A)).toBe(false);
  });

  it('keeps the shift type when moving to another day', () => {
    const r = checkDrop(grid, 'li', A, { date: dates[2], shift: 'early' });
    expect(r).toEqual({ ok: true, to: { date: dates[2], shift: 'early' } });
    // dropped on the late row of another day: still 早班
    expect(checkDrop(grid, 'li', A, { date: dates[2], shift: 'late' })).toEqual({ ok: true, to: { date: dates[2], shift: 'early' } });
    // a late shift dragged keeps 晚班
    expect(checkDrop(grid, 'li', { date: dates[3], shift: 'late' }, { date: dates[2], shift: 'early' })).toEqual({ ok: true, to: { date: dates[2], shift: 'late' } });
  });

  it('refuses leave days, working days and the same cell', () => {
    expect(checkDrop(grid, 'li', A, { date: dates[1], shift: 'early' })).toMatchObject({ ok: false, reason: expect.stringContaining('休假') });
    expect(checkDrop(grid, 'li', A, { date: dates[3], shift: 'early' })).toMatchObject({ ok: false, reason: expect.stringContaining('已經有班') });
    expect(checkDrop(grid, 'li', A, A)).toMatchObject({ ok: false });
    expect(checkDrop(grid, 'li', A, { date: '2030-01-01', shift: 'early' })).toMatchObject({ ok: false });
  });

  it('same day, other shift row changes the shift type', () => {
    expect(checkDrop(grid, 'li', A, { date: dates[0], shift: 'late' })).toEqual({ ok: true, to: { date: dates[0], shift: 'late' } });
  });

  it('highlights exactly the valid targets', () => {
    // 1/19 leave and 1/21 (late shift already worked) are out; 不排此班 on 1/22 is still allowed (warns on the server).
    expect([...dropTargets(grid, 'li', A)].sort()).toEqual(
      ['early|2027-01-20', 'early|2027-01-22', 'late|2027-01-18', 'late|2027-01-20', 'late|2027-01-22'],
    );
  });

  it('move = remove at A then add at B; undo is the inverse', () => {
    const m = { staffId: 'li', from: A, to: { date: dates[2], shift: 'early' as const } };
    expect(moveOps(m)).toEqual([
      { date: dates[0], shift: 'early', from: 'li' },
      { date: dates[2], shift: 'early', to: 'li' },
    ]);
    expect(undoOps(m)).toEqual([
      { date: dates[2], shift: 'early', from: 'li' },
      { date: dates[0], shift: 'early', to: 'li' },
    ]);
    expect(rollbackOp(m)).toEqual({ date: dates[0], shift: 'early', to: 'li' });
  });

  it('texts and warnings', () => {
    const m = { from: A, to: { date: dates[2], shift: 'early' as const } };
    expect(moveText('李', m)).toBe('已把 李 的 1/18 早班 移到 1/20');
    expect(moveText('李', { from: A, to: { date: dates[0], shift: 'late' } })).toBe('已把 李 的 1/18 早班 移到 1/18 晚班');
    expect(mergeWarnings([[{ message: 'a' }], [{ message: 'a' }, { message: 'b' }]])).toEqual(['a', 'b']);
  });
});
