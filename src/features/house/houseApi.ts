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
  /** 3D: screen extent (px, relative to the canvas) of the selected level's room polygons, and the canvas size */
  extent?(): { x0: number; x1: number; y0: number; y1: number; w: number; h: number } | null;
  /** 3D: the section cut (P1-7b): where the plane is, and how many wall meshes are clipped by it */
  cut?(): { active: boolean; cutY: number; floorY: number; clipped: number; wallsTotal: number } | null;
  /** 3D: how many Site meshes the current style hides */
  style?(): { hiddenSite: number } | null;
}

export function publishHouseApi(api: HouseApi | null): void {
  (window as unknown as { __house?: HouseApi | null }).__house = api;
}
