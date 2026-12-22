import { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useApp } from '../../app/appStore';
import { useDerived, useStatesReady } from '../../app/hooks';
import { Icon } from '../../components/Icon';
import { guessFloor } from '@bramasole/core/loxone/floors';
import { HOUSE_MODES, type HouseMode, levelSummary, needsMappingOnboarding, summaryLine } from '@bramasole/core/house/overlay';
import { LEVELS, type Level, type ModelRoom } from '@bramasole/core/house/rooms';
import { formatValue } from '@bramasole/core/loxone/format';
import { describeControl, isKnown } from '@bramasole/core/loxone/controls';
import { isContactSensor, openingsOf, windowsOpen } from '@bramasole/core/loxone/openings';
import { FloorPlan2D, type ZoomApi } from './FloorPlan2D';
import { type HouseApi, publishHouseApi } from './houseApi';
import { OverlayLegend } from './OverlayLegend';
import { planOrder, useHouseData, useRoomActions } from './useHouse';
import { LinkRoomSheet } from './LinkRoomSheet';
import type { SceneControl } from './HouseScene';

// The 3D scene (three + react-three-fiber + drei) is its own chunk, fetched only when /house chooses 3D.
const HouseScene = lazy(() => import('./HouseScene'));

/** distinct icons for the camera presets (P1-7a): they used to share one */
const CAMERA_ICON = { overview: 'house', street: 'home', garden: 'sun' } as const;
const LEVEL_OPTS: { id: 'all' | Level; label: string }[] = [{ id: 'all', label: 'All' }, { id: 'OG', label: 'OG' }, { id: 'EG', label: 'EG' }, { id: 'UG', label: 'UG' }];

function Seg<T extends string>({ label, value, options, onChange, className }: { label: string; value: T; options: { id: T; label: string }[]; onChange(v: T): void; className?: string }) {
  return (
    <div className={`seg${className ? ` ${className}` : ''}`} role="group" aria-label={label}>
      {options.map((o) => <button key={o.id} aria-pressed={value === o.id} onClick={() => onChange(o.id)}>{o.label}</button>)}
    </div>
  );
}

function useMedia(q: string): boolean {
  const [m, setM] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.(q).matches);
  useEffect(() => {
    const mq = window.matchMedia?.(q);
    if (!mq) return;
    const h = () => setM(mq.matches);
    h();
    mq.addEventListener('change', h);
    return () => mq.removeEventListener('change', h);
  }, [q]);
  return m;
}

/** The stage fills exactly the space between the controls and the tab bar: no scroll trap, no dead space (P0-6a, R2-13). */
function useStageFit(topRef: React.RefObject<HTMLElement | null>, stageRef: React.RefObject<HTMLElement | null>): number | null {
  const [h, setH] = useState<number | null>(null);
  useLayoutEffect(() => {
    const measure = () => {
      const el = stageRef.current;
      if (!el) return;
      const top = el.getBoundingClientRect().top + window.scrollY;
      const tab = document.querySelector('.tabbar');
      const tabH = tab && getComputedStyle(tab).display !== 'none' ? tab.getBoundingClientRect().height : 0;
      const next = Math.floor(window.innerHeight - top - tabH - 8);
      setH(Math.min(900, Math.max(300, next)));
    };
    measure();
    const ro = new ResizeObserver(measure);
    if (topRef.current) ro.observe(topRef.current);
    // anything above the page (the connection banner) moves the stage too
    const main = document.querySelector('.main');
    if (main) ro.observe(main);
    const mo = new MutationObserver(measure);
    if (main) mo.observe(main, { childList: true });
    document.fonts?.ready.then(measure).catch(() => undefined);
    window.addEventListener('resize', measure);
    window.visualViewport?.addEventListener('resize', measure);
    return () => { ro.disconnect(); mo.disconnect(); window.removeEventListener('resize', measure); window.visualViewport?.removeEventListener('resize', measure); };
  }, [topRef, stageRef]);
  return h;
}

function GlobalChips({ onMode }: { onMode(m: HouseMode): void }) {
  const model = useApp((s) => s.model)!;
  const relevant = useMemo(() => model.topLevelControls.filter((c) => c.type === 'Alarm' || c.type === 'Window' || c.type === 'WindowMonitor' || isContactSensor(c, model.category(c)) || (c.type === 'InfoOnlyAnalog' && /temp/i.test(c.name) && guessFloor(model.roomName(c) ?? '') === 'AUSSEN')), [model]);
  const st = useDerived(relevant, (r) => {
    let windows = 0, windowsUnknown = false, outside: string | undefined, alarm: { text: string; tone: string } | undefined;
    for (const c of relevant) {
      if (c.type === 'Window' || c.type === 'WindowMonitor' || isContactSensor(c, model.category(c))) { if (!isKnown(c, r)) windowsUnknown = true; else windows += windowsOpen(openingsOf([c], r, (x) => model.category(x))); }
      else if (c.type === 'Alarm') { const d = describeControl(c, r); alarm = { text: d.primary, tone: d.tone === 'alert' ? 'alert' : d.active ? 'on' : '' }; }
      else if (c.type === 'InfoOnlyAnalog' && !outside) { const d = describeControl(c, r); if (d.value !== undefined) outside = formatValue(d.value, c.details?.format ?? '%.1f°').text; }
    }
    return { windows, windowsUnknown, outside, alarm };
  });
  const ready = useStatesReady();
  // a 3-column grid of two-line chips: the text wraps, it is never cut
  if (!ready) return (
    <div className="house-chips" data-testid="house-chips" data-ready="false">
      <button className="hchip"><Icon name="shield" /><span><span className="lbl">Alarm</span><b>–</b></span></button>
      <button className="hchip"><Icon name="window" /><span><span className="lbl">Windows</span><b>–</b></span></button>
    </div>
  );
  return (
    <div className="house-chips" data-testid="house-chips">
      {st.alarm && <button className="hchip" data-tone={st.alarm.tone} onClick={() => onMode('security')}><Icon name="shield" /><span><span className="lbl">Alarm</span><b>{st.alarm.text}</b></span></button>}
      {st.outside && <button className="hchip" onClick={() => onMode('climate')}><Icon name="temp" /><span><span className="lbl">Outside</span><b>{st.outside}</b></span></button>}
      <button className="hchip" data-tone={!st.windowsUnknown && st.windows ? 'warn' : undefined} onClick={() => onMode('security')}><Icon name="window" /><span><span className="lbl">Windows</span><b>{st.windowsUnknown ? '–' : st.windows ? `${st.windows} open` : 'closed'}</b></span></button>
    </div>
  );
}

function RoomList({ rooms, overlays, label, onOpen, onFocus, visible, mode }: { rooms: ModelRoom[]; overlays: ReturnType<typeof useHouseData>['overlays']; label(id: string): string; onOpen(id: string): void; onFocus(id: string | null): void; visible: boolean; mode: HouseMode }) {
  const byLevel = LEVELS.slice().reverse().map((l) => ({ level: l, rooms: planOrder(rooms.filter((r) => r.level === l)) })).filter((g) => g.rooms.length);
  return (
    <section className={visible ? 'room-list-panel' : 'sr-only'} aria-label="Rooms of the house" data-testid="house-room-list" data-visible={visible ? 'true' : 'false'}>
      {byLevel.map((g) => (
        <div key={g.level}>
          <h3 className="room-list-head">{g.level}</h3>
          <ul className="room-list">
            {g.rooms.map((r) => {
              const o = overlays[r.id];
              return (
                <li key={r.id}>
                  <button data-room-item={r.id} data-mode={mode} onClick={() => onOpen(r.id)} onFocus={() => onFocus(r.id)} onBlur={() => onFocus(null)}>
                    <span className="grow">{o?.aria ?? label(r.id)}</span>
                    {o?.badge && <span className="chip">{o.badge.text}</span>}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </section>
  );
}

/** The overlay mode: a segmented control on wide screens, a menu button on a phone where five modes do not fit next to the levels (P0-6c). */
function ModeControl({ mode, onChange, narrow }: { mode: HouseMode; onChange(m: HouseMode): void; narrow: boolean }) {
  const [open, setOpen] = useState(false);
  useEffect(() => { if (!open) return; const k = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false); window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [open]);
  if (!narrow) return <Seg label="Overlay" value={mode} options={HOUSE_MODES} onChange={onChange} className="mode-seg" />;
  const cur = HOUSE_MODES.find((m) => m.id === mode)!;
  return (
    <div className="menu-wrap" role="group" aria-label="Overlay">
      <button className="mode-btn" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)} data-testid="mode-menu">{cur.label}<Icon name="chevron" size={14} /></button>
      {open && (
        <div className="menu" role="menu" onClick={() => setOpen(false)}>
          {HOUSE_MODES.map((m) => <button key={m.id} role="menuitemradio" aria-checked={m.id === mode} className="menu-item" onClick={() => onChange(m.id)}>{m.label}</button>)}
        </div>
      )}
    </div>
  );
}

export function House() {
  const data = useHouseData();
  const model = useApp((s) => s.model)!;
  const surroundings = useApp((s) => s.settings.house.surroundings);
  const style = useApp((s) => s.settings.house.style);
  const wide = useMedia('(min-width: 900px)');
  const narrow = useMedia('(max-width: 599px)');
  const touch = useMedia('(pointer: coarse)');
  const setHouse = useApp((s) => s.setHouse);
  const actions = useRoomActions(data.effective);
  const [menu, setMenu] = useState(false);
  const [showList, setShowList] = useState(false);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [resetTick, setResetTick] = useState(0);
  const [hover, setHover] = useState<{ id: string; x: number; y: number } | null>(null);
  const [announce, setAnnounce] = useState('');
  const [sessionSlow, setSessionSlow] = useState(false);
  const [zoomed, setZoomed] = useState(false);
  const [legendH, setLegendH] = useState(36);
  const { modelRooms, overlays, mode, level, e2e, hq } = data;
  const renderer = sessionSlow && data.rendererPref !== '3d' ? '2d' : data.renderer;
  const [sp, setSp] = useSearchParams();
  const forceSlow = sp.get('forceSlow') === '1';
  const projectRef = useRef<HouseApi['project']>(() => null);
  const zoomRef = useRef<ZoomApi | null>(null);
  const sceneCtl = useRef<SceneControl | null>(null);
  const topRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const legendRef = useRef<HTMLDivElement>(null);
  const stageH = useStageFit(topRef, stageRef);

  const visibleRooms = useMemo(() => (modelRooms ?? []).filter((r) => level === 'all' || r.level === level), [modelRooms, level]);
  const onboarding = needsMappingOnboarding(model, data.effective) && !!modelRooms;

  // /house?room=<loxone room uuid>: show that room on the plan (its level, centred, highlighted) (P1-5e)
  const deepRoom = sp.get('room');
  const deepTarget = useMemo(() => {
    if (!deepRoom || !modelRooms) return null;
    const ids = modelRooms.filter((r) => data.effective.get(r.id)?.uuid === deepRoom || r.id === deepRoom);
    return ids.sort((a, b) => b.areaM2 - a.areaM2)[0] ?? null;
  }, [deepRoom, modelRooms, data.effective]);
  const handled = useRef<string | null>(null);
  useEffect(() => {
    if (!deepTarget || handled.current === deepTarget.id) return;
    handled.current = deepTarget.id;
    setHouse({ level: deepTarget.level });
  }, [deepTarget, setHouse]);
  const pinned = deepTarget && (level === deepTarget.level) ? deepTarget.id : null;

  useEffect(() => { setAnnounce(summaryLine(mode, overlays, visibleRooms.map((r) => r.id))); }, [mode, level]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && !actions.unmapped) { setMenu(false); setResetTick((n) => n + 1); } };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [actions.unmapped]);

  useEffect(() => {
    if (!legendRef.current) return;
    const ro = new ResizeObserver(() => setLegendH(Math.ceil(legendRef.current?.getBoundingClientRect().height ?? 36)));
    ro.observe(legendRef.current);
    return () => ro.disconnect();
  }, [renderer, modelRooms]);

  // test hook (2D); the 3D scene publishes its own
  useEffect(() => {
    if (!e2e || renderer !== '2d' || !modelRooms) return;
    publishHouseApi({ renderer: '2d', ready: true, project: (id) => projectRef.current(id) });
    return () => publishHouseApi(null);
  }, [e2e, renderer, modelRooms]);

  /** `frame-time` is the device's fault and is remembered; a slow first frame (download, decode) only skips 3D for this visit */
  const onSlow = useCallback((reason: string) => {
    if (reason === 'frame-time' || reason === 'forced') setHouse({ perfFallback: true }); else setSessionSlow(true);
    useApp.getState().toast('Switched to the 2D plan for speed', 'info');
    console.info('house: perf probe failed', reason);
  }, [setHouse]);

  const setLevel = useCallback((l: 'all' | Level) => { setHouse({ level: l }); if (sp.get('room')) { const n = new URLSearchParams(sp); n.delete('room'); setSp(n, { replace: true }); } }, [setHouse, sp, setSp]);
  const planProps = {
    overlays, label: data.label, mode, highlightId: actions.highlight, focusId: focusId ?? pinned, onOpen: actions.open, resetTick,
    onHover: (id: string | null, e?: React.PointerEvent) => setHover(id && e && e.pointerType === 'mouse' ? { id, x: e.clientX, y: e.clientY } : null),
  };
  const unmappedRoom = modelRooms?.find((r) => r.id === actions.unmapped);
  const summaries = useMemo(() => Object.fromEntries(LEVELS.map((l) => [l, levelSummary(mode, overlays, (modelRooms ?? []).filter((r) => r.level === l).map((r) => r.id))])) as Record<Level, string>, [mode, overlays, modelRooms]);
  const canZoom = renderer === '2d' && level !== 'all';

  return (
    <div className="house-page">
      <div className="house-top" ref={topRef}>
        <div className="house-head">
          <h1>House</h1>
          <Seg label="View" value={renderer} options={[{ id: '2d', label: '2D' }, { id: '3d', label: '3D' }]} className="view-seg"
            onChange={(v) => { if (sp.get('renderer')) { const n = new URLSearchParams(sp); n.delete('renderer'); setSp(n, { replace: true }); } if (v === '3d') { setSessionSlow(false); setHouse({ renderer: '3d', perfFallback: false }); } else setHouse({ renderer: '2d' }); }} />
          <Seg label="Level" value={level} options={LEVEL_OPTS} onChange={setLevel} className="level-seg" />
          <ModeControl mode={mode} onChange={(m) => setHouse({ mode: m })} narrow={narrow} />
          {canZoom && !touch && (
            <div className="zoom-pill" role="group" aria-label="Zoom">
              <button className="icon-btn sm" aria-label="Zoom in" onClick={() => zoomRef.current?.zoomIn()}><Icon name="zoomin" /></button>
              <button className="icon-btn sm" aria-label="Zoom out" onClick={() => zoomRef.current?.zoomOut()} disabled={!zoomed}><Icon name="zoomout" /></button>
              <button className="icon-btn sm" aria-label="Reset zoom" onClick={() => zoomRef.current?.reset()} disabled={!zoomed}><Icon name="reset" /></button>
            </div>
          )}
          <div className="menu-wrap">
            <button className="icon-btn" aria-label="More" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu((m) => !m)} data-testid="house-menu"><Icon name="more" /></button>
            {menu && (
              <div className="menu" role="menu" onClick={() => setMenu(false)}>
                <Link to="/house/map" role="menuitem" className="menu-item"><Icon name="map" />Map rooms</Link>
                <button role="menuitem" className="menu-item" onClick={() => { setSessionSlow(false); setHouse({ renderer: 'auto', perfFallback: false }); }}><Icon name="reset" />Choose view automatically</button>
                {renderer === '3d' && (
                  <>
                    <div className="menu-label">Camera</div>
                    {(['overview', 'street', 'garden'] as const).map((k) => <button key={k} role="menuitem" className="menu-item" onClick={() => sceneCtl.current?.goTo(k)}><Icon name={CAMERA_ICON[k]} />{k[0].toUpperCase() + k.slice(1)}</button>)}
                    <div className="menu-label">Style</div>
                    <button role="menuitemradio" aria-checked={style === 'model'} className="menu-item" onClick={() => setHouse({ style: 'model' })}><Icon name="cube" />Model</button>
                    <button role="menuitemradio" aria-checked={style === 'realistic'} className="menu-item" onClick={() => setHouse({ style: 'realistic' })}><Icon name="sun" />Realistic</button>
                  </>
                )}
                {wide && renderer === '3d' && <button role="menuitem" className="menu-item" aria-pressed={surroundings} onClick={() => setHouse({ surroundings: !surroundings })}><Icon name="map" />Surroundings</button>}
                {canZoom && zoomed && <button role="menuitem" className="menu-item" onClick={() => zoomRef.current?.reset()}><Icon name="reset" />Reset zoom</button>}
                <button role="menuitem" className="menu-item" aria-pressed={showList} onClick={() => setShowList((s) => !s)}><Icon name="list" />{showList ? 'Hide' : 'Show'} room list</button>
              </div>
            )}
          </div>
        </div>
        <GlobalChips onMode={(m) => setHouse({ mode: m })} />
        {onboarding && (
          <div className="onboarding-row" data-testid="map-onboarding">
            <span>Link your rooms to make them tappable</span>
            <Link to="/house/map" className="btn primary sm">Link rooms</Link>
          </div>
        )}
      </div>

      <div className="house-stage" ref={stageRef} style={stageH ? { height: stageH } : undefined} data-testid={renderer === '3d' ? 'house-3d' : 'house-2d'} data-renderer={renderer} data-level={level}>
        {!modelRooms ? <div className="skeleton house-skeleton" /> : renderer === '3d' ? (
          <Suspense fallback={<div className="plan-loading"><FloorPlan2D {...planProps} rooms={modelRooms} level={level === 'all' ? 'EG' : level} /><span className="plan-loading-note">Loading 3D…</span></div>}>
            <HouseScene {...planProps} rooms={modelRooms} level={level} setLevel={setLevel} e2e={e2e} hq={hq} forceSlow={forceSlow} onSlow={onSlow} surroundings={wide && surroundings} style={style}
              ctlRef={sceneCtl} insets={{ top: 8, bottom: legendH + 10, left: 0, right: 0 }} summaries={summaries} />
          </Suspense>
        ) : (
          <FloorPlan2D {...planProps} rooms={modelRooms} level={level} summaries={summaries} onPickLevel={(l) => setLevel(l)} zoomRef={zoomRef} onZoomed={setZoomed} onReady={(p) => { projectRef.current = p; }} />
        )}
        {modelRooms && zoomed && renderer === '2d' && touch && <button className="reset-view" onClick={() => zoomRef.current?.reset()}>Reset view</button>}
        {modelRooms && <OverlayLegend mode={mode} legendRef={legendRef} />}
      </div>
      {modelRooms && <RoomList rooms={modelRooms} overlays={overlays} label={data.label} onOpen={actions.open} onFocus={setFocusId} visible={showList} mode={mode} />}
      <div className="sr-only" aria-live="polite" data-testid="house-announce">{announce}</div>
      {hover && overlays[hover.id] && <div className="house-tip" style={{ left: hover.x + 14, top: hover.y + 14 }} role="tooltip">{overlays[hover.id].aria}</div>}

      {unmappedRoom && <LinkRoomSheet room={unmappedRoom} modelRooms={modelRooms ?? []} onClose={actions.closeUnmapped} />}
    </div>
  );
}
