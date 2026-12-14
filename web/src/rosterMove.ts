import type { GridCell, PeriodGrid } from '../../src/app/getPeriodGrid';
import type { ShiftCode } from '../../src/domain/types';

/**
 * Drag-and-drop shift move on the manager's roster grid: pure logic.
 * A move = "remove the person from (A, shift)" then "add them to (B, shift)",
 * i.e. exactly the two manual edits the edit bar already does, so audit,
 * 來源 marks and notifications behave as if the manager had clicked both.
 */

export interface Slot {
  date: string;
  shift: ShiftCode;
}

export interface MoveSpec {
  staffId: string;
  from: Slot;
  to: Slot;
}

/** One call of the existing edit API. */
export interface EditOp {
  date: string;
  shift: ShiftCode;
  from?: string;
  to?: string;
}

export type DropCheck = { ok: true; to: Slot } | { ok: false; reason: string };

const SHIFT_NAME: Record<ShiftCode, string> = { early: '早班', late: '晚班' };
const mmdd = (iso: string) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;

/** Only 店長 and 主管 may edit the roster by hand, so only they may drag. */
export function canDragRoster(viewer: { isAdmin: boolean; isOwner: boolean }): boolean {
  return viewer.isAdmin || viewer.isOwner;
}

const cellAt = (grid: PeriodGrid, shift: ShiftCode, staffId: string, date: string): GridCell | undefined => {
  const i = grid.dates.findIndex((d) => d.date === date);
  return i < 0 ? undefined : grid.shifts.find((s) => s.shift === shift)?.rows.find((r) => r.staffId === staffId)?.cells[i];
};

/** A cell may be picked up when it is an ordinary working shift (補班 is not moved by drag). */
export function canPickUp(grid: PeriodGrid, staffId: string, from: Slot): boolean {
  const c = cellAt(grid, from.shift, staffId, from.date);
  return c?.kind === 'on' && !c.makeup;
}

/**
 * Where does a drop on (date, row shift) land, and is it allowed?
 * - another day: the dragged shift type is kept, whichever of the person's two rows was hit;
 * - the same day on the other shift's row: the shift type changes (早 ⇄ 晚);
 * - the same day, same row: nothing to do.
 */
export function checkDrop(grid: PeriodGrid, staffId: string, from: Slot, drop: Slot): DropCheck {
  if (!canPickUp(grid, staffId, from)) return { ok: false, reason: '這格不能拖曳' };
  const to: Slot = drop.date === from.date ? drop : { date: drop.date, shift: from.shift };
  if (to.date === from.date && to.shift === from.shift) return { ok: false, reason: '已經在這一天了' };
  if (!grid.dates.some((d) => d.date === to.date)) return { ok: false, reason: '只能移到這一期內' };
  const here = cellAt(grid, to.shift, staffId, to.date);
  if (!here) return { ok: false, reason: '這個人不在這一班的名單上' };
  const other: ShiftCode = to.shift === 'early' ? 'late' : 'early';
  const there = cellAt(grid, other, staffId, to.date);
  if (here.kind === 'leave' || there?.kind === 'leave') return { ok: false, reason: '那天休假，不能移過去' };
  if (here.kind === 'on' || (to.date !== from.date && there?.kind === 'on')) return { ok: false, reason: '那天已經有班了' };
  return { ok: true, to };
}

/** Every cell (row shift|date) of the person where a drop would be accepted. */
export function dropTargets(grid: PeriodGrid, staffId: string, from: Slot): Set<string> {
  const out = new Set<string>();
  for (const s of grid.shifts) {
    for (const d of grid.dates) {
      if (checkDrop(grid, staffId, from, { date: d.date, shift: s.shift }).ok) out.add(`${s.shift}|${d.date}`);
    }
  }
  return out;
}

/** Remove at A first, then add at B (so the person is never on two slots of one day). */
export function moveOps(m: MoveSpec): EditOp[] {
  return [
    { date: m.from.date, shift: m.from.shift, from: m.staffId },
    { date: m.to.date, shift: m.to.shift, to: m.staffId },
  ];
}

/** Undo = the inverse move: remove at B, add back at A. */
export function undoOps(m: MoveSpec): EditOp[] {
  return moveOps({ staffId: m.staffId, from: m.to, to: m.from });
}

/** Re-adds the person on A when step 2 of a move failed after step 1 went through. */
export function rollbackOp(m: MoveSpec): EditOp {
  return { date: m.from.date, shift: m.from.shift, to: m.staffId };
}

const slotText = (s: Slot, withShift: boolean) => `${mmdd(s.date)}${withShift ? ` ${SHIFT_NAME[s.shift]}` : ''}`;

/** 「已把 李 的 18 移到 23」 (the shift is spelled out only when it changes). */
export function moveText(name: string, m: Pick<MoveSpec, 'from' | 'to'>): string {
  const changed = m.from.shift !== m.to.shift;
  return `已把 ${name} 的 ${slotText(m.from, true)} 移到 ${slotText(m.to, changed)}`;
}

export function mergeWarnings(lists: { message: string }[][]): string[] {
  return [...new Set(lists.flat().map((w) => w.message))];
}
