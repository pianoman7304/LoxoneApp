import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useApp } from '../../app/appStore';
import { useHouseMapping } from '../../app/house';
import { useDerived, useStatesReady } from '../../app/hooks';
import { type Capabilities, type Renderer, decideRenderer, detectCapabilities } from '@bramasole/core/house/capability';
import type { LoxRoomRef } from '@bramasole/core/house/mapping';
import { type HouseMode, type RoomOverlay, computeOverlay } from '@bramasole/core/house/overlay';
import { displayRoomName } from '@bramasole/core/house/names';
import type { Level, ModelRoom } from '@bramasole/core/house/rooms';

export const TINT_VAR: Record<string, string> = {
  good: '--tint-good', fine: '--tint-fine', on: '--tint-on', cold: '--tint-cold', warm: '--tint-warm', neutral: '--tint-neutral', 'band-1': '--tint-band-1', 'band-2': '--tint-band-2', 'band-3': '--tint-band-3',
  'band-4': '--tint-band-4', 'band-5': '--tint-band-5', shade: '--tint-shade', warn: '--tint-warn', alert: '--tint-alert',
};

/** CSS fill for a room: the tint mixed into the plan's room colour by `intensity`. */
export function roomFill(o: RoomOverlay | undefined): string {
  if (!o?.tint) return 'var(--plan-room)';
  return `color-mix(in srgb, var(${TINT_VAR[o.tint]}) ${Math.round(Math.max(0.12, o.intensity) * 100)}%, var(--plan-room))`;
}

export function usePrefersReducedMotion(): boolean {
  const [r, setR] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!mq) return;
    const h = () => setR(mq.matches);
    mq.addEventListener('change', h);
    return () => mq.removeEventListener('change', h);
  }, []);
  return r;
}

export function planOrder(rooms: ModelRoom[]): ModelRoom[] {
  return [...rooms].sort((a, b) => a.centroid[2] - b.centroid[2] || a.centroid[0] - b.centroid[0]);
}

export interface HouseData {
  modelRooms: ModelRoom[] | null;
  effective: Map<string, LoxRoomRef>;
  overlays: Record<string, RoomOverlay>;
  /** label for a model room: the Loxone name when linked (matches the Rooms tab), else the model name */
  label(id: string): string;
  mode: HouseMode;
  level: 'all' | Level;
  renderer: Renderer;
  rendererPref: 'auto' | '3d' | '2d';
  e2e: boolean;
  /** `?hq=1` (review shots): the 3D scene renders at dpr 2 with anti-aliasing even in test mode */
  hq: boolean;
}

/** Everything the House screens share: mapping, live overlays, controls, renderer decision. */
export function useHouseData(): HouseData {
  const model = useApp((s) => s.model)!;
  const house = useApp((s) => s.settings.house);
  const [sp] = useSearchParams();
  const { modelRooms, effective } = useHouseMapping();
  const e2e = sp.get('e2e') === '1';
  const hq = sp.get('hq') === '1';
  const q = sp.get('renderer');
  const rendererPref = q === '2d' || q === '3d' ? q : house.renderer;
  const mode = (['lights', 'climate', 'air', 'shading', 'security'] as const).find((m) => m === sp.get('mode')) ?? house.mode;
  const level = (['all', 'UG', 'EG', 'OG'] as const).find((l) => l === sp.get('level')) ?? house.level;

  const controls = useMemo(() => [...effective.values()].flatMap((l) => model.controlsInRoom(l.uuid)).concat(model.topLevelControls.filter((c) => c.type === 'Alarm')), [effective, model]);
  const ready = useStatesReady();
  const computed = useDerived(controls, (read) => (modelRooms ? computeOverlay({ structure: model, read, modelRooms: modelRooms.map((m) => ({ id: m.id, displayName: m.displayName, areaM2: m.areaM2 })), mapping: effective, mode }) : {}), [modelRooms, effective, mode]);

  // before the first states arrive every room is "waiting for data": no tint, no badge (a default is not a fact, P0-6)
  const overlays = useMemo<Record<string, RoomOverlay>>(() => {
    if (ready || !modelRooms) return computed;
    return Object.fromEntries(modelRooms.map((m) => [m.id, { tint: null, intensity: 0, badge: null, mapped: effective.has(m.id), aria: `${m.displayName}, waiting for data` } satisfies RoomOverlay]));
  }, [ready, computed, modelRooms, effective]);
  const caps = useMemo<Capabilities>(() => detectCapabilities(house.perfFallback), [house.perfFallback]);
  const renderer = decideRenderer(caps, rendererPref);
  // the Loxone name (trimmed, level prefix stripped) when the link is 1:1; with several model rooms on one Loxone room each keeps its own name
  const label = useCallback((id: string) => {
    const lox = effective.get(id);
    const own = modelRooms?.find((m) => m.id === id)?.displayName ?? id;
    if (!lox) return displayRoomName(own);
    const shared = [...effective.values()].filter((l) => l.uuid === lox.uuid).length > 1;
    return displayRoomName(shared ? own : lox.name);
  }, [effective, modelRooms]);
  return { modelRooms, effective, overlays, label, mode, level, renderer, rendererPref, e2e, hq };
}

export interface RoomActions {
  /** id of the room that was just tapped (150 ms tap feedback before navigating) */
  highlight: string | null;
  /** model room the unmapped sheet is open for */
  unmapped: string | null;
  open(id: string): void;
  closeUnmapped(): void;
  linkNow(id: string): void;
  notLoxone(id: string): void;
}

/** Tap on a room: a linked room opens its page (after a 150 ms highlight), an unlinked one asks to link it. */
export function useRoomActions(effective: Map<string, LoxRoomRef>): RoomActions {
  const nav = useNavigate();
  const [highlight, setHighlight] = useState<string | null>(null);
  const [unmapped, setUnmapped] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const open = useCallback((id: string) => {
    const lox = effective.get(id);
    if (!lox) { setUnmapped(id); return; }
    setHighlight(id);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => { setHighlight(null); nav(`/rooms/${lox.uuid}`); }, 150);
  }, [effective, nav]);
  return {
    highlight, unmapped, open,
    closeUnmapped: () => setUnmapped(null),
    linkNow: (id) => { setUnmapped(null); nav(`/house/map?room=${encodeURIComponent(id)}`); },
    notLoxone: (id) => { const s = useApp.getState(); s.setHouse({ map: { ...s.settings.house.map, [id]: null } }); setUnmapped(null); },
  };
}
