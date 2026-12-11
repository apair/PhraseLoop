import { describe, expect, it } from 'vitest';
import {
  isSwipeRight,
  previewOffset,
  startsInEdge,
  SWIPE_COMMIT_PX,
  SWIPE_DRAG_CAP_PX,
  SWIPE_EDGE_PX,
  SWIPE_REVEAL_PX,
  swipeDirection,
} from '../src/lib/swipe';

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

describe('grading swipes', () => {
  it('maps a committed horizontal swipe to a direction', () => {
    expect(swipeDirection(-SWIPE_COMMIT_PX, 8)).toBe('left');
    expect(swipeDirection(SWIPE_COMMIT_PX, -8)).toBe('right');
  });

  it('rejects a short drag and a scroll that is more vertical than horizontal', () => {
    expect(swipeDirection(-(SWIPE_COMMIT_PX - 1), 0)).toBeUndefined();
    expect(swipeDirection(90, 90)).toBeUndefined();
    expect(swipeDirection(-40, 80)).toBeUndefined();
  });

  it('follows the finger on the answer and only follows right on the question', () => {
    expect(previewOffset(40, 5, false)).toBe(40);
    expect(previewOffset(-40, 5, false)).toBe(0);
    expect(previewOffset(-40, 5, true)).toBe(-40);
    expect(previewOffset(20, 30, true)).toBe(0);
    expect(previewOffset(SWIPE_DRAG_CAP_PX + 80, 0, true)).toBe(SWIPE_DRAG_CAP_PX);
    expect(previewOffset(-(SWIPE_DRAG_CAP_PX + 80), 0, true)).toBe(-SWIPE_DRAG_CAP_PX);
  });

  it('leaves the screen edge for the system back gesture', () => {
    expect(startsInEdge(SWIPE_EDGE_PX - 1, 390)).toBe(true);
    expect(startsInEdge(390 - SWIPE_EDGE_PX + 1, 390)).toBe(true);
    expect(startsInEdge(120, 390)).toBe(false);
  });
});
