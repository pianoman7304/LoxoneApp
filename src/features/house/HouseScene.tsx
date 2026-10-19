import { AdaptiveDpr, Html, OrbitControls } from '@react-three/drei';
import { Canvas, invalidate, useFrame, useLoader, useThree } from '@react-three/fiber';
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { Icon, ICON_PATHS } from '../../components/Icon';
import { evaluateProbe } from '../../lib/house/capability';
import type { RoomOverlay } from '../../lib/house/overlay';
import { GLB_URL, type Level, type ModelRoom, SITE_GLB_URL } from '../../lib/house/rooms';
import { type Box, FOV_DEG, type PresetName, PRESET_LABELS, clampTarget, computePreset, easeInOut, levelVisibility } from './cameraPresets';
import { type HouseApi, publishHouseApi } from './houseApi';
import { TINT_VAR, usePrefersReducedMotion } from './useHouse';

// ------------------------------------------------------------------ model preparation

type GroupName = 'Roof' | 'Level_OG' | 'Level_EG' | 'Level_UG' | 'Site';
const GROUPS: GroupName[] = ['Roof', 'Level_OG', 'Level_EG', 'Level_UG', 'Site'];

interface Prepared {
  root: THREE.Object3D;
  groups: Partial<Record<GroupName, THREE.Object3D>>;
  rooms: Map<string, THREE.Mesh>;
  house: Box;
  levels: Record<Level, { box: Box; floorY: number }>;
  disposables: THREE.Material[];
}

const toBox = (b: THREE.Box3): Box => ({ min: [b.min.x, b.min.y, b.min.z], max: [b.max.x, b.max.y, b.max.z] });
const noRaycast = () => undefined;

/** Clone materials per scene root (they are shared between levels), mute raycasting everywhere but on room meshes. */
function prepare(scene: THREE.Object3D): Prepared {
  scene.updateMatrixWorld(true);
  const groups: Prepared['groups'] = {};
  const byName = new Map<string, THREE.Object3D>();
  scene.traverse((o) => { if (o.name) byName.set(o.name, o); });
  const disposables: THREE.Material[] = [];
  const rooms = new Map<string, THREE.Mesh>();
  for (const g of GROUPS) {
    const root = byName.get(g);
    if (!root) continue;
    groups[g] = root;
    const cache = new Map<THREE.Material, THREE.Material>();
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
      mesh.raycast = noRaycast; // walls, roof and terrain never swallow a tap on a room
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      const cloned = mats.map((m) => {
        let c = cache.get(m);
        if (!c) {
          c = m.clone();
          if (c.transparent) c.depthWrite = false; // glass and water: avoid sorting artefacts with the room tints
          c.userData.base = { opacity: c.opacity, transparent: c.transparent, depthWrite: c.depthWrite };
          cache.set(m, c); disposables.push(c);
        }
        return c;
      });
      mesh.material = Array.isArray(mesh.material) ? cloned : cloned[0];
    });
  }
  const box = new THREE.Box3();
  const boxOf = (...names: GroupName[]) => { box.makeEmpty(); for (const n of names) if (groups[n]) box.expandByObject(groups[n]!); return toBox(box.clone()); };
  const levelBox = (g: GroupName) => boxOf(g);
  const floorY = (l: Level) => { const r = [...rooms.values()].find((m) => m.name.startsWith(`Room_${l}_`)); return r ? (r.userData.floorY ?? new THREE.Box3().setFromObject(r).min.y) : 0; };
  return {
    root: scene, groups, rooms, disposables,
    house: boxOf('Level_UG', 'Level_EG', 'Level_OG', 'Roof'),
    levels: { UG: { box: levelBox('Level_UG'), floorY: floorY('UG') }, EG: { box: levelBox('Level_EG'), floorY: floorY('EG') }, OG: { box: levelBox('Level_OG'), floorY: floorY('OG') } },
  };
}

function applyFade(group: THREE.Object3D, f: number): void {
  group.visible = f > 0.01;
  group.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || mesh.userData.room) return;
    for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      const b = m.userData.base as { opacity: number; transparent: boolean; depthWrite: boolean } | undefined;
      if (!b) continue;
      m.opacity = b.opacity * f;
      m.transparent = b.transparent || f < 0.999;
      m.depthWrite = f >= 0.999 && b.depthWrite;
    }
  });
}

const cssColor = (token: string): THREE.Color => {
  const v = getComputedStyle(document.documentElement).getPropertyValue(token).trim() || '#8a94a6';
  return new THREE.Color(v);
};

// ------------------------------------------------------------------ props

export interface HouseSceneProps {
  rooms: ModelRoom[];
  level: 'all' | Level;
  setLevel(l: 'all' | Level): void;
  overlays: Record<string, RoomOverlay>;
  label(id: string): string;
  highlightId?: string | null;
  focusId?: string | null;
  onOpen(id: string): void;
  onHover?(id: string | null, e?: React.PointerEvent): void;
  resetTick?: number;
  e2e?: boolean;
  /** test only (with e2e): behave as if the performance probe had failed */
  forceSlow?: boolean;
  /** the performance probe failed: the caller switches to the 2D plan */
  onSlow(reason: string): void;
  surroundings?: boolean;
  [k: string]: unknown;
}

// ------------------------------------------------------------------ inner scene

function SceneContent(p: HouseSceneProps & { mountedAt: number; ctl: React.MutableRefObject<{ goTo(n: PresetName): void; reset(): void } | null> }) {
  const { rooms, level, overlays, highlightId, focusId, onOpen, e2e, onSlow, resetTick } = p;
  const gltf = useLoader(GLTFLoader, GLB_URL, (loader) => { loader.setMeshoptDecoder(MeshoptDecoder); });
  const house = useMemo(() => prepare(gltf.scene), [gltf]);
  const reduced = usePrefersReducedMotion();
  const instant = reduced || !!e2e;
  const { camera, gl, controls, size } = useThree();
  const orbit = controls as unknown as { target: THREE.Vector3; update(): void; addEventListener(t: string, f: () => void): void; removeEventListener(t: string, f: () => void): void; enabled: boolean } | null;
  const aspect = size.width / Math.max(1, size.height);
  const fade = useRef<Record<string, number>>({});
  const tween = useRef<{ t0: number; from: { p: THREE.Vector3; t: THREE.Vector3 }; to: { p: THREE.Vector3; t: THREE.Vector3 } } | null>(null);
  const hover = useRef<string | null>(null);
  const [hoverId, setHoverId] = useState<string | null>(null);
  const frames = useRef(0);
  const [ready, setReady] = useState(false);
  const lastLevel = useRef<string | null>(null);
  const roomById = useMemo(() => new Map(rooms.map((r) => [r.id, r])), [rooms]);

  useEffect(() => () => { house.disposables.forEach((m) => m.dispose()); }, [house]);

  // ----- camera
  const poseFor = useCallback((name: PresetName) => computePreset(name, { house: house.house, levels: house.levels, aspect, level: level === 'all' ? 'EG' : level }), [house, aspect, level]);
  const goTo = useCallback((name: PresetName, instantly = instant) => {
    const pose = poseFor(name);
    const to = { p: new THREE.Vector3(...pose.position), t: new THREE.Vector3(...pose.target) };
    if (instantly || !orbit) {
      camera.position.copy(to.p);
      if (orbit) { orbit.target.copy(to.t); orbit.update(); } else camera.lookAt(to.t);
      tween.current = null;
    } else tween.current = { t0: performance.now(), from: { p: camera.position.clone(), t: orbit.target.clone() }, to };
    invalidate();
  }, [poseFor, camera, orbit, instant]);
  const levelPreset = (l: 'all' | Level): PresetName => (l === 'all' ? 'overview' : l);
  useEffect(() => { p.ctl.current = { goTo: (n) => goTo(n), reset: () => goTo(levelPreset(level)) }; return () => { p.ctl.current = null; }; });

  // first placement (no tween) and level changes
  useEffect(() => {
    if (!orbit) return;
    const first = lastLevel.current === null;
    lastLevel.current = level;
    goTo(levelPreset(level), first || instant);
  }, [level, orbit]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (resetTick && orbit) goTo(levelPreset(level)); }, [resetTick]); // eslint-disable-line react-hooks/exhaustive-deps

  // keyboard focus in the room list: pan to the room (no motion with reduced motion)
  useEffect(() => {
    if (!focusId || reduced || !orbit) return;
    const r = roomById.get(focusId);
    if (!r) return;
    const target = new THREE.Vector3(r.centroid[0], r.floorY, r.centroid[2]);
    const offset = camera.position.clone().sub(orbit.target);
    tween.current = { t0: performance.now(), from: { p: camera.position.clone(), t: orbit.target.clone() }, to: { p: target.clone().add(offset), t: target } };
    invalidate();
  }, [focusId]); // eslint-disable-line react-hooks/exhaustive-deps

  // ----- level peel + tint + frame loop
  const pickable = useCallback((r: ModelRoom) => (level === 'all' ? r.level === 'OG' : r.level === level), [level]);
  const paint = useCallback(() => {
    for (const r of rooms) {
      const mesh = house.rooms.get(r.id);
      if (!mesh) continue;
      const m = mesh.material as THREE.MeshStandardMaterial;
      const can = pickable(r);
      mesh.raycast = can ? THREE.Mesh.prototype.raycast : noRaycast;
      const o = overlays[r.id];
      const hl = highlightId === r.id || focusId === r.id || hoverId === r.id;
      if (!can) { m.opacity = 0; mesh.visible = false; continue; }
      mesh.visible = true;
      const col = o?.tint ? cssColor(TINT_VAR[o.tint]) : cssColor('--plan-line');
      m.color.copy(col); m.emissive.copy(col); m.emissiveIntensity = hl ? 0.6 : 0.25;
      m.opacity = Math.min(0.92, (o?.tint ? 0.22 + o.intensity * 0.7 : 0.1) + (hl ? 0.25 : 0));
    }
    invalidate();
  }, [rooms, house, overlays, highlightId, focusId, hoverId, pickable]);
  useEffect(() => { paint(); }, [paint]);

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
      if (next !== cur || fade.current[g] === undefined) { fade.current[g] = next; applyFade(grp, next); }
      if (next !== tgt) moving = true;
    }
    // camera tween
    const tw = tween.current;
    if (tw && orbit) {
      const k = Math.min(1, (performance.now() - tw.t0) / 450);
      const e = easeInOut(k);
      camera.position.lerpVectors(tw.from.p, tw.to.p, e);
      orbit.target.lerpVectors(tw.from.t, tw.to.t, e);
      orbit.update();
      if (k >= 1) tween.current = null; else moving = true;
    }
    if (moving) invalidate();
    frames.current++;
    if (!ready && frames.current >= 2) setReady(true);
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

  // ----- picking: a tap is < 6 px and < 350 ms, anything else is an orbit gesture
  const down = useRef<{ x: number; y: number; t: number; id: string } | null>(null);
  const roomOf = (e: { object: THREE.Object3D }) => (e.object.userData.room ? e.object.name : null);
  const lastMiss = useRef(0);

  // ----- performance probe (off in test mode): first frame within 1.5 s, average frame time <= 33 ms in the first 2 s of interaction
  useEffect(() => {
    if (e2e && p.forceSlow && ready) { onSlow('forced'); return; }
    if (e2e || !ready) return;
    const v = evaluateProbe({ firstFrameMs: performance.now() - p.mountedAt });
    if (!v.ok) onSlow(v.reason);
  }, [ready]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (e2e) return;
    const el = gl.domElement;
    let start = 0, last = 0, done = false, raf = 0;
    const samples: number[] = [];
    const begin = () => { if (!start) start = performance.now(); };
    const loop = (now: number) => {
      if (start && !done) {
        if (last && now - last < 250) samples.push(now - last); // ignore pauses (hidden tab)
        last = now;
        if (now - start > 2000) { done = true; const v = evaluateProbe({ frameTimesMs: samples }); if (!v.ok) onSlow(v.reason); }
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    el.addEventListener('pointerdown', begin); el.addEventListener('wheel', begin, { passive: true });
    return () => { cancelAnimationFrame(raf); el.removeEventListener('pointerdown', begin); el.removeEventListener('wheel', begin); };
  }, [gl, e2e, onSlow]);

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
      setPreset: (name) => goTo(name, true),
      groups: () => Object.fromEntries(GROUPS.map((g) => [g, !!house.groups[g]?.visible])),
    };
    publishHouseApi(api);
    return () => publishHouseApi(null);
  }, [e2e, ready, roomById, camera, gl, goTo, house]);

  // ----- badges
  const showBadge = (r: ModelRoom) => (level === 'all' ? r.level === 'OG' || hoverId === r.id || focusId === r.id : r.level === level);

  return (
    <>
      <color attach="background" args={[cssColor('--surface-2')]} />
      <hemisphereLight args={['#ffffff', '#8a8f9c', 1.15]} />
      <directionalLight position={[20, 40, 30]} intensity={1.7} />
      <primitive
        object={house.root}
        onPointerDown={(e: any) => { const id = roomOf(e); if (id) { e.stopPropagation(); down.current = { x: e.clientX, y: e.clientY, t: performance.now(), id }; } }}
        onPointerUp={(e: any) => {
          const d = down.current; down.current = null;
          const id = roomOf(e);
          if (d && id && d.id === id && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 6 && performance.now() - d.t < 350) { e.stopPropagation(); onOpen(id); }
        }}
        onPointerMove={(e: any) => { const id = roomOf(e); if (id !== hover.current) { hover.current = id; setHoverId(id); p.onHover?.(id, e.nativeEvent ?? e); document.body.style.cursor = id ? 'pointer' : ''; } }}
        onPointerOut={() => { if (hover.current) { hover.current = null; setHoverId(null); p.onHover?.(null); document.body.style.cursor = ''; } }}
      />
      <mesh visible={false} onPointerMissed={() => { const now = performance.now(); if (now - lastMiss.current < 300) goTo(levelPreset(level)); lastMiss.current = now; }} />
      {rooms.filter(showBadge).map((r) => {
        const o = overlays[r.id];
        if (!o?.badge) return null;
        return (
          <Html key={r.id} position={[r.centroid[0], r.floorY + 0.35, r.centroid[2]]} center distanceFactor={12} zIndexRange={[10, 0]}>
            <button className="badge3d" data-tone={o.badge.tone} tabIndex={-1} onClick={() => onOpen(r.id)}>
              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={ICON_PATHS[o.badge.icon]} /></svg>
              {o.badge.text}
            </button>
          </Html>
        );
      })}
    </>
  );
}

/** Optional far surroundings (terrain, neighbours, mountains): desktop only, fetched on demand. */
function Surroundings() {
  const gltf = useLoader(GLTFLoader, SITE_GLB_URL, (l) => { l.setMeshoptDecoder(MeshoptDecoder); });
  useEffect(() => { gltf.scene.traverse((o) => { (o as THREE.Mesh).raycast = noRaycast; }); invalidate(); }, [gltf]);
  return <primitive object={gltf.scene} />;
}

// ------------------------------------------------------------------ component

export default function HouseScene(props: HouseSceneProps) {
  const mountedAt = useRef(performance.now());
  const ctl = useRef<{ goTo(n: PresetName): void; reset(): void } | null>(null);
  const test = !!props.e2e;
  const reduced = usePrefersReducedMotion();
  return (
    <div className="scene" data-testid="house-scene">
      <Canvas
        aria-hidden="true" frameloop="demand" dpr={test ? 1 : [1, 2]} performance={{ min: 0.5 }}
        camera={{ fov: FOV_DEG, near: 0.5, far: props.surroundings ? 90000 : 2000, position: [30, 25, 40] }}
        gl={{ antialias: !test, preserveDrawingBuffer: test, powerPreference: 'high-performance' }}
        style={{ touchAction: 'none' }}
      >
        <OrbitControls makeDefault regress enableDamping={!test && !reduced} dampingFactor={0.1} minPolarAngle={THREE.MathUtils.degToRad(2)} maxPolarAngle={THREE.MathUtils.degToRad(85)} minDistance={8} maxDistance={70} />
        <Suspense fallback={null}>
          <SceneContent {...props} mountedAt={mountedAt.current} ctl={ctl} />
          {props.surroundings && <Surroundings />}
        </Suspense>
        <AdaptiveDpr pixelated />
      </Canvas>
      <div className="scene-overlay">
        <div className="seg scene-presets" role="group" aria-label="Camera">
          {(Object.keys(PRESET_LABELS) as (keyof typeof PRESET_LABELS)[]).map((k) => (
            <button key={k} onClick={() => ctl.current?.goTo(k)}>{PRESET_LABELS[k]}</button>
          ))}
        </div>
        <button className="icon-btn sm scene-reset" aria-label="Reset view" onClick={() => ctl.current?.reset()}><Icon name="reset" /></button>
      </div>
      {props.level === 'all' && <div className="scene-hint" data-testid="scene-hint">Pick a floor to explore its rooms</div>}
    </div>
  );
}
