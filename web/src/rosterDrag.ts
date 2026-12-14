import type { PeriodGrid } from '../../src/app/getPeriodGrid';
import type { ShiftCode } from '../../src/domain/types';
import { canPickUp, checkDrop, dropTargets, type MoveSpec, type Slot } from './rosterMove';

/** Touch: hold this long to pick a shift up; moving earlier than that = ordinary scroll. */
export const LONG_PRESS_MS = 400;
const SLOP = 10; // px a finger may wander during the long press
const MOUSE_START = 5; // px before a mouse press becomes a drag

interface Options {
  root: HTMLElement;
  getGrid: () => PeriodGrid | null;
  /** Editing allowed right now (role, page idle). */
  enabled: () => boolean;
  onDrop: (m: MoveSpec) => void;
  onReject: (reason: string) => void;
}

const parse = (td: HTMLElement | null) => {
  if (!td?.dataset.cell) return null;
  const [shift, staffId, date] = td.dataset.cell.split('|');
  return { shift: shift as ShiftCode, staffId, date };
};

/**
 * Pointer-events drag controller for the roster grid (mouse: press and move;
 * touch: long press then move). Returns a detach function.
 */
export function attachRosterDrag(o: Options): () => void {
  let press: { id: number; x: number; y: number; staffId: string; from: Slot; touch: boolean; timer: number | null } | null = null;
  let drag: { staffId: string; from: Slot; ok: Set<string>; ghost: HTMLElement } | null = null;
  let swallowClick = false;

  const tdAt = (x: number, y: number) => document.elementFromPoint(x, y)?.closest<HTMLElement>('td[data-cell]') ?? null;

  const clearMarks = () => {
    document.body.classList.remove('dnd-active');
    for (const td of o.root.querySelectorAll('td.dnd-ok, td.dnd-no, td.dnd-src, td.dnd-over')) td.classList.remove('dnd-ok', 'dnd-no', 'dnd-src', 'dnd-over');
  };

  const end = () => {
    if (press?.timer) clearTimeout(press.timer);
    press = null;
    if (drag) {
      drag.ghost.remove();
      drag = null;
      clearMarks();
    }
  };

  const start = (x: number, y: number) => {
    const grid = o.getGrid();
    if (!press || !grid) return;
    const ok = dropTargets(grid, press.staffId, press.from);
    const ghost = document.createElement('div');
    ghost.className = 'dnd-ghost';
    ghost.textContent = o.root.querySelector<HTMLElement>(`td[data-cell="${press.from.shift}|${press.staffId}|${press.from.date}"]`)?.textContent || '●';
    document.body.append(ghost);
    drag = { staffId: press.staffId, from: press.from, ok, ghost };
    document.body.classList.add('dnd-active');
    for (const td of o.root.querySelectorAll<HTMLElement>('td[data-cell]')) {
      const c = parse(td)!;
      if (c.staffId === press.staffId && c.shift === press.from.shift && c.date === press.from.date) td.classList.add('dnd-src');
      else if (c.staffId === press.staffId && ok.has(`${c.shift}|${c.date}`)) td.classList.add('dnd-ok');
      else td.classList.add('dnd-no');
    }
    move(x, y);
    navigator.vibrate?.(20);
  };

  const move = (x: number, y: number) => {
    if (!drag) return;
    drag.ghost.style.transform = `translate(${x + 8}px, ${y + 8}px)`;
    for (const td of o.root.querySelectorAll('td.dnd-over')) td.classList.remove('dnd-over');
    tdAt(x, y)?.classList.add('dnd-over');
  };

  const onDown = (e: PointerEvent) => {
    if (drag || press || e.button > 0 || !o.enabled()) return;
    const td = (e.target as HTMLElement).closest<HTMLElement>('td[data-cell]');
    const c = parse(td);
    const grid = o.getGrid();
    if (!c || !grid || !canPickUp(grid, c.staffId, { date: c.date, shift: c.shift })) return;
    const touch = e.pointerType !== 'mouse';
    press = { id: e.pointerId, x: e.clientX, y: e.clientY, staffId: c.staffId, from: { date: c.date, shift: c.shift }, touch, timer: null };
    if (touch) press.timer = window.setTimeout(() => press && start(press.x, press.y), LONG_PRESS_MS);
  };

  const onMove = (e: PointerEvent) => {
    if (!press || e.pointerId !== press.id) return;
    if (drag) {
      move(e.clientX, e.clientY);
      return;
    }
    const dist = Math.hypot(e.clientX - press.x, e.clientY - press.y);
    if (press.touch) {
      if (dist > SLOP) end(); // the finger is scrolling
      else {
        press.x = e.clientX;
        press.y = e.clientY;
      }
    } else if (dist > MOUSE_START) start(e.clientX, e.clientY);
  };

  const onUp = (e: PointerEvent) => {
    if (!press || e.pointerId !== press.id) return;
    const d = drag;
    if (d) {
      swallowClick = true;
      setTimeout(() => (swallowClick = false), 0);
      const grid = o.getGrid();
      const c = parse(tdAt(e.clientX, e.clientY));
      end();
      if (!grid || !c) return; // dropped outside the grid: just cancel
      if (c.staffId !== d.staffId) {
        o.onReject('只能移到同一個人的格子');
        return;
      }
      const res = checkDrop(grid, d.staffId, d.from, { date: c.date, shift: c.shift });
      if (res.ok) o.onDrop({ staffId: d.staffId, from: d.from, to: res.to });
      else if (c.date !== d.from.date || c.shift !== d.from.shift) o.onReject(res.reason);
      return;
    }
    end();
  };

  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && drag) {
      swallowClick = true;
      setTimeout(() => (swallowClick = false), 0);
      end();
    }
  };
  // While dragging with a finger the page must not scroll.
  const onTouchMove = (e: TouchEvent) => {
    if (drag) e.preventDefault();
  };
  const onClickCapture = (e: Event) => {
    if (swallowClick) {
      e.stopPropagation();
      e.preventDefault();
    }
  };
  const onCtx = (e: Event) => {
    if (press?.touch || drag) e.preventDefault(); // long press must not open the browser menu
  };

  o.root.addEventListener('pointerdown', onDown);
  document.addEventListener('pointermove', onMove);
  document.addEventListener('pointerup', onUp);
  document.addEventListener('pointercancel', end);
  document.addEventListener('keydown', onKey);
  document.addEventListener('touchmove', onTouchMove, { passive: false });
  o.root.addEventListener('click', onClickCapture, true);
  o.root.addEventListener('contextmenu', onCtx);
  return () => {
    end();
    o.root.removeEventListener('pointerdown', onDown);
    document.removeEventListener('pointermove', onMove);
    document.removeEventListener('pointerup', onUp);
    document.removeEventListener('pointercancel', end);
    document.removeEventListener('keydown', onKey);
    document.removeEventListener('touchmove', onTouchMove);
    o.root.removeEventListener('click', onClickCapture, true);
    o.root.removeEventListener('contextmenu', onCtx);
  };
}
