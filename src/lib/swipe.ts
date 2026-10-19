/** Edge-swipe-back gesture decision (pure). The gesture starts within `edge` px of the left screen edge. */
export interface Pt { x: number; y: number }

export function isEdgeSwipeBack(start: Pt, end: Pt, opts: { edge?: number; minDx?: number } = {}): boolean {
  const edge = opts.edge ?? 20, minDx = opts.minDx ?? 70;
  const dx = end.x - start.x, dy = end.y - start.y;
  return start.x <= edge && dx >= minDx && Math.abs(dy) <= dx * 0.6;
}
