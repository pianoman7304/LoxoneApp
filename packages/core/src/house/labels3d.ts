/**
 * Overlap culling for the 3D room labels and badges (P0-7a): labels are DOM chips of a FIXED screen size, so which ones fit
 * is decided per frame from their projected positions. Larger rooms win; rooms whose projected floor is smaller than
 * 900 px2 get no label (the room list and the 2D plan carry them). Pure.
 */
export interface LabelCandidate {
  id: string;
  /** projected anchor, px */
  x: number;
  y: number;
  /** projected floor area, px2 */
  area: number;
  /** chip size, px, per variant tried in order (full chip, then compact) */
  variants: { key: string; w: number; h: number }[];
  /** something needs attention: wins over size */
  urgent?: boolean;
  /** P1-3: 3 alert, 2 data (a badge), 1 mapped name only, 0 unmapped. Higher wins an overlap before size is compared; unmapped chips disappear first. */
  priority?: number;
}

export interface Placed { id: string; key: string; x: number; y: number; w: number; h: number }

export const MIN_LABEL_AREA_PX2 = 900;
const GAP = 3;

const hit = (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }) =>
  Math.abs(a.x - b.x) * 2 < a.w + b.w + GAP && Math.abs(a.y - b.y) * 2 < a.h + b.h + GAP;

const rank = (i: LabelCandidate): number => (i.priority ?? 1) + (i.urgent ? 3 : 0);

export function layoutLabels(items: LabelCandidate[], viewport: { w: number; h: number }, opts: { minArea?: number } = {}): Placed[] {
  const min = opts.minArea ?? MIN_LABEL_AREA_PX2;
  const placed: Placed[] = [];
  const order = [...items].filter((i) => i.area >= min).sort((a, b) => rank(b) - rank(a) || b.area - a.area || a.id.localeCompare(b.id));
  for (const it of order) {
    for (const v of it.variants) {
      // keep the chip inside the canvas
      const x = Math.min(viewport.w - v.w / 2 - 4, Math.max(v.w / 2 + 4, it.x));
      const y = Math.min(viewport.h - v.h / 2 - 4, Math.max(v.h / 2 + 4, it.y));
      const r = { id: it.id, key: v.key, x, y, w: v.w, h: v.h };
      if (!placed.some((p) => hit(p, r))) { placed.push(r); break; }
    }
  }
  return placed;
}

/** Projected polygon area (shoelace), px2 */
export function screenArea(pts: { x: number; y: number }[]): number {
  let a = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) a += (pts[j].x + pts[i].x) * (pts[j].y - pts[i].y);
  return Math.abs(a) / 2;
}
