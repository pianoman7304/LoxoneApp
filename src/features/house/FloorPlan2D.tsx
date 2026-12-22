import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ICON_PATHS } from '../../components/Icon';
import type { Badge, HouseMode, RoomOverlay } from '@bramasole/core/house/overlay';
import { boundsOf, pickPolygon } from '@bramasole/core/house/geometry';
import { type LabelFit, fitLabel } from '@bramasole/core/house/labelFit';
import { type Level, type ModelRoom, levelViewBox, planUrl, polygonPath } from '@bramasole/core/house/rooms';
import { measureText } from '../../lib/text';
import { TINT_VAR, planOrder, roomFill, usePrefersReducedMotion } from './useHouse';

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

  // the SVG is letterboxed (preserveAspectRatio meet) inside the stage: map client px to model units through its CTM, not through its box
  const toUnits = (clientX: number, clientY: number, v: VB) => {
    const svg = svgRef.current!;
    const ctm = svg.getScreenCTM();
    if (ctm) { const p = new DOMPoint(clientX, clientY).matrixTransform(ctm.inverse()); return { x: p.x, y: p.y }; }
    const rect = svg.getBoundingClientRect();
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
      const scale = Math.min(rect.width / vb.w, rect.height / vb.h);
      const dx = (cur.x - prev.x) / scale, dy = (cur.y - prev.y) / scale;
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
      <rect x={-w / 2} y={0} width={w} height={22} rx={11} fill="var(--surface)" stroke={`var(${TONE_VAR[badge.tone]})`} strokeWidth={1.5} />
      <svg x={-w / 2 + 6} y={4} width={14} height={14} viewBox="0 0 24 24" fill="none" stroke={`var(${TONE_VAR[badge.tone]})`} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><path d={ICON_PATHS[badge.icon]} /></svg>
      <text x={-w / 2 + 24} y={15.5} fontSize={12} fontWeight={700} fill="var(--text)" className="plan-badge-text">{badge.text}</text>
      {badge.auto && <circle cx={w / 2 - 7} cy={5} r={3} fill="var(--accent)" />}
    </g>
  );
}

// ------------------------------------------------------------------ one level

const LABEL_FONT = "600 12px -apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Inter', 'Segoe UI', Roboto, sans-serif";
const FONT_PX = 12;
const MIN_TAP_PX = 44;
const FOCUSED_Z = 2.2;
const DOUBLE_TAP_MS = 320;

export interface ZoomApi { zoomIn(): void; zoomOut(): void; reset(): void; zoomed: boolean }

export interface LevelPlanProps {
  level: Level;
  rooms: ModelRoom[];
  overlays: Record<string, RoomOverlay>;
  /** the room's name as shown: the Loxone room's trimmed name, else the model name */
  label(id: string): string;
  mode: HouseMode;
  highlightId?: string | null;
  focusId?: string | null;
  onOpen(id: string): void;
  onHover?(id: string | null, e?: React.PointerEvent): void;
  /** "All": rooms are not picked, a tap anywhere on the level opens that level */
  overview?: boolean;
  onPickLevel?(l: Level): void;
  /** Esc: bumps this counter to reset the zoom */
  resetTick?: number;
  title?: string;
  zoomRef?: React.MutableRefObject<ZoomApi | null>;
  onZoomed?(z: boolean): void;
}

export function LevelPlan({ level, rooms, overlays, label, highlightId, focusId, onOpen, onHover, title, resetTick, overview, onPickLevel, zoomRef, onZoomed }: LevelPlanProps) {
  const base = useMemo(() => levelViewBox(rooms, level), [rooms, level]);
  const svgRef = useRef<SVGSVGElement>(null);
  const walls = useWalls(level);
  const reduced = usePrefersReducedMotion();
  const pz = usePanZoom(base, svgRef);
  const [px, setPx] = useState(20); // screen px per model metre
  const [callout, setCallout] = useState<{ id: string; x: number; y: number; text: string } | null>(null);
  const tapRef = useRef<{ id: string; at: number; timer?: ReturnType<typeof setTimeout> } | null>(null);
  const calloutTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useLayoutEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    // the SVG is letterboxed (preserveAspectRatio meet): the scale is the smaller of the two
    const set = () => { const r = el.getBoundingClientRect(); if (r.width > 0 && r.height > 0) setPx(Math.min(r.width / pz.vb.w, r.height / pz.vb.h)); };
    set();
    const ro = new ResizeObserver(set);
    ro.observe(el);
    return () => ro.disconnect();
  }, [pz.vb.w, pz.vb.h]);

  useEffect(() => () => { clearTimeout(calloutTimer.current); clearTimeout(tapRef.current?.timer); }, []);
  useEffect(() => { onZoomed?.(pz.z > 1.001); }, [pz.z > 1.001]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!zoomRef) return;
    zoomRef.current = { zoomIn: pz.zoomIn, zoomOut: pz.zoomOut, reset: pz.reset, zoomed: pz.z > 1.001 };
    return () => { zoomRef.current = null; };
  });

  // keyboard focus / deep link pans and zooms to the room (no animation either way)
  const focusRoom = rooms.find((r) => r.id === focusId);
  useEffect(() => {
    if (!focusRoom) return;
    const [cx, , cz] = focusRoom.centroid;
    if (pz.z < FOCUSED_Z - 0.01) pz.zoomAt(FOCUSED_Z / pz.z, cx, cz);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusRoom?.id]);

  useEffect(() => { if (resetTick) pz.reset(); }, [resetTick]); // eslint-disable-line react-hooks/exhaustive-deps
  const ordered = useMemo(() => planOrder(rooms), [rooms]);
  const bounds = useMemo(() => new Map(rooms.map((r) => [r.id, boundsOf(r.polygon)])), [rooms]);

  // names are measured and fitted INTO the polygon (one line, two lines, rotated, short name, none); never truncated
  const fits = useMemo(() => {
    const m = new Map<string, LabelFit | null>();
    if (overview) return m;
    for (const r of rooms) m.set(r.id, fitLabel({ name: label(r.id), polygon: r.polygon, px, fontPx: FONT_PX, measure: (t) => measureText(t, LABEL_FONT) }));
    return m;
  }, [rooms, label, px, overview]);

  const small = (id: string) => { const b = bounds.get(id)!; return Math.min(b.maxX - b.minX, b.maxZ - b.minZ) * px < MIN_TAP_PX; };

  const showCallout = (id: string, clientX: number, clientY: number) => {
    const wrap = svgRef.current?.parentElement?.getBoundingClientRect();
    if (!wrap) return;
    const text = `${label(id)}${overlays[id]?.mapped === false ? ' · not linked' : ''}`;
    setCallout({ id, text, x: Math.min(wrap.width - 8, Math.max(8, clientX - wrap.left)), y: Math.max(28, clientY - wrap.top - 34) });
    clearTimeout(calloutTimer.current);
    calloutTimer.current = setTimeout(() => setCallout(null), 1400);
  };

  /** nearest-polygon picking: inside wins, else the closest outline within 12 px; the draw order does not matter */
  const handleTap = (e: React.MouseEvent) => {
    if (!svgRef.current) return;
    const u = pz.toUnits(e.clientX, e.clientY, pz.vb);
    const id = pickPolygon([u.x, u.y], rooms, 12 / px);
    if (overview) { onPickLevel?.(level); return; }
    if (!id) return;
    const prev = tapRef.current;
    if (small(id) || !fits.get(id)) {
      // a small room: show its name first; a second tap within 320 ms zooms in on it instead of opening it
      showCallout(id, e.clientX, e.clientY);
      if (prev && prev.id === id && Date.now() - prev.at < DOUBLE_TAP_MS) {
        clearTimeout(prev.timer); tapRef.current = null;
        const r = rooms.find((x) => x.id === id)!;
        pz.zoomAt(2, r.centroid[0], r.centroid[2]);
        return;
      }
      clearTimeout(prev?.timer);
      const timer = setTimeout(() => { tapRef.current = null; onOpen(id); }, DOUBLE_TAP_MS + 30);
      tapRef.current = { id, at: Date.now(), timer };
      return;
    }
    onOpen(id);
  };

  return (
    <div className="plan-wrap" data-level={level} data-overview={overview ? 'true' : undefined}>
      {title && <div className="plan-title" data-testid="plan-title"><span>{title}</span>{overview && <span className="plan-open" aria-hidden="true">Open ›</span>}</div>}
      <svg
        ref={svgRef} className="plan" viewBox={`${pz.vb.x} ${pz.vb.y} ${pz.vb.w} ${pz.vb.h}`} role="group" aria-label={`Floor plan ${level}`}
        style={{ touchAction: pz.z > 1.001 ? 'none' : 'pan-y', aspectRatio: `${base.w} / ${base.h}` }}
        {...pz.handlers}
        onClick={handleTap}
        onDoubleClick={(e) => { if (!overview && !pickPolygon([pz.toUnits(e.clientX, e.clientY, pz.vb).x, pz.toUnits(e.clientX, e.clientY, pz.vb).y], rooms, 12 / px)) pz.toggleAt(e.clientX, e.clientY); }}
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
            const mapped = !!o?.mapped;
            return (
              <g key={r.id} className="plan-room" data-pulse={o?.pulse && !reduced ? 'true' : undefined} data-ring={o?.ring && !reduced ? 'true' : undefined}
                onPointerEnter={(e) => onHover?.(r.id, e)} onPointerMove={(e) => onHover?.(r.id, e)} onPointerLeave={() => onHover?.(null)}>
                <path
                  d={polygonPath(r.polygon)} data-room={r.id} data-mapped={mapped ? 'true' : 'false'} role="button" tabIndex={overview ? -1 : 0} aria-label={o?.aria ?? r.displayName}
                  className={`room-shape${hl ? ' is-hl' : ''}`} fill={roomFill(o)} data-outline={o?.outline ?? undefined} stroke={o?.outline ? `var(${TINT_VAR[o.outline]})` : 'var(--plan-line)'} strokeWidth={o?.outline ? 3 : 1.2} strokeDasharray={mapped ? undefined : '5 4'}
                  vectorEffect="non-scaling-stroke" strokeLinejoin="round"
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); onOpen(r.id); } }}
                />
              </g>
            );
          })}
        </g>
        <g className="plan-overlay" pointerEvents="none" aria-hidden="true">
          {ordered.map((r) => {
            const o = overlays[r.id];
            const f = fits.get(r.id);
            if (!f && overview) return null; // a room without a fitted name still gets its marker dot (and a badge when it has one)
            const lh = FONT_PX * 1.2;
            const lines = f?.lines ?? [];
            const blockH = lines.length * lh;
            const b = bounds.get(r.id)!;
            // a badge fits under the label when the room is wide enough (44 px) and tall enough for label + pill
            const roomW = (b.maxX - b.minX) * px, roomH = (b.maxZ - b.minZ) * px;
            const badgeOk = !overview && !!o?.badge && roomW >= 44 && roomH >= (f && !f.rotated ? blockH : 0) + 30;
            const x = f?.x ?? r.centroid[0], y = f?.y ?? r.centroid[2];
            const labelShift = badgeOk && f && !f.rotated ? -(blockH / 2 + 2) : 0;
            return (
              <g key={r.id} transform={`translate(${x} ${y}) scale(${1 / px})`}>
                {f && (
                  <g transform={`translate(0 ${labelShift})${f.rotated ? ' rotate(-90)' : ''}`}>
                    <text className="plan-label" data-label={r.id} fontSize={FONT_PX} textAnchor="middle" y={-((lines.length - 1) * lh) / 2 + FONT_PX * 0.36}>
                      {lines.map((ln, i) => <tspan key={i} x={0} dy={i === 0 ? 0 : lh}>{ln}</tspan>)}
                    </text>
                  </g>
                )}
                {!f && !overview && <circle className="plan-dropped" data-dropped={r.id} r={3.5} cx={0} cy={0} />}
                {badgeOk && <g transform={`translate(0 ${f && !f.rotated ? blockH / 2 - 2 : -11})`}><PlanBadge badge={o!.badge!} /></g>}
              </g>
            );
          })}
        </g>
      </svg>
      {!overview && (() => {
        // R4-09: only the rooms the plan does not name (dropped labels, tiny rooms), one row, under the plan; the chip carries the SAME name the plan shows
        const unnamed = ordered.filter((r) => !!overlays[r.id] && !fits.get(r.id)).sort((a, b) => label(a.id).localeCompare(label(b.id), 'de'));
        if (!unnamed.length) return null;
        return (
          <>
            <div className="plan-chips-title" data-testid="plan-chips-title">Small rooms</div>
            <ul className="plan-chips" aria-label={`Small rooms of ${level}`} data-testid="plan-chips">
              {unnamed.map((r) => {
                const o = overlays[r.id];
                const f = fits.get(r.id);
                return <li key={r.id}><button className="plan-chip" data-room-chip={r.id} data-mapped={o.mapped ? 'true' : 'false'} onClick={() => onOpen(r.id)} aria-label={o.aria}><span className="nm" lang="de">{f?.short ? f.lines.join(' ') : label(r.id)}</span>{o.badge && <span className="chip" data-tone={o.badge.tone === 'neutral' ? undefined : o.badge.tone === 'moving' ? undefined : o.badge.tone}>{o.badge.text}</span>}</button></li>;
              })}
            </ul>
          </>
        );
      })()}
      {callout && <div className="plan-callout" role="status" style={{ left: callout.x, top: callout.y }} data-testid="plan-callout">{callout.text}</div>}
    </div>
  );
}

// ------------------------------------------------------------------ the 2D renderer

export interface FloorPlan2DProps extends Omit<LevelPlanProps, 'level' | 'rooms' | 'title' | 'overview'> {
  rooms: ModelRoom[];
  level: 'all' | Level;
  /** "All": the per-level count shown in each level's header ("EG · 2 lights on") */
  summaries?: Record<Level, string>;
  /** publishes the projection helper for tests */
  onReady?(project: (roomId: string) => { x: number; y: number } | null): void;
}

/**
 * The phone default and the loading state of the 3D scene: a plan built from rooms.json polygons, with the
 * wall outlines taken from floorplan_{L}.svg. "All" shows the levels stacked as an overview (a tap opens that level).
 */
export function FloorPlan2D({ rooms, level, onReady, summaries, ...rest }: FloorPlan2DProps) {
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
    <div className="plan-stack" ref={host} data-testid="floor-plan-2d" data-level={level} data-overview={level === 'all' ? 'true' : undefined}>
      {levels.map((l) => <LevelPlan key={l} level={l} rooms={rooms.filter((r) => r.level === l)} overview={level === 'all'} title={level === 'all' ? `${l} · ${{ UG: 'Basement', EG: 'Ground floor', OG: 'Upper floor' }[l]}${summaries?.[l] ? ` · ${summaries[l]}` : ''}` : undefined} {...rest} />)}
    </div>
  );
}
