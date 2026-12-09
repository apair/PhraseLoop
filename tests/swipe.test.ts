import { describe, expect, it } from 'vitest';
import { isSwipeRight, SWIPE_REVEAL_PX } from '../src/lib/swipe';

describe('swipe to reveal', () => {
  it('accepts a right swipe that passes the threshold', () => {
    expect(isSwipeRight(SWIPE_REVEAL_PX, 10)).toBe(true);
    expect(isSwipeRight(140, -20)).toBe(true);
  });

  it('ignores a short nudge, a left swipe, and a vertical scroll', () => {
    expect(isSwipeRight(SWIPE_REVEAL_PX - 1, 0)).toBe(false);
    expect(isSwipeRight(-120, 4)).toBe(false);
    expect(isSwipeRight(80, 90)).toBe(false);
  });
});