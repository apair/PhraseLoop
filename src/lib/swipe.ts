/** Horizontal travel, in pixels, that reveals the answer. */
export const SWIPE_REVEAL_PX = 72;

/**
 * A right swipe reveals the answer. The gesture must travel farther
 * sideways than up or down, so a vertical scroll stays a scroll.
 */
export function isSwipeRight(dx: number, dy: number, threshold = SWIPE_REVEAL_PX): boolean {
  return dx >= threshold && Math.abs(dx) > Math.abs(dy);
}
