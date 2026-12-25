import { HIDDEN_FROM_COLLEAGUES, type ShownLeave } from '../src/app/shownLeave';

/** Runs `body` as if `kind` were listed in HIDDEN_FROM_COLLEAGUES (empty today). */
export function hiding(kind: ShownLeave, body: () => void): void {
  const hidden = HIDDEN_FROM_COLLEAGUES as Set<ShownLeave>;
  hidden.add(kind);
  try {
    body();
  } finally {
    hidden.delete(kind);
  }
}
