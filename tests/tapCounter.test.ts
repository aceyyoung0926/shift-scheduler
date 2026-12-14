import { describe, expect, it } from 'vitest';
import { createTapCounter, secretTapAction } from '../web/src/tapCounter';

function setup() {
  let t = 1_000;
  let fired = 0;
  const c = createTapCounter(() => fired++, () => t);
  const tapEvery = (n: number, gap: number) => {
    for (let i = 0; i < n; i++) {
      t += gap;
      c.tap();
    }
  };
  return { c, tapEvery, wait: (ms: number) => (t += ms), fired: () => fired };
}

describe('tap counter', () => {
  it('fires on the 10th quick tap, not before', () => {
    const s = setup();
    s.tapEvery(9, 200);
    expect(s.fired()).toBe(0);
    s.tapEvery(1, 200);
    expect(s.fired()).toBe(1);
  });

  it('starts over after firing', () => {
    const s = setup();
    s.tapEvery(10, 100);
    s.tapEvery(9, 100);
    expect(s.fired()).toBe(1);
    s.tapEvery(1, 100);
    expect(s.fired()).toBe(2);
  });

  it('resets when more than 3 seconds pass between taps', () => {
    const s = setup();
    s.tapEvery(9, 200);
    s.wait(3001);
    s.tapEvery(1, 0);
    expect(s.fired()).toBe(0);
    s.tapEvery(9, 200);
    expect(s.fired()).toBe(1);
  });

  it('keeps counting when the gap is exactly 3 seconds', () => {
    const s = setup();
    s.tapEvery(10, 3000);
    expect(s.fired()).toBe(1);
  });
});

describe('secretTapAction', () => {
  it('opens the picker for the real 主管', () => {
    expect(secretTapAction(true, false)).toBe('open-picker');
  });
  it('returns to the real identity while acting', () => {
    expect(secretTapAction(true, true)).toBe('stop-acting');
  });
  it('does nothing for anyone else', () => {
    expect(secretTapAction(false, false)).toBeNull();
    expect(secretTapAction(false, true)).toBeNull();
  });
});
