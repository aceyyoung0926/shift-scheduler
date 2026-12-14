import { describe, expect, it } from 'vitest';
import { LIMITS, NATURAL, TOUCH_LIMITS, fontForRow, pickColWidth, pickRowHeight, roomBelow } from '../web/src/fitGrid';

// A table of 30 rows: 24 body rows at h px plus 6 header-ish rows with a fixed extra height.
const tableHeight = (h: number) => 24 * h + 6 * (h + 6);

describe('fit roster grid to the window', () => {
  it('picks the tallest row height that fits', () => {
    const room = 780;
    const h = pickRowHeight(room, tableHeight)!;
    expect(tableHeight(h)).toBeLessThanOrEqual(room);
    expect(tableHeight(h + 1)).toBeGreaterThan(room);
  });

  it('grows no taller than the maximum when there is spare room', () => {
    expect(pickRowHeight(5000, tableHeight)).toBe(LIMITS.maxRow);
  });

  it('gives up (natural size, page scrolls) when even the smallest row does not fit', () => {
    expect(pickRowHeight(300, tableHeight)).toBeNull();
    // Touch screens keep bigger tap targets, so they give up sooner.
    const room = tableHeight(LIMITS.minRow);
    expect(pickRowHeight(room, tableHeight)).toBe(LIMITS.minRow);
    expect(pickRowHeight(room, tableHeight, TOUCH_LIMITS)).toBeNull();
  });

  it('fits 1536x864: 30 rows between the title bar and the bottom edge stay legible', () => {
    const room = roomBelow(864, 56 + 12);
    const h = pickRowHeight(room, tableHeight);
    expect(h).not.toBeNull();
    expect(h!).toBeGreaterThanOrEqual(LIMITS.minRow);
    expect(fontForRow(h!)).toBeGreaterThanOrEqual(11);
  });

  it('shrinks date columns only when the natural width does not fit', () => {
    // 42 days: natural 64 + 42 * 34 = 1492.
    expect(pickColWidth(1920 - 24, 42)).toBeNull();
    expect(pickColWidth(1500, 42)).toBeNull();
    expect(pickColWidth(1400, 42)).toBe(31);
    expect(pickColWidth(1536 - 24 - 15, 42)).toBeNull(); // 1536 wide: the natural width just fits
    expect(pickColWidth(1480, 42)).toBe(33); // a little narrower: 1 px tighter
    expect(pickColWidth(900, 42)).toBe(LIMITS.minCol); // too narrow: floor, then it scrolls sideways
    expect(pickColWidth(1000, 0)).toBeNull();
  });

  it('keeps the natural text size at the natural row and never goes below 11 px', () => {
    expect(fontForRow(NATURAL.row)).toBe(NATURAL.font);
    expect(fontForRow(30)).toBe(NATURAL.font);
    expect(fontForRow(19)).toBe(11);
    expect(fontForRow(10)).toBe(11);
  });

  it('never returns a negative room', () => {
    expect(roomBelow(300, 900)).toBe(0);
  });
});
