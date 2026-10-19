/** Camera presets for the 3D house, computed from world-space bounding boxes (pure; unit-tested). Spec 4.4. */
export type V3 = [number, number, number];
export interface Box { min: V3; max: V3 }

export type PresetName = 'overview' | 'street' | 'garden' | 'plan' | 'UG' | 'EG' | 'OG';
export const PRESET_LABELS: Record<'overview' | 'street' | 'garden' | 'plan', string> = { overview: 'Overview', street: 'Street', garden: 'Garden', plan: 'Plan' };

export interface CameraPose { position: V3; target: V3 }

export const FOV_DEG = 35;
const rad = (d: number) => (d * Math.PI) / 180;

export const centre = (b: Box): V3 => [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2];
export const size = (b: Box): V3 => [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]];

/** Distance at which the bounding sphere of `b` fits the narrower of the vertical and horizontal field of view. */
export function fitDistance(b: Box, aspect: number, fovDeg = FOV_DEG): number {
  const [sx, sy, sz] = size(b);
  // a house is far from a sphere: fit 80 % of the bounding sphere so it fills the view
  const radius = (Math.hypot(sx, sy, sz) / 2) * 0.8;
  const v = rad(fovDeg), h = 2 * Math.atan(Math.tan(v / 2) * aspect);
  return radius / Math.sin(Math.min(v, h) / 2);
}

/** Position on a sphere around `target`: azimuth 0 = +z (the street side), 90 = +x; elevation above the horizon. */
export function orbitPosition(target: V3, distance: number, azimuthDeg: number, elevationDeg: number): V3 {
  const az = rad(azimuthDeg), el = rad(elevationDeg);
  return [target[0] + distance * Math.sin(az) * Math.cos(el), target[1] + distance * Math.sin(el), target[2] + distance * Math.cos(az) * Math.cos(el)];
}

export interface PresetInput {
  /** bounding box of Level_* + Roof (not Site) */
  house: Box;
  /** bounding box and floor height of each level group */
  levels: Record<'UG' | 'EG' | 'OG', { box: Box; floorY: number }>;
  aspect: number;
  /** level shown by the Plan preset */
  level?: 'UG' | 'EG' | 'OG';
}

export function computePreset(name: PresetName, i: PresetInput): CameraPose {
  const c = centre(i.house);
  const lv = (l: 'UG' | 'EG' | 'OG') => {
    const { box, floorY } = i.levels[l];
    const t: V3 = [centre(box)[0], floorY, centre(box)[2]];
    return { t, d: fitDistance(box, i.aspect) };
  };
  switch (name) {
    case 'overview': { const d = fitDistance(i.house, i.aspect) * 1.15; return { target: c, position: orbitPosition(c, d, 35, 35) }; }
    case 'street': { const d = fitDistance(i.house, i.aspect); return { target: c, position: orbitPosition(c, d, 0, 20) }; }
    case 'garden': { const d = fitDistance(i.house, i.aspect); return { target: c, position: orbitPosition(c, d, 180, 25) }; }
    case 'plan': { const { t, d } = lv(i.level ?? 'EG'); return { target: t, position: orbitPosition(t, d, 0, 88) }; }
    default: { const { t, d } = lv(name); return { target: t, position: orbitPosition(t, d * 1.05, 30, 60) }; }
  }
}

/** Clamp a controls target to the house box plus a margin. */
export function clampTarget(t: V3, house: Box, margin = 5): V3 {
  return [0, 1, 2].map((k) => Math.min(house.max[k] + margin, Math.max(house.min[k] - margin, t[k]))) as V3;
}

export const easeInOut = (x: number) => (x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2);

/** Which scene roots are shown, and how strongly, for a level selection (spec 4.5). */
/** visibility of a level that is shown but not selected (dimmed by desaturation in the Model style) */
export const LEVEL_DIM = 0.35;

export function levelVisibility(level: 'all' | 'UG' | 'EG' | 'OG'): Record<'Roof' | 'Level_OG' | 'Level_EG' | 'Level_UG' | 'Site', number> {
  const DIM = LEVEL_DIM;
  switch (level) {
    case 'all': return { Roof: 1, Level_OG: 1, Level_EG: 1, Level_UG: 1, Site: 1 };
    case 'OG': return { Roof: 0, Level_OG: 1, Level_EG: DIM, Level_UG: DIM, Site: 1 };
    case 'EG': return { Roof: 0, Level_OG: 0, Level_EG: 1, Level_UG: DIM, Site: 1 };
    case 'UG': return { Roof: 0, Level_OG: 0, Level_EG: 0, Level_UG: 1, Site: 0 };
  }
}
