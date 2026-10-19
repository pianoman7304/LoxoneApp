import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ICON_PATHS, Icon } from '../../components/Icon';
import type { Badge, HouseMode, RoomOverlay } from '../../lib/house/overlay';
import { type Level, type ModelRoom, levelViewBox, planUrl, polygonBounds, polygonPath } from '../../lib/house/rooms';
import { planOrder, roomFill, usePrefersReducedMotion } from './useHouse';

// ------------------------------------------------------------------ walls from floorplan_{L}.svg

interface Walls { outer: string | null; partitions: string[] }
const wallCache = new Map<Level, Promise<Walls | null>>();

/** Copies only `<path d>` of the outer and partition walls (never injects the fetched markup). */
export function parseWalls(svgText: string): Walls {
  const doc = new DOMParser().parseFromString(svgText, 'image/svg+xml');
  const outer = doc.getElementById('outer-walls')?.getAttribute('d') ?? null;
  const partitions = [...doc.querySelectorAll('path.pwall')].map((p) => p.getAttribute('d') ?? '').filter(Boolean);
  return { outer, partitions };
}

function loadWalls(level: Level): Promise<Walls | null> {
  let p = wallCache.get(level);
  if (!p) {
    p = fetch(planUrl(level)).then((r) => (r.ok ? r.text() : null)).then((t) => (t ? parseWalls(t) : null)).catch(() => null);
    wallCache.set(level, p);
  }
  return p;
}

function useWalls(level: Level): Walls | null {
  const [w, setW] = useState<Walls | null>(null);
  useEffect(() => { let off = false; void loadWalls(level).then((x) => { if (!off) setW(x); }); return () => { off = true; }; }, [level]);
  return w;
}

// ------------------------------------------------------------------ pan and zoom by viewBox

interface VB { x: number; y: number; w: number; h: number }
const MAX_ZOOM = 6;

function usePanZoom(base: VB, svgRef: React.RefObject<SVGSVGElement | null>) {
  const [vb, setVb] = useState<VB>(base);
  const baseKey = `${base.x}|${base.y}|${base.w}|${base.h}`;
  useEffect(() => { setVb(base); }, [baseKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const moved = useRef(false);
  const pts = useRef(new Map<number, { x: number; y: number }>());
  const down = useRef<{ x: number; y: number } | null>(null);
  const z = base.w / vb.w;

  const zoomAt = useCallback((factor: number, cx: number, cy: number) => {
    setVb((v) => {
      const w = Math.min(base.w, Math.max(base.w / MAX_ZOOM, v.w / factor));
      const r = w / v.w;
      const h = w * (base.h / base.w);
      return clamp({ x: cx - (cx - v.x) * r, y: cy - (cy - v.y) * r, w, h }, base);
    });
  }, [base]);

  const toUnits = (clientX: number, clientY: number, v: VB) => {
    const rect = svgRef.current!.getBoundingClientRect();
    return { x: v.x + ((clientX - rect.left) / rect.width) * v.w, y: v.y + ((clientY - rect.top) / rect.height) * v.h };
  };

  const handlers = {
    onPointerDown: (e: React.PointerEvent) => {
      pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pts.current.size === 1) { down.current = { x: e.clientX, y: e.clientY }; moved.current = false; } else moved.current = true;
    },
    onPointerMove: (e: React.PointerEvent) => {
      const prev = pts.current.get(e.pointerId);
      if (!prev || !svgRef.current) return;
      const cur = { x: e.clientX, y: e.clientY };
      if (pts.current.size === 2) {
        const [a, b] = [...pts.current.values()];
        const oa = a === prev ? cur : a, ob = b === prev ? cur : b;
        const d0 = Math.hypot(a.x - b.x, a.y - b.y), d1 = Math.hypot(oa.x - ob.x, oa.y - ob.y);
        pts.current.set(e.pointerId, cur);
        if (d0 > 0 && d1 > 0) { const m = toUnits((oa.x + ob.x) / 2, (oa.y + ob.y) / 2, vb); zoomAt(d1 / d0, m.x, m.y); }
        moved.current = true;
        return;
      }
      pts.current.set(e.pointerId, cur);
      if (z <= 1.001) return;
      if (!moved.current && down.current && Math.hypot(cur.x - down.current.x, cur.y - down.current.y) < 6) return;
      moved.current = true;
      const rect = svgRef.current.getBoundingClientRect();
      const dx = ((cur.x - prev.x) / rect.width) * vb.w, dy = ((cur.y - prev.y) / rect.height) * vb.h;
      setVb((v) => clamp({ ...v, x: v.x - dx, y: v.y - dy }, base));
    },
    onPointerUp: (e: React.PointerEvent) => { pts.current.delete(e.pointerId); },
    onPointerCancel: (e: React.PointerEvent) => { pts.current.delete(e.pointerId); },
    onClickCapture: (e: React.MouseEvent) => { if (moved.current) { e.stopPropagation(); e.preventDefault(); moved.current = false; } },
  };

  const center = () => ({ x: vb.x + vb.w / 2, y: vb.y + vb.h / 2 });
  return {
    vb, z, handlers, moved,
    zoomIn: () => { const c = center(); zoomAt(2, c.x, c.y); },
    zoomOut: () => { const c = center(); zoomAt(0.5, c.x, c.y); },
    reset: () => setVb(base),
    toggleAt: (clientX: number, clientY: number) => { if (z > 1.2) setVb(base); else { const p = toUnits(clientX, clientY, vb); zoomAt(2, p.x, p.y); } },
    zoomAt, toUnits,
  };
}

function clamp(v: VB, base: VB): VB {
  const mx = base.w * 0.1, my = base.h * 0.1;
  return { ...v, x: Math.min(base.x + base.w + mx - v.w, Math.max(base.x - mx, v.x)), y: Math.min(base.y + base.h + my - v.h, Math.max(base.y - my, v.y)) };
}

// ------------------------------------------------------------------ badge

const TONE_VAR: Record<Badge['tone'], string> = { neutral: '--plan-line', on: '--tint-on', warn: '--tint-warn', alert: '--tint-alert', moving: '--accent', cold: '--tint-cold', warm: '--tint-warm' };

function PlanBadge({ badge }: { badge: Badge }) {
  const w = Math.max(40, 30 + badge.text.length * 7.2 + (badge.auto ? 10 : 0));
  return (
    <g className="plan-badge" aria-hidden="true">
      <rect x={-w / 2} y={7} width={w} height={22} rx={11} fill="var(--surface)" stroke={`var(${TONE_VAR[badge.tone]})`} strokeWidth={1.5} />
      <svg x={-w / 2 + 6} y={11} width={14} height={14} viewBox="0 0 24 24" fill="none" stroke={`var(${TONE_VAR[badge.tone]})`} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><path d={ICON_PATHS[badge.icon]} /></svg>
      <text x={-w / 2 + 24} y={22.5} fontSize={12} fontWeight={700} fill="var(--text)" className="plan-badge-text">{badge.text}</text>
      {badge.auto && <circle cx={w / 2 - 7} cy={12} r={3} fill="var(--accent)" />}
    </g>
  );
}

// ------------------------------------------------------------------ one level

export interface LevelPlanProps {
  level: Level;
  rooms: ModelRoom[];
  overlays: Record<string, RoomOverlay>;
  label(id: string): string;
  mode: HouseMode;
  highlightId?: string | null;
  focusId?: string | null;
  onOpen(id: string): void;
  onHover?(id: string | null, e?: React.PointerEvent): void;
  /** zoom controls (buttons) */
  controls?: boolean;
  /** Esc: bumps this counter to reset the zoom */
  resetTick?: number;
  title?: string;
}

const FOCUSED_Z = 2.2;

export function LevelPlan({ level, rooms, overlays, label, highlightId, focusId, onOpen, onHover, controls = true, title, resetTick }: LevelPlanProps) {
  const base = useMemo(() => levelViewBox(rooms, level), [rooms, level]);
  const svgRef = useRef<SVGSVGElement>(null);
  const walls = useWalls(level);
  const reduced = usePrefersReducedMotion();
  const pz = usePanZoom(base, svgRef);
  const [px, setPx] = useState(20); // screen px per model metre
  useLayoutEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    // the SVG is letterboxed (preserveAspectRatio meet) when max-height applies: the scale is the smaller of the two
    const set = () => { const r = el.getBoundingClientRect(); if (r.width > 0 && r.height > 0) setPx(Math.min(r.width / pz.vb.w, r.height / pz.vb.h)); };
    set();
    const ro = new ResizeObserver(set);
    ro.observe(el);
    return () => ro.disconnect();
  }, [pz.vb.w, pz.vb.h]);

  // keyboard focus pans/zooms to the room (no animation either way)
  const focusRoom = rooms.find((r) => r.id === focusId);
  useEffect(() => {
    if (!focusRoom) return;
    const [cx, , cz] = focusRoom.centroid;
    if (pz.z < FOCUSED_Z - 0.01) pz.zoomAt(FOCUSED_Z / pz.z, cx, cz);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusRoom?.id]);

  useEffect(() => { if (resetTick) pz.reset(); }, [resetTick]); // eslint-disable-line react-hooks/exhaustive-deps
  const ordered = useMemo(() => planOrder(rooms), [rooms]);

  return (
    <div className="plan-wrap" data-level={level}>
      {title && <div className="plan-title">{title}</div>}
      <svg
        ref={svgRef} className="plan" viewBox={`${pz.vb.x} ${pz.vb.y} ${pz.vb.w} ${pz.vb.h}`} role="group" aria-label={`Floor plan ${level}`}
        style={{ touchAction: pz.z > 1.001 ? 'none' : 'pan-y', aspectRatio: `${base.w} / ${base.h}` }}
        {...pz.handlers}
        onDoubleClick={(e) => { if (!(e.target as Element).closest('[data-room]')) pz.toggleAt(e.clientX, e.clientY); }}
        data-testid={`plan-${level}`}
      >
        <g className="plan-walls" aria-hidden="true">
          {walls?.outer && <path d={walls.outer} fill="var(--plan-wall)" fillRule="evenodd" />}
          {walls?.partitions.map((d, i) => <path key={i} d={d} fill="none" stroke="var(--plan-wall)" strokeWidth={0.14} strokeLinecap="square" />)}
        </g>
        <g className="plan-rooms">
          {ordered.map((r) => {
            const o = overlays[r.id];
            const hl = highlightId === r.id || focusId === r.id;
            return (
              <g key={r.id} className="plan-room" data-pulse={o?.pulse && !reduced ? 'true' : undefined} data-ring={o?.ring && !reduced ? 'true' : undefined}
                onClick={() => onOpen(r.id)}
                onPointerEnter={(e) => onHover?.(r.id, e)} onPointerMove={(e) => onHover?.(r.id, e)} onPointerLeave={() => onHover?.(null)}>
                <path
                  d={polygonPath(r.polygon)} data-room={r.id} data-mapped={o?.mapped ? 'true' : 'false'} role="button" tabIndex={0} aria-label={o?.aria ?? r.displayName}
                  className={`room-shape${hl ? ' is-hl' : ''}`} fill={roomFill(o)} stroke="var(--plan-line)" strokeWidth={1.2} vectorEffect="non-scaling-stroke" strokeLinejoin="round"
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(r.id); } }}
                />
                {/* minimum hit area: a 12 px invisible stroke around the room */}
                <path d={polygonPath(r.polygon)} fill="none" stroke="transparent" strokeWidth={12} vectorEffect="non-scaling-stroke" strokeLinejoin="round" aria-hidden="true" />
              </g>
            );
          })}
        </g>
        <g className="plan-overlay" pointerEvents="none" aria-hidden="true">
          {ordered.map((r) => {
            const o = overlays[r.id];
            const b = polygonBounds([r.polygon]);
            const text = label(r.id);
            const maxChars = Math.max(3, Math.floor(((b.maxX - b.minX) * px * 0.92) / 6.6));
            const short = text.length > maxChars ? `${text.slice(0, Math.max(2, maxChars - 1))}…` : text;
            const showLabel = r.areaM2 >= 3 && (b.maxX - b.minX) * px > 26;
            return (
              <g key={r.id} transform={`translate(${r.centroid[0]} ${r.centroid[2]}) scale(${1 / px})`}>
                {showLabel && <text className="plan-label" y={o?.badge ? -3 : 4} fontSize={12} textAnchor="middle">{short}</text>}
                {o?.badge && (b.maxX - b.minX) * px > 34 && <PlanBadge badge={o.badge} />}
              </g>
            );
          })}
        </g>
      </svg>
      {controls && (
        <div className="plan-zoom" role="group" aria-label="Zoom">
          <button className="icon-btn sm" aria-label="Zoom in" onClick={pz.zoomIn}><Icon name="zoomin" /></button>
          <button className="icon-btn sm" aria-label="Zoom out" onClick={pz.zoomOut} disabled={pz.z <= 1.001}><Icon name="zoomout" /></button>
          <button className="icon-btn sm" aria-label="Reset zoom" onClick={pz.reset} disabled={pz.z <= 1.001}><Icon name="reset" /></button>
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ the 2D renderer

export interface FloorPlan2DProps extends Omit<LevelPlanProps, 'level' | 'rooms' | 'title'> {
  rooms: ModelRoom[];
  level: 'all' | Level;
  /** publishes the projection helper for tests */
  onReady?(project: (roomId: string) => { x: number; y: number } | null): void;
}

/**
 * The phone default and the loading state of the 3D scene: a plan built from rooms.json polygons, with the
 * wall outlines taken from floorplan_{L}.svg. "All" shows the levels stacked.
 */
export function FloorPlan2D({ rooms, level, onReady, ...rest }: FloorPlan2DProps) {
  const host = useRef<HTMLDivElement>(null);
  const levels: Level[] = level === 'all' ? ['OG', 'EG', 'UG'] : [level];
  const project = useCallback((id: string) => {
    const path = host.current?.querySelector<SVGPathElement>(`[data-room="${CSS.escape(id)}"]`);
    const svg = path?.ownerSVGElement;
    const room = rooms.find((r) => r.id === id);
    const ctm = svg?.getScreenCTM();
    if (!svg || !room || !ctm) return null;
    const p = new DOMPoint(room.centroid[0], room.centroid[2]).matrixTransform(ctm);
    const r = svg.getBoundingClientRect();
    return p.x >= r.left && p.x <= r.right && p.y >= r.top && p.y <= r.bottom ? { x: p.x, y: p.y } : null;
  }, [rooms]);
  useEffect(() => { onReady?.(project); }, [onReady, project]);
  return (
    <div className="plan-stack" ref={host} data-testid="floor-plan-2d" data-level={level}>
      {levels.map((l) => <LevelPlan key={l} level={l} rooms={rooms.filter((r) => r.level === l)} title={level === 'all' ? `${l} · ${{ UG: 'Basement', EG: 'Ground floor', OG: 'Upper floor' }[l]}` : undefined} {...rest} />)}
    </div>
  );
}
