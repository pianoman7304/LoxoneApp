/** Types and loader for public/models/bramasole/rooms.json (produced by the separate 3D pipeline, read only). */
export type Level = 'UG' | 'EG' | 'OG';
export const LEVELS: Level[] = ['UG', 'EG', 'OG'];
export const LEVEL_NAMES: Record<Level, string> = { UG: 'Basement', EG: 'Ground floor', OG: 'Upper floor' };

export interface ModelRoom {
  /** == glTF node name == SVG path id, e.g. "Room_EG_wohnen" */
  id: string;
  level: Level;
  slug: string;
  displayName: string;
  /** model metres, glTF frame: point (x, z) is drawn at (x, z) in the plans */
  polygon: [number, number][];
  floorY: number;
  centroid: [number, number, number];
  areaM2: number;
  confidence?: string;
}

export const ROOMS_URL = '/models/bramasole/rooms.json';
export const GLB_URL = '/models/bramasole/bramasole.glb';
export const SITE_GLB_URL = '/models/bramasole/bramasole_site.glb';
export const planUrl = (level: Level) => `/models/bramasole/floorplan_${level}.svg`;

const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

/** Validates the parsed JSON; throws with a precise message so a pipeline regression is obvious. */
export function parseRooms(json: unknown): ModelRoom[] {
  if (!Array.isArray(json)) throw new Error('rooms.json: expected an array');
  const seen = new Set<string>();
  return json.map((r: any, i) => {
    const where = `rooms.json[${i}]`;
    if (!r || typeof r.id !== 'string' || !/^Room_(UG|EG|OG)_/.test(r.id)) throw new Error(`${where}: bad id`);
    if (seen.has(r.id)) throw new Error(`${where}: duplicate id ${r.id}`);
    seen.add(r.id);
    if (!LEVELS.includes(r.level) || !r.id.startsWith(`Room_${r.level}_`)) throw new Error(`${where}: bad level for ${r.id}`);
    if (typeof r.displayName !== 'string' || !r.displayName) throw new Error(`${where}: missing displayName`);
    if (!Array.isArray(r.polygon) || r.polygon.length < 3 || !r.polygon.every((p: unknown) => Array.isArray(p) && isNum(p[0]) && isNum(p[1]))) throw new Error(`${where}: bad polygon for ${r.id}`);
    if (!Array.isArray(r.centroid) || r.centroid.length !== 3 || !r.centroid.every(isNum)) throw new Error(`${where}: bad centroid for ${r.id}`);
    return {
      id: r.id, level: r.level, slug: String(r.slug ?? r.id), displayName: r.displayName, polygon: r.polygon, floorY: isNum(r.floorY) ? r.floorY : r.centroid[1],
      centroid: r.centroid, areaM2: isNum(r.areaM2) ? r.areaM2 : 0, confidence: typeof r.confidence === 'string' ? r.confidence : undefined,
    } satisfies ModelRoom;
  });
}

export async function loadRooms(fetchFn: typeof fetch = fetch): Promise<ModelRoom[]> {
  const res = await fetchFn(ROOMS_URL);
  if (!res.ok) throw new Error(`rooms.json: HTTP ${res.status}`);
  return parseRooms(await res.json());
}

export interface Bounds { minX: number; minZ: number; maxX: number; maxZ: number }

export function polygonBounds(polys: [number, number][][]): Bounds {
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  for (const p of polys) for (const [x, z] of p) { minX = Math.min(minX, x); minZ = Math.min(minZ, z); maxX = Math.max(maxX, x); maxZ = Math.max(maxZ, z); }
  return { minX, minZ, maxX, maxZ };
}

/** SVG viewBox for a level: bounds of its room polygons plus a 1 m margin. */
export function levelViewBox(rooms: ModelRoom[], level: Level | 'all', margin = 1): { x: number; y: number; w: number; h: number } {
  const b = polygonBounds(rooms.filter((r) => level === 'all' || r.level === level).map((r) => r.polygon));
  return { x: b.minX - margin, y: b.minZ - margin, w: b.maxX - b.minX + 2 * margin, h: b.maxZ - b.minZ + 2 * margin };
}

export const polygonPath = (poly: [number, number][]) => `M${poly.map(([x, z]) => `${x.toFixed(3)},${z.toFixed(3)}`).join(' L')} Z`;
