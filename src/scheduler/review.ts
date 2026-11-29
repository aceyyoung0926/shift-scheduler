import { Board, ROLES, SHIFTS } from './board';
import { checkRoster } from './checker';
import { evaluate, scoringContext, softFlags } from './score';
import { dayTypeOf, RosterState } from './state';
import type { Assignment, Flag, Gap, SchedulerInput, Score, Violation } from './types';

/** Shifts below their minimum headcount for a role. */
export function gapsOf(input: SchedulerInput, board: Board): Gap[] {
  return board.state.dates.flatMap((date) =>
    SHIFTS.flatMap((shift) =>
      ROLES.map((role) => ({
        date,
        shift,
        role,
        missing: input.requirements[dayTypeOf(date)][shift][role].min - board.count(date, shift, role),
      })),
    ).filter((g) => g.missing > 0),
  );
}

export interface RosterReview {
  gaps: Gap[];
  flags: Flag[];
  score: Score;
  violations: Violation[];
}

/**
 * Everything the preview shows about a roster, however it was made (scheduler
 * run, manual edits, import): gaps, soft-rule flags and score, and hard-rule
 * violations. Assignments outside the period or for unknown staff are left to
 * the checker and ignored for counting.
 */
export function reviewRoster(input: SchedulerInput, assignments: Assignment[]): RosterReview {
  const state = new RosterState(input);
  const board = new Board(state);
  const inPeriod = new Set(state.dates);
  for (const a of assignments) {
    if (inPeriod.has(a.date) && state.staffById.has(a.staffId)) board.add(a);
  }
  const ctx = scoringContext(state);
  return {
    gaps: gapsOf(input, board),
    flags: softFlags(state, ctx.targets),
    score: evaluate(state, board, ctx),
    violations: checkRoster(input, assignments),
  };
}
