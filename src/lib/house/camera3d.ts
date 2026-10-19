/** Camera framing for the 3D house (P0-7d): fit the ROOM polygons of a level into the usable part of the canvas. Pure. */
export type V3 = [number, number, number];
export interface Rect { minX: number; maxX: number; minZ: number; maxZ: number }
export interface Insets { top: number; bottom: number; left: number; right: number }

export interface FitRequest {
  /** bounding box of the level's room polygons (model metres) */
  bbox: Rect;
  floorY: number;
  /** wall height above the floor, metres */
  height: number;
  viewport: { w: number; h: number };
  /** screen area covered by overlays (controls, legend): the house is centred in what is left */
  insets: Insets;
  fovDeg: number;
  elevationDeg?: number;
  /** viewing direction; omitted = chosen so that the long side of the plan runs left to right */
  azimuthDeg?: number;
  /** share of the usable width the rooms should span */
  widthFraction?: number;
}

export interface Fit { position: V3; target: V3; distance: number; azimuthDeg: number; /** px to shift the rendered image (setViewOffset) so the house sits in the usable area */ shift: { x: number; y: number } }

const rad = (d: number) => (d * Math.PI) / 180;
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: V3): V3 => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

export function orbit(target: V3, d: number, azDeg: number, elDeg: number): V3 {
  const az = rad(azDeg), el = rad(elDeg);
  return [target[0] + d * Math.sin(az) * Math.cos(el), target[1] + d * Math.sin(el), target[2] + d * Math.cos(az) * Math.cos(el)];
}

/** Screen position in px (origin top-left) of a world point seen from `pos` looking at `target` (vertical field of view `fovDeg`). Null behind the camera. */
export function projectPoint(p: V3, pos: V3, target: V3, fovDeg: number, w: number, h: number): { x: number; y: number } | null {
  const f = norm(sub(target, pos));
  const r = norm(cross(f, [0, 1, 0]));
  const u = cross(r, f);
  const v = sub(p, pos);
  const z = dot(v, f);
  if (z <= 0.01) return null;
  const k = 1 / Math.tan(rad(fovDeg) / 2);
  const ndcX = (dot(v, r) / z) * k / (w / h), ndcY = (dot(v, u) / z) * k;
  return { x: (ndcX * 0.5 + 0.5) * w, y: (-ndcY * 0.5 + 0.5) * h };
}

const corners = (b: Rect, y0: number, y1: number): V3[] => [b.minX, b.maxX].flatMap((x) => [b.minZ, b.maxZ].flatMap((z) => [y0, y1].map((y) => [x, y, z] as V3)));

export function fitLevel(q: FitRequest): Fit {
  const el = q.elevationDeg ?? 58;
  const bw = q.bbox.maxX - q.bbox.minX, bd = q.bbox.maxZ - q.bbox.minZ;
  const az = q.azimuthDeg ?? (bw >= bd ? 0 : 90);
  const { w, h } = q.viewport;
  const usableW = Math.max(1, w - q.insets.left - q.insets.right), usableH = Math.max(1, h - q.insets.top - q.insets.bottom);
  const frac = q.widthFraction ?? 0.8;
  const target: V3 = [(q.bbox.minX + q.bbox.maxX) / 2, q.floorY + q.height / 2, (q.bbox.minZ + q.bbox.maxZ) / 2];
  const cs = corners(q.bbox, q.floorY, q.floorY + q.height);
  const extent = (d: number) => {
    const pos = orbit(target, d, az, el);
    const pts = cs.map((c) => projectPoint(c, pos, target, q.fovDeg, w, h)).filter((p): p is { x: number; y: number } => !!p);
    if (pts.length < cs.length) return { w: Infinity, h: Infinity };
    const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
    return { w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
  };
  // the smallest distance at which the rooms fit the usable area (width fraction and height); the extent shrinks as d grows
  let lo = 2, hi = 600;
  for (let i = 0; i < 50; i++) {
    const mid = (lo + hi) / 2, e = extent(mid);
    if (e.w <= usableW * frac && e.h <= usableH * 0.96) hi = mid; else lo = mid;
  }
  return { position: orbit(target, hi, az, el), target, distance: hi, azimuthDeg: az, shift: { x: (q.insets.left - q.insets.right) / 2, y: (q.insets.top - q.insets.bottom) / 2 } };
}

/** Screen rectangle spanned by a level's room box for a given pose (the shift of `Fit` included): used by tests and the e2e check. */
export function projectedExtent(q: Pick<FitRequest, 'bbox' | 'floorY' | 'height' | 'viewport' | 'fovDeg'>, fit: Fit): { x0: number; x1: number; y0: number; y1: number } {
  const pts = corners(q.bbox, q.floorY, q.floorY + q.height).flatMap((c) => { const p = projectPoint(c, fit.position, fit.target, q.fovDeg, q.viewport.w, q.viewport.h); return p ? [p] : []; });
  const xs = pts.map((p) => p.x + fit.shift.x), ys = pts.map((p) => p.y + fit.shift.y);
  return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
}
