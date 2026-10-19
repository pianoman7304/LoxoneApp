/** `window.__house`: test hook, published only with `?e2e=1`. */
import type { PresetName } from './cameraPresets';
export type { PresetName };

export interface HouseApi {
  renderer: '2d' | '3d';
  /** 3D: the GLB is loaded and two frames were rendered. 2D: the plan is on screen. */
  ready: boolean;
  /** screen position (client px) of a room's centroid, or null if it is not visible */
  project(roomId: string): { x: number; y: number } | null;
  setPreset?(name: PresetName): void;
  /** 3D: visibility of the scene roots (Roof, Level_OG, Level_EG, Level_UG, Site) after the level peel */
  groups?(): Record<string, boolean>;
}

export function publishHouseApi(api: HouseApi | null): void {
  (window as unknown as { __house?: HouseApi | null }).__house = api;
}
