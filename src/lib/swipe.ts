/** Horizontal travel, in pixels, that commits a swipe. */
export const SWIPE_COMMIT_PX = 72;

/** Same distance the question side uses to reveal more info. */
export const SWIPE_REVEAL_PX = SWIPE_COMMIT_PX;

/** How far the card follows a finger before it stops. */
export const SWIPE_DRAG_CAP_PX = 140;

/**
 * Ignore a gesture that starts this close to the screen edge, so it can
 * remain the browser or system back gesture.
 */
export const SWIPE_EDGE_PX = 24;

export type SwipeDirection = 'left' | 'right';

/**
 * A committed horizontal swipe. It must travel farther sideways than up or
 * down, so a vertical scroll stays a scroll.
 */
export function swipeDirection(
  dx: number,
  dy: number,
  threshold = SWIPE_COMMIT_PX,
): SwipeDirection | undefined {
  if (Math.abs(dx) < threshold || Math.abs(dx) <= Math.abs(dy)) return undefined;
  return dx > 0 ? 'right' : 'left';
}

/** A right swipe reveals more info on the question side. */
export function isSwipeRight(dx: number, dy: number, threshold = SWIPE_REVEAL_PX): boolean {
  return swipeDirection(dx, dy, threshold) === 'right';
}

/** How far to translate the card while the finger is down. Zero keeps a scroll. */
export function previewOffset(
  dx: number,
  dy: number,
  allowLeft: boolean,
  cap = SWIPE_DRAG_CAP_PX,
): number {
  if (Math.abs(dx) <= Math.abs(dy)) return 0;
  if (dx < 0 && !allowLeft) return 0;
  return Math.max(-cap, Math.min(cap, dx));
}

export function startsInEdge(x: number, viewportWidth: number, edge = SWIPE_EDGE_PX): boolean {
  return x < edge || x > viewportWidth - edge;
}
