import { netMoves, changeOps } from './rosterPending';
import type { MoveSpec } from './rosterMove';
import type { ChangeOp } from '../../src/app/rosterAdmin';

/**
 * The staged drag-and-drop moves of the 排班 page and the "save or discard
 * first?" guard in front of anything that would leave or replace the roster.
 * No DOM here, so the rules (step-wise undo, net count, guard) are testable.
 */
export function createPendingStack() {
  let moves: MoveSpec[] = [];
  let guard: (() => void) | null = null;
  return {
    /** The raw drops, oldest first. */
    get moves(): readonly MoveSpec[] {
      return moves;
    },
    /** Net number of changed shifts (what 儲存（N 項變更） shows). */
    count: () => netMoves(moves).length,
    /** The batch to save. */
    ops: (): ChangeOp[] => changeOps(moves),
    push(m: MoveSpec) {
      moves = [...moves, m];
    },
    /** 復原: takes the last drop off; false when there was nothing. */
    undo(): boolean {
      if (!moves.length) return false;
      moves = moves.slice(0, -1);
      return true;
    },
    clear() {
      moves = [];
    },
    /** Runs `go` now when nothing is staged; otherwise parks it until `resolve` / `cancel`. Returns whether it ran. */
    ask(go: () => void): boolean {
      if (!netMoves(moves).length) {
        go();
        return true;
      }
      guard = go;
      return false;
    },
    get asking(): boolean {
      return guard !== null;
    },
    /** The manager chose: the parked action continues (after 儲存 succeeded or after 放棄). */
    resolve(discard: boolean) {
      const go = guard;
      guard = null;
      if (discard) moves = [];
      go?.();
    },
    cancel() {
      guard = null;
    },
    /** Leaving the page / closing the tab loses staged changes: the browser should ask. */
    shouldWarnOnUnload: () => netMoves(moves).length > 0,
  };
}
export type PendingStack = ReturnType<typeof createPendingStack>;
