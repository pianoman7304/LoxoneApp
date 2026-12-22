/** Polygon geometry for the plan: picking, label anchors and fitting. Pure, in model metres (x, z). */
export type Pt = [number, number];

export function polygonArea(poly: Pt[]): number {
  let a = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) a += (poly[j][0] + poly[i][0]) * (poly[j][1] - poly[i][1]);
  return Math.abs(a) / 2;
}

export function pointInPolygon(p: Pt, poly: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function segDist(p: Pt, a: Pt, b: Pt): number {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

/** distance from p to the polygon outline */
export function distanceToEdge(p: Pt, poly: Pt[]): number {
  let d = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) d = Math.min(d, segDist(p, poly[j], poly[i]));
  return d;
}

/** signed distance: positive inside, negative outside */
export function signedDistance(p: Pt, poly: Pt[]): number {
  const d = distanceToEdge(p, poly);
  return pointInPolygon(p, poly) ? d : -d;
}

/**
 * The room under a tap: the smallest polygon that contains the point; otherwise the nearest polygon whose outline is
 * within `maxDist` (a finger is not a pixel). Replaces overlapping transparent strokes whose winner depended on draw order.
 */
export function pickPolygon(p: Pt, rooms: { id: string; polygon: Pt[] }[], maxDist: number): string | null {
  let best: { id: string; area: number } | null = null;
  for (const r of rooms) if (pointInPolygon(p, r.polygon)) { const area = polygonArea(r.polygon); if (!best || area < best.area) best = { id: r.id, area }; }
  if (best) return best.id;
  let near: { id: string; d: number } | null = null;
  for (const r of rooms) { const d = distanceToEdge(p, r.polygon); if (d <= maxDist && (!near || d < near.d)) near = { id: r.id, d }; }
  return near?.id ?? null;
}

export interface Bounds { minX: number; minZ: number; maxX: number; maxZ: number }
export function boundsOf(poly: Pt[]): Bounds {
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  for (const [x, z] of poly) { minX = Math.min(minX, x); minZ = Math.min(minZ, z); maxX = Math.max(maxX, x); maxZ = Math.max(maxZ, z); }
  return { minX, minZ, maxX, maxZ };
}

/**
 * Pole of inaccessibility (the point farthest from every edge) by cell refinement: a label anchored here sits inside
 * L-shaped rooms instead of on a wall at the centroid. `precision` in metres.
 */
export function poleOfInaccessibility(poly: Pt[], precision = 0.05): { x: number; y: number; r: number } {
  const b = boundsOf(poly);
  const w = b.maxX - b.minX, h = b.maxZ - b.minZ;
  const size = Math.min(w, h);
  if (size === 0) return { x: b.minX, y: b.minZ, r: 0 };
  const cell = (x: number, y: number, hh: number) => { const d = signedDistance([x, y], poly); return { x, y, h: hh, d, max: d + hh * Math.SQRT2 }; };
  let best = cell((b.minX + b.maxX) / 2, (b.minZ + b.maxZ) / 2, 0);
  const queue: ReturnType<typeof cell>[] = [];
  const half = size / 2;
  for (let x = b.minX; x < b.maxX; x += size) for (let y = b.minZ; y < b.maxZ; y += size) queue.push(cell(x + half, y + half, half));
  while (queue.length) {
    queue.sort((a, c) => c.max - a.max);
    const c = queue.shift()!;
    if (c.d > best.d) best = c;
    if (c.max - best.d <= precision) continue;
    const hh = c.h / 2;
    queue.push(cell(c.x - hh, c.y - hh, hh), cell(c.x + hh, c.y - hh, hh), cell(c.x - hh, c.y + hh, hh), cell(c.x + hh, c.y + hh, hh));
  }
  return { x: best.x, y: best.y, r: best.d };
}

/**
 * Width of the horizontal chord through (x, y) that is SYMMETRIC about x: twice the distance to the nearer chord end. A label is centred
 * on x, so the chord's length alone is not enough (an off-centre anchor pushed "Lüftung / Technik" through the wall on desktop, R3-14).
 */
export function horizontalChord(poly: Pt[], x: number, y: number): number {
  const xs: number[] = [];
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if (yi > y !== yj > y) xs.push(((xj - xi) * (y - yi)) / (yj - yi) + xi);
  }
  xs.sort((a, c) => a - c);
  for (let k = 0; k + 1 < xs.length; k += 2) if (x >= xs[k] && x <= xs[k + 1]) return 2 * Math.min(x - xs[k], xs[k + 1] - x);
  return 0;
}

export function verticalChord(poly: Pt[], x: number, y: number): number {
  return horizontalChord(poly.map(([px, py]) => [py, px] as Pt), y, x);
}
