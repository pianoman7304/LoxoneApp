import { Line, OrbitControls, PerformanceMonitor } from '@react-three/drei';
import { Canvas, invalidate, useFrame, useLoader, useThree } from '@react-three/fiber';
import { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { Icon, ICON_PATHS } from '../../components/Icon';
import { evaluateProbe } from '@bramasole/core/house/capability';
import { fitLevel, type Fit, type Rect } from '@bramasole/core/house/camera3d';
import { type LabelCandidate, type Placed, layoutLabels, screenArea } from '@bramasole/core/house/labels3d';
import type { Badge, HouseMode, RoomOverlay } from '@bramasole/core/house/overlay';
import { GLB_URL, LEVELS, type Level, type ModelRoom, SITE_GLB_URL } from '@bramasole/core/house/rooms';
import { useThemeVersion } from '../../lib/themeVersion';
import { measureText } from '../../lib/text';
import { chipName } from '@bramasole/core/house/names';
import { type Box, FOV_DEG, LEVEL_DIM, clampTarget, easeInOut, levelVisibility } from './cameraPresets';
import { type HouseApi, publishHouseApi } from './houseApi';
import { TINT_VAR, usePrefersReducedMotion } from './useHouse';

// ------------------------------------------------------------------ model preparation

type GroupName = 'Roof' | 'Level_OG' | 'Level_EG' | 'Level_UG' | 'Site';
const GROUPS: GroupName[] = ['Roof', 'Level_OG', 'Level_EG', 'Level_UG', 'Site'];
export type SceneStyle = 'model' | 'realistic';

/** height of the section cut above the floor of the selected level (m) and the meshes it applies to */
export const SECTION_CUT_M = 1.0;
const CUT_MESH = /^(Walls|Interior|Openings|Parapet|Coping|GlassBox|Balcony)/;

/** Site children that are hidden in the Model style: vegetation, pond, cascade, furniture (terrain, paving and walls stay as a light ground). */
const HIDE_IN_MODEL = /^(Planting_|Site_Adirondack|Site_Bin|Site_Canopy|Site_Cascade|Site_Pond|Site_Pots|Site_Beds|Site_Gratings|Site_StreetLamp|SiteFix_Agaves|Site_Fence_East)/;

type MatClass = 'wall' | 'floor' | 'glass' | 'roof' | 'ground' | 'trim';
const CLASS_BY_MATERIAL: [RegExp, MatClass][] = [
  [/^Glass|^Water|^Pool_Water/, 'glass'],
  [/^Roof_|^Gutter|^Chimney/, 'roof'],
  [/^Interior_Floor|^Stone_Floor|^Pool_Tile|^Slab/, 'floor'],
  [/^Lawn|^Meadow|^Asphalt|^Pavers|^Gravel|^Soil|^Terrain|^Site_Limestone|^Site_Rock|^Backdrop/, 'ground'],
  [/^Granite|^Metal_Dark|^Site_DarkMetal|^Site_Lamp|^Sill|^Site_Black/, 'trim'],
];
const classOf = (name: string): MatClass => CLASS_BY_MATERIAL.find(([re]) => re.test(name))?.[1] ?? 'wall';

interface Prepared {
  root: THREE.Object3D;
  groups: Partial<Record<GroupName, THREE.Object3D>>;
  rooms: Map<string, THREE.Mesh>;
  house: Box;
  levels: Record<Level, { box: Box; floorY: number }>;
  disposables: THREE.Material[];
  /** every non-room mesh with its realistic (cloned original) and model (neutral, per class) materials */
  shell: { mesh: THREE.Mesh; real: THREE.Material[]; model: THREE.Material[]; top: string; group: GroupName; multi: boolean }[];
  modelMats: { mat: THREE.MeshStandardMaterial; cls: MatClass; orig: THREE.Color }[];
}

const toBox = (b: THREE.Box3): Box => ({ min: [b.min.x, b.min.y, b.min.z], max: [b.max.x, b.max.y, b.max.z] });
const noRaycast = () => undefined;
const cssColor = (token: string, fallback = '#8a94a6'): THREE.Color => new THREE.Color(getComputedStyle(document.documentElement).getPropertyValue(token).trim() || fallback);
const CLASS_TOKEN: Record<Exclude<MatClass, 'roof'>, string> = { wall: '--model-wall', floor: '--model-floor', glass: '--model-glass', ground: '--model-ground', trim: '--model-trim' };

/**
 * Per scene root: clone the original materials (they are shared between levels) and make neutral "Model" materials per
 * class (so fading one level never touches another); room meshes get their own material; raycasting is off everywhere but
 * on room meshes (the "All" overview switches the shell on, see `setPickMode`).
 */
function prepare(scene: THREE.Object3D): Prepared {
  scene.updateMatrixWorld(true);
  const groups: Prepared['groups'] = {};
  const byName = new Map<string, THREE.Object3D>();
  scene.traverse((o) => { if (o.name) byName.set(o.name, o); });
  const disposables: THREE.Material[] = [];
  const rooms = new Map<string, THREE.Mesh>();
  const shell: Prepared['shell'] = [];
  const modelMats: Prepared['modelMats'] = [];
  for (const g of GROUPS) {
    const root = byName.get(g);
    if (!root) continue;
    groups[g] = root;
    const real = new Map<THREE.Material, THREE.Material>();
    const model = new Map<MatClass, THREE.MeshStandardMaterial>();
    const topOf = (o: THREE.Object3D) => { let n = o; while (n.parent && n.parent !== root) n = n.parent; return n.name; };
    root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      if (mesh.name.startsWith('Room_')) {
        const m = (mesh.material as THREE.Material).clone() as THREE.MeshStandardMaterial;
        m.transparent = true; m.opacity = 0; m.depthWrite = false;
        mesh.material = m; disposables.push(m);
        mesh.userData.room = true;
        rooms.set(mesh.name, mesh);
        return;
      }
      mesh.raycast = noRaycast;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      const realMats = mats.map((m) => {
        let c = real.get(m);
        if (!c) {
          c = m.clone();
          if (c.transparent) c.depthWrite = false; // glass and water: avoid sorting artefacts with the room tints
          c.userData.base = { opacity: c.opacity, transparent: c.transparent, depthWrite: c.depthWrite, color: (c as THREE.MeshStandardMaterial).color?.clone() };
          real.set(m, c); disposables.push(c);
        }
        return c;
      });
      const modelList = mats.map((m) => {
        const cls = classOf(m.name);
        let c = model.get(cls);
        if (!c) {
          const orig = (m as THREE.MeshStandardMaterial).color ?? new THREE.Color('#999');
          c = new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0, transparent: cls === 'glass', opacity: cls === 'glass' ? 0.18 : 1, depthWrite: cls !== 'glass' });
          c.userData.base = { opacity: c.opacity, transparent: c.transparent, depthWrite: c.depthWrite, color: c.color.clone() };
          model.set(cls, c); disposables.push(c); modelMats.push({ mat: c, cls, orig: orig.clone() });
        }
        return c;
      });
      shell.push({ mesh, real: realMats, model: modelList, top: topOf(mesh), group: g, multi: Array.isArray(mesh.material) });
    });
  }
  const box = new THREE.Box3();
  const boxOf = (...names: GroupName[]) => { box.makeEmpty(); for (const n of names) if (groups[n]) box.expandByObject(groups[n]!); return toBox(box.clone()); };
  const floorY = (l: Level) => { const r = [...rooms.values()].find((m) => m.name.startsWith(`Room_${l}_`)); return r ? (r.userData.floorY ?? new THREE.Box3().setFromObject(r).min.y) : 0; };
  return {
    root: scene, groups, rooms, disposables, shell, modelMats,
    house: boxOf('Level_UG', 'Level_EG', 'Level_OG', 'Roof'),
    levels: { UG: { box: boxOf('Level_UG'), floorY: floorY('UG') }, EG: { box: boxOf('Level_EG'), floorY: floorY('EG') }, OG: { box: boxOf('Level_OG'), floorY: floorY('OG') } },
  };
}

/** neutral, theme-aware colours of the Model materials; the roof keeps its own colour, desaturated by 60 % */
function refreshModelColors(p: Prepared): void {
  const grey = cssColor('--model-trim');
  const hsl = { h: 0, s: 0, l: 0 };
  for (const { mat, cls, orig } of p.modelMats) {
    let c: THREE.Color;
    if (cls === 'roof') { c = orig.clone(); c.getHSL(hsl); c.setHSL(hsl.h, hsl.s * 0.4, Math.min(0.55, hsl.l + 0.1)); }
    else c = cssColor(CLASS_TOKEN[cls]);
    mat.color.copy(c);
    (mat.userData.base as { color: THREE.Color }).color = c.clone();
  }
  void grey;
}

function applyStyle(p: Prepared, style: SceneStyle): void {
  for (const s of p.shell) {
    const list = style === 'model' ? s.model : s.real;
    s.mesh.material = s.multi ? list : list[0];
    s.mesh.visible = !(style === 'model' && s.group === 'Site' && HIDE_IN_MODEL.test(s.top));
  }
}

/** shell meshes are pickable in the "All" overview (a tap peels to the level under it), never the terrain */
function setPickMode(p: Prepared, overview: boolean): void {
  for (const s of p.shell) s.mesh.raycast = overview && s.group !== 'Site' ? THREE.Mesh.prototype.raycast : noRaycast;
}

const GREY = new THREE.Color();
function applyFade(group: THREE.Object3D, f: number, style: SceneStyle): void {
  group.visible = f > 0.01;
  GREY.copy(cssColor('--model-trim'));
  group.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || mesh.userData.room) return;
    for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      const b = m.userData.base as { opacity: number; transparent: boolean; depthWrite: boolean; color?: THREE.Color } | undefined;
      if (!b) continue;
      if (style === 'model') {
        // the levels below the selected one are dimmed by DESATURATING them, not by alpha (transparent walls over transparent tints read as mud)
        const alpha = f <= LEVEL_DIM ? f / LEVEL_DIM : 1;
        const d = f >= 1 ? 0 : f <= LEVEL_DIM ? 1 : (1 - f) / (1 - LEVEL_DIM);
        m.opacity = b.opacity * alpha; m.transparent = b.transparent || alpha < 0.999; m.depthWrite = alpha >= 0.999 && b.depthWrite;
        const std = m as THREE.MeshStandardMaterial;
        if (b.color && std.color) std.color.copy(b.color).lerp(GREY, d * 0.7);
      } else {
        m.opacity = b.opacity * f;
        m.transparent = b.transparent || f < 0.999;
        m.depthWrite = f >= 0.999 && b.depthWrite;
        const std = m as THREE.MeshStandardMaterial;
        if (b.color && std.color) std.color.copy(b.color);
      }
    }
  });
}

// ------------------------------------------------------------------ labels (DOM chips of a fixed screen size)

export interface ChipSpec {
  id: string;
  name: string;
  badge: Badge | null;
  unmapped: boolean;
  /** the compact chip's name (P1-7d) */
  short: string;
  variants: { key: 'full' | 'short' | 'name'; w: number; h: number }[];
  urgent: boolean;
  /** alert 3 > data 2 > mapped name 1 > unmapped 0 (R4-06) */
  priority: number;
}
const CHIP_H = 30;
const NAME_FONT = "600 12px -apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Inter', 'Segoe UI', Roboto, sans-serif";
const VAL_FONT = "700 13px -apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Inter', 'Segoe UI', Roboto, sans-serif";

function chipSpec(id: string, name: string, o: RoomOverlay | undefined): ChipSpec {
  const badge = o?.badge ?? null;
  const nameW = measureText(name, NAME_FONT);
  const short = chipName(name);
  const shortW = measureText(short, NAME_FONT);
  const valW = badge ? measureText(badge.text, VAL_FONT) : 0;
  const pad = 20;
  const variants: ChipSpec['variants'] = badge
    ? [{ key: 'full', w: Math.ceil(pad + nameW + 8 + 18 + valW), h: CHIP_H }, { key: 'short', w: Math.ceil(pad + shortW + 8 + 18 + valW), h: CHIP_H }]
    : [{ key: 'name', w: Math.ceil(pad + nameW), h: CHIP_H }];
  return { id, name, short, badge, unmapped: o ? !o.mapped : false, variants, urgent: !!badge && (badge.tone === 'alert' || badge.tone === 'warn'), priority: badge ? 2 : o && !o.mapped ? 0 : 1 };
}

// ------------------------------------------------------------------ props

export interface SceneControl { goTo(name: 'overview' | 'street' | 'garden'): void; reset(): void }

export interface HouseSceneProps {
  rooms: ModelRoom[];
  level: 'all' | Level;
  setLevel(l: 'all' | Level): void;
  overlays: Record<string, RoomOverlay>;
  label(id: string): string;
  mode: HouseMode;
  highlightId?: string | null;
  focusId?: string | null;
  onOpen(id: string): void;
  onHover?(id: string | null, e?: React.PointerEvent): void;
  resetTick?: number;
  e2e?: boolean;
  /** review shots: dpr 2 with anti-aliasing even in test mode */
  hq?: boolean;
  /** test only (with e2e): behave as if the performance probe had failed */
  forceSlow?: boolean;
  /** the performance probe failed: the caller switches to the 2D plan (`frame-time` is remembered, `first-frame` is not) */
  onSlow(reason: string): void;
  surroundings?: boolean;
  style: SceneStyle;
  ctlRef: React.MutableRefObject<SceneControl | null>;
  /** screen px covered by overlays (the legend): the house is centred in what is left */
  insets: { top: number; bottom: number; left: number; right: number };
  /** the "All" overview chip of each level */
  summaries: Record<Level, string>;
  [k: string]: unknown;
}

type Pose = { p: THREE.Vector3; t: THREE.Vector3 };

// ------------------------------------------------------------------ contact shadow (P1-7c)

let shadowTex: THREE.CanvasTexture | null = null;
function shadowTexture(): THREE.CanvasTexture {
  if (shadowTex) return shadowTex;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(64, 64, 8, 64, 64, 62);
  grad.addColorStop(0, 'rgba(0,0,0,0.55)'); grad.addColorStop(0.55, 'rgba(0,0,0,0.28)'); grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grad; g.fillRect(0, 0, 128, 128);
  shadowTex = new THREE.CanvasTexture(c);
  return shadowTex;
}

/** A soft dark pad under the house so the model does not float on the ground: a baked gradient, no extra render pass. */
function ContactShadow({ box, floorY, dark }: { box: Box; floorY: number; dark: boolean }) {
  const w = (box.max[0] - box.min[0]) * 1.5, d = (box.max[2] - box.min[2]) * 1.5;
  return (
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[(box.min[0] + box.max[0]) / 2, floorY + 0.06, (box.min[2] + box.max[2]) / 2]} renderOrder={-1} raycast={noRaycast} data-testid="contact-shadow">
      <planeGeometry args={[w, d]} />
      <meshBasicMaterial map={shadowTexture()} transparent opacity={dark ? 0.7 : 0.5} depthWrite={false} polygonOffset polygonOffsetFactor={-2} polygonOffsetUnits={-2} />
    </mesh>
  );
}

// ------------------------------------------------------------------ inner scene

function RoomOutline({ room, mapped, color }: { room: ModelRoom; mapped: boolean; color: THREE.Color }) {
  const pts = useMemo(() => [...room.polygon, room.polygon[0]].map(([x, z]) => new THREE.Vector3(x, room.floorY + 0.045, z)), [room]);
  return <Line points={pts} color={color} lineWidth={2} dashed={!mapped} dashSize={0.4} gapSize={0.28} transparent opacity={mapped ? 0.85 : 0.75} />;
}

function SceneContent(p: HouseSceneProps & {
  ctl: React.MutableRefObject<SceneControl | null>;
  labelEls: React.MutableRefObject<Map<string, HTMLElement>>;
  labelsRoot: React.RefObject<HTMLDivElement | null>;
  specs: Map<string, ChipSpec>;
  onPlaced(list: Placed[]): void;
  themeKey: number;
}) {
  const { rooms, level, overlays, highlightId, focusId, onOpen, e2e, onSlow, resetTick, style, insets, themeKey } = p;
  const gltf = useLoader(GLTFLoader, GLB_URL, (loader) => { loader.setMeshoptDecoder(MeshoptDecoder); });
  // the GLB is here (download and decode are done): the first-frame probe starts now, not at mount (R2-14a)
  const loadedAt = useRef(performance.now());
  const house = useMemo(() => prepare(gltf.scene), [gltf]);
  const reduced = usePrefersReducedMotion();
  const instant = reduced || !!e2e;
  const { camera, gl, controls, size, scene } = useThree();
  const orbit = controls as unknown as { target: THREE.Vector3; update(): void; addEventListener(t: string, f: () => void): void; removeEventListener(t: string, f: () => void): void; enabled: boolean } | null;
  const fade = useRef<Record<string, number>>({});
  const tween = useRef<{ t0: number; from: Pose; to: Pose } | null>(null);
  const hover = useRef<string | null>(null);
  const [hoverId, setHoverId] = useState<string | null>(null);
  const frames = useRef(0);
  const [ready, setReady] = useState(false);
  const lastLevel = useRef<string | null>(null);
  const shift = useRef({ x: 0, y: 0 });
  const roomById = useMemo(() => new Map(rooms.map((r) => [r.id, r])), [rooms]);
  const levelBox = useMemo(() => {
    const r = {} as Record<Level, Rect>;
    for (const l of LEVELS) {
      const ps = rooms.filter((x) => x.level === l).flatMap((x) => x.polygon);
      r[l] = { minX: Math.min(...ps.map((q) => q[0])), maxX: Math.max(...ps.map((q) => q[0])), minZ: Math.min(...ps.map((q) => q[1])), maxZ: Math.max(...ps.map((q) => q[1])) };
    }
    return r;
  }, [rooms]);
  const allBox = useMemo<Rect>(() => ({ minX: Math.min(...LEVELS.map((l) => levelBox[l].minX)), maxX: Math.max(...LEVELS.map((l) => levelBox[l].maxX)), minZ: Math.min(...LEVELS.map((l) => levelBox[l].minZ)), maxZ: Math.max(...LEVELS.map((l) => levelBox[l].maxZ)) }), [levelBox]);

  useEffect(() => () => { house.disposables.forEach((m) => m.dispose()); }, [house]);

  // ----- style (neutral Model / Realistic) and theme
  useEffect(() => { refreshModelColors(house); applyStyle(house, style); for (const g of GROUPS) delete fade.current[g]; invalidate(); }, [house, style, themeKey]);
  useEffect(() => { setPickMode(house, level === 'all'); }, [house, level]);

  // ----- section cut (P1-7b): the walls, partitions and openings of the SELECTED level are cut at 1 m above its floor, like a plan
  // section, so the floor of the level is readable at any orbit angle. Other levels are untouched.
  const cutPlane = useMemo(() => new THREE.Plane(new THREE.Vector3(0, -1, 0), 100), []);
  useEffect(() => {
    gl.localClippingEnabled = true;
    const active: GroupName | null = level === 'all' ? null : (`Level_${level}` as GroupName);
    if (level !== 'all') cutPlane.constant = house.levels[level].floorY + SECTION_CUT_M;
    for (const s of house.shell) {
      const cut = !!active && s.group === active && CUT_MESH.test(s.mesh.name);
      // interior props (stairs, fittings) of the cut level are hidden in the Model style: a clipped prop is a ragged stump
      if (style === 'model' && cut && /^Interior/.test(s.mesh.name)) s.mesh.visible = false;
      for (const m of [...s.real, ...s.model]) {
        if (!!m.clippingPlanes?.length === cut) continue;
        m.clippingPlanes = cut ? [cutPlane] : null;
        m.side = cut ? THREE.DoubleSide : THREE.FrontSide; // the cut walls are hollow: show their inner faces
        m.needsUpdate = true;
      }
    }
    invalidate();
  }, [house, level, gl, cutPlane, style, themeKey]);

  // ----- camera: fit the room polygons of the level into the area the overlays leave free (P0-7d)
  const applyShift = useCallback(() => {
    const cam = camera as THREE.PerspectiveCamera;
    cam.setViewOffset(size.width, size.height, -shift.current.x, -shift.current.y, size.width, size.height);
    cam.updateProjectionMatrix();
  }, [camera, size]);
  useEffect(() => { applyShift(); invalidate(); }, [applyShift]);
  const fitFor = useCallback((name: 'overview' | 'street' | 'garden' | Level): Fit => {
    const viewport = { w: size.width, h: size.height };
    const base = { viewport, insets, fovDeg: FOV_DEG };
    const phone = size.width < 600; // <= 10 % margin on a phone (P1-3)
    if (name === 'UG' || name === 'EG' || name === 'OG') return fitLevel({ ...base, bbox: levelBox[name], floorY: house.levels[name].floorY, height: 2.7, widthFraction: phone ? 0.94 : 0.84, elevationDeg: phone ? 68 : undefined });
    const floorY = house.levels.UG.floorY, height = house.house.max[1] - floorY;
    if (name === 'street') return fitLevel({ ...base, bbox: allBox, floorY, height, azimuthDeg: 0, elevationDeg: 20, widthFraction: 0.86 });
    if (name === 'garden') return fitLevel({ ...base, bbox: allBox, floorY, height, azimuthDeg: 180, elevationDeg: 25, widthFraction: 0.86 });
    return fitLevel({ ...base, bbox: allBox, floorY, height, azimuthDeg: 35, elevationDeg: 32, widthFraction: phone ? 0.95 : 0.86 });
  }, [size, insets, levelBox, allBox, house]);
  const goTo = useCallback((name: 'overview' | 'street' | 'garden' | Level, instantly = instant) => {
    const fit = fitFor(name);
    shift.current = fit.shift;
    applyShift();
    const to: Pose = { p: new THREE.Vector3(...fit.position), t: new THREE.Vector3(...fit.target) };
    if (instantly || !orbit) {
      camera.position.copy(to.p);
      if (orbit) { orbit.target.copy(to.t); orbit.update(); } else camera.lookAt(to.t);
      tween.current = null;
    } else tween.current = { t0: performance.now(), from: { p: camera.position.clone(), t: orbit.target.clone() }, to };
    invalidate();
  }, [fitFor, applyShift, camera, orbit, instant]);
  const levelPreset = (l: 'all' | Level) => (l === 'all' ? 'overview' : l);
  useEffect(() => { p.ctl.current = { goTo: (n) => goTo(n), reset: () => goTo(levelPreset(level)) }; return () => { p.ctl.current = null; }; });

  useEffect(() => {
    if (!orbit) return;
    const first = lastLevel.current === null;
    lastLevel.current = level;
    goTo(levelPreset(level), first || instant);
  }, [level, orbit]); // eslint-disable-line react-hooks/exhaustive-deps
  // a resize (phone rotation, the legend wrapping) refits without animation
  useEffect(() => { if (orbit && lastLevel.current !== null) goTo(levelPreset(level), true); }, [size.width, size.height, insets.bottom]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (resetTick && orbit) goTo(levelPreset(level)); }, [resetTick]); // eslint-disable-line react-hooks/exhaustive-deps

  // keyboard focus in the room list / deep link: pan to the room (no motion with reduced motion)
  useEffect(() => {
    if (!focusId || reduced || !orbit) return;
    const r = roomById.get(focusId);
    if (!r) return;
    const target = new THREE.Vector3(r.centroid[0], r.floorY, r.centroid[2]);
    const offset = camera.position.clone().sub(orbit.target);
    tween.current = { t0: performance.now(), from: { p: camera.position.clone(), t: orbit.target.clone() }, to: { p: target.clone().add(offset), t: target } };
    invalidate();
  }, [focusId]); // eslint-disable-line react-hooks/exhaustive-deps

  // ----- rooms: ALWAYS a visible floor fill (plan colour) and an outline on the selected level; tints on top; unmapped dashed
  const pickable = useCallback((r: ModelRoom) => level !== 'all' && r.level === level, [level]);
  const paint = useCallback(() => {
    const plan = cssColor('--plan-room');
    for (const r of rooms) {
      const mesh = house.rooms.get(r.id);
      if (!mesh) continue;
      const m = mesh.material as THREE.MeshStandardMaterial;
      const can = pickable(r);
      mesh.raycast = can ? THREE.Mesh.prototype.raycast : noRaycast;
      if (!can) {
        // overview x-ray (P1-3): a lit or alerting room glows through the roof; everything else stays hidden. Never pickable.
        const xo = level === 'all' ? overlays[r.id] : undefined;
        if (xo?.tint && xo.mapped && !xo.linked) {
          const xc = cssColor(TINT_VAR[xo.tint]);
          m.color.copy(xc); m.emissive.copy(xc); m.emissiveIntensity = 0.7; m.opacity = 0.55; m.depthTest = false; mesh.renderOrder = 12; mesh.visible = true;
        } else { m.opacity = 0; m.depthTest = true; mesh.renderOrder = 0; mesh.visible = false; }
        continue;
      }
      m.depthTest = true; mesh.renderOrder = 0;
      const o = overlays[r.id];
      const hl = highlightId === r.id || focusId === r.id || hoverId === r.id;
      mesh.visible = true;
      const col = o?.tint ? cssColor(TINT_VAR[o.tint]) : plan;
      m.color.copy(col);
      if (o?.tint) { m.emissive.copy(col); m.emissiveIntensity = hl ? 0.6 : 0.25; } else { m.emissive.set('#000000'); m.emissiveIntensity = hl ? 0.35 : 0; }
      if (!o?.tint && hl) m.emissive.copy(cssColor('--accent'));
      const mapped = o ? o.mapped : true;
      const base = o?.tint ? Math.min(0.88, 0.58 + o.intensity * 0.4) : mapped ? 0.8 : 0.55;
      m.opacity = Math.min(0.95, (o?.linked ? base * 0.85 : base) + (hl ? 0.2 : 0));
    }
    invalidate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rooms, house, overlays, highlightId, focusId, hoverId, pickable, themeKey]);
  useEffect(() => { paint(); }, [paint]);

  // ----- labels: fixed-size chips, projected per frame, overlap-culled (P0-7a)
  const placedSig = useRef('');
  const lastPos = useRef(new Map<string, { x: number; y: number }>());
  const tmp = useMemo(() => new THREE.Vector3(), []);
  const layout = useCallback(() => {
    const w = size.width, h = size.height;
    if (!w || !h) return;
    camera.updateMatrixWorld();
    const proj = (x: number, y: number, z: number) => { tmp.set(x, y, z).project(camera); return { x: (tmp.x * 0.5 + 0.5) * w, y: (-tmp.y * 0.5 + 0.5) * h, behind: tmp.z > 1 }; };
    const cands: LabelCandidate[] = [];
    if (level === 'all') {
      // overview: one summary chip per level at the level's edge; no room chips
      for (const l of LEVELS) {
        const b = house.levels[l].box;
        const pt = proj((b.min[0] + b.max[0]) / 2, house.levels[l].floorY + 1.3, (b.min[2] + b.max[2]) / 2);
        const text = `${l} · ${p.summaries[l]}`;
        const wpx = Math.ceil(24 + measureText(text, NAME_FONT));
        if (!pt.behind) cands.push({ id: `level:${l}`, x: pt.x, y: pt.y, area: 1e6, variants: [{ key: 'level', w: wpx, h: CHIP_H }] });
      }
    } else {
      for (const r of rooms) {
        if (!pickable(r)) continue;
        const spec = p.specs.get(r.id);
        if (!spec) continue;
        const c = proj(r.centroid[0], r.floorY + 0.1, r.centroid[2]);
        const corners = r.polygon.map(([x, z]) => proj(x, r.floorY + 0.05, z));
        if (c.behind || corners.some((q) => q.behind)) continue;
        cands.push({ id: r.id, x: c.x, y: c.y, area: screenArea(corners), variants: spec.variants, urgent: spec.urgent, priority: spec.priority });
      }
    }
    const placed = layoutLabels(cands, { w, h });
    const sig = placed.map((q) => `${q.id}:${q.key}`).join('|');
    if (sig !== placedSig.current) { placedSig.current = sig; p.onPlaced(placed); }
    for (const q of placed) {
      const el = p.labelEls.current.get(q.id);
      lastPos.current.set(q.id, { x: q.x - q.w / 2, y: q.y - q.h / 2 });
      if (el) el.style.transform = `translate(${(q.x - q.w / 2).toFixed(1)}px, ${(q.y - q.h / 2).toFixed(1)}px)`;
    }
  }, [camera, size, level, rooms, house, pickable, p, tmp]);
  const layoutRef = useRef(layout);
  layoutRef.current = layout;
  // chips mounted after a layout pass pick their position from here
  useEffect(() => { (p.labelsRoot.current as (HTMLElement & { __pos?: typeof lastPos }) | null)?.setAttribute('data-ready', ready ? 'true' : 'false'); }, [ready, p.labelsRoot]);
  useEffect(() => { invalidate(); }, [p.specs, p.summaries, level, size.width, size.height]);
  useLayoutEffect(() => { (p.labelsRoot.current as (HTMLElement & { __pos?: React.MutableRefObject<Map<string, { x: number; y: number }>> }) | null)!.__pos = lastPos; });

  // fade the chips while orbiting
  useEffect(() => {
    if (!orbit) return;
    const root = p.labelsRoot.current;
    const on = () => root?.classList.add('orbiting'), off = () => root?.classList.remove('orbiting');
    orbit.addEventListener('start', on); orbit.addEventListener('end', off);
    return () => { orbit.removeEventListener('start', on); orbit.removeEventListener('end', off); };
  }, [orbit, p.labelsRoot]);

  // ----- performance probe (off in test mode): first frame within 1.5 s of the GLB arriving, average render time <= 33 ms in the first 2 s of interaction
  const probe = useRef<{ start: number; samples: number[]; done: boolean }>({ start: 0, samples: [], done: false });
  useEffect(() => {
    if (e2e && p.forceSlow && ready) { onSlow('forced'); return; }
    if (e2e || !ready) return;
    const v = evaluateProbe({ firstFrameMs: performance.now() - loadedAt.current });
    if (!v.ok) onSlow(v.reason);
  }, [ready]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (e2e) return;
    const el = gl.domElement;
    const begin = () => { if (!probe.current.start) probe.current.start = performance.now(); };
    el.addEventListener('pointerdown', begin); el.addEventListener('wheel', begin, { passive: true });
    return () => { el.removeEventListener('pointerdown', begin); el.removeEventListener('wheel', begin); };
  }, [gl, e2e]);

  useFrame((_, dt) => {
    // fade the scene roots towards the level's visibility (200 ms, or at once)
    const target = levelVisibility(level);
    let moving = false;
    for (const g of GROUPS) {
      const grp = house.groups[g];
      if (!grp) continue;
      const cur = fade.current[g] ?? 1;
      const tgt = target[g];
      const next = instant ? tgt : Math.abs(tgt - cur) < 0.01 ? tgt : cur + (tgt - cur) * Math.min(1, dt / 0.08);
      if (next !== cur || fade.current[g] === undefined) { fade.current[g] = next; applyFade(grp, next, style); }
      if (next !== tgt) moving = true;
    }
    const tw = tween.current;
    if (tw && orbit) {
      const k = Math.min(1, (performance.now() - tw.t0) / 450);
      const e = easeInOut(k);
      camera.position.lerpVectors(tw.from.p, tw.to.p, e);
      orbit.target.lerpVectors(tw.from.t, tw.to.t, e);
      orbit.update();
      if (k >= 1) tween.current = null; else moving = true;
    }
    layoutRef.current();
    if (moving) invalidate();
    frames.current++;
    if (!ready && frames.current >= 2) setReady(true);
    // render-cost probe: the frame deltas while the user interacts (frames are only rendered on demand, so no rAF loop is needed)
    const pr = probe.current;
    if (pr.start && !pr.done && !e2e) {
      if (dt < 0.25) pr.samples.push(dt * 1000);
      if (performance.now() - pr.start > 2000) { pr.done = true; const v = evaluateProbe({ frameTimesMs: pr.samples }); if (!v.ok) onSlow(v.reason); }
    }
  });

  // keep the controls target inside the house box (+5 m)
  useEffect(() => {
    if (!orbit) return;
    const onChange = () => {
      const t = clampTarget([orbit.target.x, orbit.target.y, orbit.target.z], house.house);
      if (t[0] !== orbit.target.x || t[1] !== orbit.target.y || t[2] !== orbit.target.z) orbit.target.set(...t);
    };
    orbit.addEventListener('change', onChange);
    return () => orbit.removeEventListener('change', onChange);
  }, [orbit, house]);

  // ----- picking: a tap is < 6 px (10 px on touch) and < 350 ms, anything else is an orbit gesture
  const down = useRef<{ x: number; y: number; t: number; id: string | null; lvl: Level | null } | null>(null);
  const roomOf = (e: { object: THREE.Object3D }) => (e.object.userData.room ? e.object.name : null);
  const levelAt = (y: number): Level => (y >= house.levels.OG.floorY - 0.4 ? 'OG' : y >= house.levels.EG.floorY - 0.4 ? 'EG' : 'UG');
  const lastMiss = useRef({ t: 0, x: 0, y: 0 });
  const canvasDown = useRef({ x: 0, y: 0 });
  useEffect(() => {
    const el = gl.domElement;
    const h = (e: PointerEvent) => { canvasDown.current = { x: e.clientX, y: e.clientY }; };
    el.addEventListener('pointerdown', h);
    return () => el.removeEventListener('pointerdown', h);
  }, [gl]);
  const tapSlop = (e: { nativeEvent?: PointerEvent }) => (e.nativeEvent?.pointerType === 'touch' ? 10 : 6);

  // ----- test hook
  useEffect(() => {
    if (!e2e) return;
    const api: HouseApi = {
      renderer: '3d', ready,
      project: (id) => {
        const r = roomById.get(id);
        if (!r) return null;
        camera.updateMatrixWorld();
        const v = new THREE.Vector3(r.centroid[0], r.floorY + 0.02, r.centroid[2]).project(camera);
        if (v.z > 1 || Math.abs(v.x) > 1 || Math.abs(v.y) > 1) return null;
        const rect = gl.domElement.getBoundingClientRect();
        return { x: rect.left + (v.x * 0.5 + 0.5) * rect.width, y: rect.top + (-v.y * 0.5 + 0.5) * rect.height };
      },
      setPreset: (name) => goTo(name === 'overview' || name === 'street' || name === 'garden' || name === 'UG' || name === 'EG' || name === 'OG' ? name : 'overview', true),
      groups: () => Object.fromEntries(GROUPS.map((g) => [g, !!house.groups[g]?.visible])),
      extent: () => {
        // screen extent (px, relative to the canvas) of the selected level's room polygons
        camera.updateMatrixWorld();
        const rs = rooms.filter((r) => level !== 'all' && r.level === level);
        const rect = gl.domElement.getBoundingClientRect();
        const pts = rs.flatMap((r) => r.polygon.map(([x, z]) => new THREE.Vector3(x, r.floorY, z).project(camera)));
        if (!pts.length) return null;
        const xs = pts.map((q) => (q.x * 0.5 + 0.5) * rect.width), ys = pts.map((q) => (-q.y * 0.5 + 0.5) * rect.height);
        return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys), w: rect.width, h: rect.height };
      },
      cut: () => ({
        active: level !== 'all', cutY: cutPlane.constant, floorY: level === 'all' ? 0 : house.levels[level].floorY,
        clipped: house.shell.filter((s) => s.model.some((m) => !!m.clippingPlanes?.length)).length, wallsTotal: house.shell.filter((s) => CUT_MESH.test(s.mesh.name)).length,
      }),
      style: () => (scene.getObjectByName('Site') ? { hiddenSite: house.shell.filter((s) => s.group === 'Site' && !s.mesh.visible).length } : null),
    };
    publishHouseApi(api);
    return () => publishHouseApi(null);
  }, [e2e, ready, roomById, camera, gl, goTo, house, rooms, level, scene, cutPlane]);

  return (
    <>
      <color attach="background" args={[cssColor(style === 'model' ? '--model-bg' : '--surface-2')]} key={`${style}${themeKey}`} />
      <hemisphereLight args={['#ffffff', '#8a8f9c', style === 'model' ? 1.3 : 1.15]} />
      <directionalLight position={[20, 40, 30]} intensity={style === 'model' ? 1.4 : 1.7} />
      <ContactShadow box={house.house} floorY={house.levels.UG.floorY} dark={style === 'model'} />
      <primitive
        object={house.root}
        onPointerDown={(e: any) => {
          const id = roomOf(e);
          const lvl = !id && level === 'all' ? levelAt(e.point.y) : null;
          if (id || lvl) { e.stopPropagation(); down.current = { x: e.clientX, y: e.clientY, t: performance.now(), id, lvl }; }
        }}
        onPointerUp={(e: any) => {
          const d = down.current; down.current = null;
          if (!d || Math.hypot(e.clientX - d.x, e.clientY - d.y) >= tapSlop(e) || performance.now() - d.t >= 350) return;
          if (d.id && roomOf(e) === d.id) { e.stopPropagation(); onOpen(d.id); }
          else if (d.lvl && !roomOf(e)) { e.stopPropagation(); p.setLevel(levelAt(e.point.y)); }
        }}
        onPointerMove={(e: any) => { const id = roomOf(e); if (id !== hover.current) { hover.current = id; setHoverId(id); p.onHover?.(id, e.nativeEvent ?? e); document.body.style.cursor = id || level === 'all' ? 'pointer' : ''; } }}
        onPointerOut={() => { if (hover.current) { hover.current = null; setHoverId(null); p.onHover?.(null); document.body.style.cursor = ''; } }}
      />
      <mesh visible={false} onPointerMissed={(e: any) => {
        // a double tap on the background resets the view; two orbit drags in a row must not (R2-25)
        const moved = Math.hypot(e.clientX - canvasDown.current.x, e.clientY - canvasDown.current.y) >= tapSlop(e);
        const now = performance.now();
        if (!moved && now - lastMiss.current.t < 300 && Math.hypot(e.clientX - lastMiss.current.x, e.clientY - lastMiss.current.y) < 20) goTo(levelPreset(level));
        lastMiss.current = moved ? { t: 0, x: 0, y: 0 } : { t: now, x: e.clientX, y: e.clientY };
      }} />
      {rooms.filter(pickable).map((r) => <RoomOutline key={r.id} room={r} mapped={overlays[r.id] ? overlays[r.id].mapped : true} color={overlays[r.id]?.outline ? cssColor(TINT_VAR[overlays[r.id].outline!]) : cssColor('--plan-wall')} />)}
    </>
  );
}

/** Optional far surroundings (terrain, neighbours, mountains): desktop only, fetched on demand. */
function Surroundings({ style, themeKey }: { style: SceneStyle; themeKey: number }) {
  const gltf = useLoader(GLTFLoader, SITE_GLB_URL, (l) => { l.setMeshoptDecoder(MeshoptDecoder); });
  const originals = useRef(new Map<THREE.Mesh, THREE.Material | THREE.Material[]>());
  useEffect(() => {
    const neutral = new Map<MatClass, THREE.MeshStandardMaterial>();
    gltf.scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.raycast = noRaycast;
      if (!originals.current.has(mesh)) originals.current.set(mesh, mesh.material);
      if (style === 'realistic') { mesh.material = originals.current.get(mesh)!; mesh.visible = true; return; }
      mesh.visible = !/Backdrop_Mountains/.test(mesh.name);
      const mats = Array.isArray(originals.current.get(mesh)) ? (originals.current.get(mesh) as THREE.Material[]) : [originals.current.get(mesh) as THREE.Material];
      const out = mats.map((m) => {
        const cls = classOf(m.name);
        let c = neutral.get(cls);
        if (!c) { c = new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0, color: cls === 'roof' ? ((m as THREE.MeshStandardMaterial).color ?? new THREE.Color('#888')).clone().multiplyScalar(1.1) : cssColor(CLASS_TOKEN[cls]) }); neutral.set(cls, c); }
        return c;
      });
      mesh.material = Array.isArray(mesh.material) ? out : out[0];
    });
    invalidate();
  }, [gltf, style, themeKey]);
  return <primitive object={gltf.scene} />;
}

// ------------------------------------------------------------------ component

function ChipView({ spec, variant, onOpen, register }: { spec: ChipSpec; variant: string; onOpen(): void; register(el: HTMLElement | null): void }) {
  const b = spec.badge;
  return (
    <button ref={register} className="chip3d" data-room={spec.id} data-variant={variant} data-tone={b?.tone ?? 'name'} data-unmapped={spec.unmapped ? 'true' : undefined} data-testid="chip3d"
      aria-label={`${spec.name}${b ? `, ${b.text}` : ''}`} onClick={(e) => { e.stopPropagation(); onOpen(); }}>
      {variant !== 'name' && b && (
        <span className="chip3d-badge">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={ICON_PATHS[b.icon]} /></svg>
          <span className="v">{b.text}</span>
        </span>
      )}
      <span className="nm">{variant === 'short' ? spec.short : spec.name}</span>
    </button>
  );
}

export default function HouseScene(props: HouseSceneProps) {
  const ctl = useRef<SceneControl | null>(null);
  const test = !!props.e2e;
  const hq = !!props.hq;
  const reduced = usePrefersReducedMotion();
  const themeKey = useThemeVersion();
  const labelEls = useRef(new Map<string, HTMLElement>());
  const labelsRoot = useRef<HTMLDivElement>(null);
  const [placed, setPlaced] = useState<Placed[]>([]);
  // dpr follows the device but steps down 2 -> 1.5 when the frame rate drops; never a pixelated image (R2-15)
  const maxDpr = test && !hq ? 1 : Math.min(2, typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1);
  const [dpr, setDpr] = useState(maxDpr);
  useEffect(() => { setDpr(maxDpr); }, [maxDpr]);
  const { rooms: allRooms, label: labelOf, overlays: allOverlays, ctlRef } = props;
  useEffect(() => { ctlRef.current = { goTo: (n) => ctl.current?.goTo(n), reset: () => ctl.current?.reset() }; return () => { ctlRef.current = null; }; }, [ctlRef]);
  const specs = useMemo(() => new Map(allRooms.map((r) => [r.id, chipSpec(r.id, labelOf(r.id), allOverlays[r.id])])), [allRooms, labelOf, allOverlays]);
  const register = (id: string) => (el: HTMLElement | null) => {
    if (el) {
      labelEls.current.set(id, el);
      const pos = (labelsRoot.current as (HTMLElement & { __pos?: React.MutableRefObject<Map<string, { x: number; y: number }>> }) | null)?.__pos?.current.get(id);
      if (pos) el.style.transform = `translate(${pos.x.toFixed(1)}px, ${pos.y.toFixed(1)}px)`;
    } else labelEls.current.delete(id);
  };
  // test hook: the placed chips with their on-screen boxes
  useEffect(() => {
    if (!props.e2e) return;
    const w = window as unknown as { __houseLabels?: () => { id: string; text: string; variant: string; x: number; y: number; w: number; h: number }[] };
    w.__houseLabels = () => [...labelEls.current.entries()].map(([id, el]) => { const r = el.getBoundingClientRect(); return { id, text: el.textContent ?? '', variant: el.dataset.variant ?? '', x: r.left, y: r.top, w: r.width, h: r.height }; });
    return () => { delete w.__houseLabels; };
  }, [props.e2e]);

  return (
    <div className="scene" data-testid="house-scene" data-style={props.style}>
      <Canvas
        aria-hidden="true" frameloop="demand" dpr={dpr} performance={{ min: 0.5 }}
        camera={{ fov: FOV_DEG, near: 0.5, far: props.surroundings ? 90000 : 2000, position: [30, 25, 40] }}
        gl={{ antialias: !test || hq, preserveDrawingBuffer: test, powerPreference: 'high-performance' }}
        style={{ touchAction: 'none' }}
      >
        <OrbitControls makeDefault regress enableDamping={!test && !reduced} dampingFactor={0.1} minPolarAngle={THREE.MathUtils.degToRad(2)} maxPolarAngle={THREE.MathUtils.degToRad(85)} minDistance={5} maxDistance={160} />
        <Suspense fallback={null}>
          <SceneContent {...props} ctl={ctl} labelEls={labelEls} labelsRoot={labelsRoot} specs={specs} onPlaced={setPlaced} themeKey={themeKey} />
          {props.surroundings && <Surroundings style={props.style} themeKey={themeKey} />}
        </Suspense>
        {!test && <PerformanceMonitor onDecline={() => setDpr((d) => Math.max(1.5, Math.min(d, 1.5)))} onIncline={() => setDpr(maxDpr)} flipflops={3} />}
      </Canvas>
      <div className="labels3d" ref={labelsRoot} data-testid="labels3d">
        {placed.map((q) => {
          if (q.id.startsWith('level:')) {
            const l = q.id.slice(6) as Level;
            return <button key={q.id} ref={register(q.id)} className="chip3d summary" data-testid="level-chip" data-level={l} onClick={(e) => { e.stopPropagation(); props.setLevel(l); }}>{l} · {props.summaries[l]}</button>;
          }
          const s = specs.get(q.id);
          return s ? <ChipView key={q.id} spec={s} variant={q.key} onOpen={() => props.onOpen(q.id)} register={register(q.id)} /> : null;
        })}
      </div>
      <div className="scene-overlay">
        <button className="icon-btn sm scene-reset" aria-label="Reset view" onClick={() => ctl.current?.reset()}><Icon name="reset" /></button>
      </div>
      {props.level === 'all' && <div className="scene-hint" data-testid="scene-hint">Tap a floor to open it</div>}
    </div>
  );
}
