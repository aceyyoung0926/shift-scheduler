/**
 * Hidden gesture counter: `taps` taps in a row, each within `gapMs` of the
 * previous one, fire once (then the count starts over). No visible feedback.
 * The clock is injected so tests never wait.
 */
export const SECRET_TAPS = 10;
export const SECRET_TAP_GAP_MS = 3000;

export function createTapCounter(
  onFire: () => void,
  now: () => number = Date.now,
  taps = SECRET_TAPS,
  gapMs = SECRET_TAP_GAP_MS,
): { tap: () => void; reset: () => void } {
  let count = 0;
  let last = 0;
  return {
    tap() {
      const t = now();
      count = count > 0 && t - last <= gapMs ? count + 1 : 1;
      last = t;
      if (count >= taps) {
        count = 0;
        onFire();
      }
    },
    reset() {
      count = 0;
    },
  };
}

/**
 * What 10 taps on the signed-in name do. Only the real account being the 主管
 * counts (the server re-checks every call); everyone else gets nothing.
 */
export function secretTapAction(realIsOwner: boolean, acting: boolean): 'open-picker' | 'stop-acting' | null {
  if (!realIsOwner) return null;
  return acting ? 'stop-acting' : 'open-picker';
}
