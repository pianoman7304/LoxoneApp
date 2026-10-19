import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useApp } from '../../app/appStore';
import { useDerived } from '../../app/hooks';
import { Icon } from '../../components/Icon';
import { PageHead } from '../../components/PageHead';
import { guessFloor } from '../../lib/loxone/floors';
import { HOUSE_MODES, type HouseMode, needsMappingOnboarding, summaryLine } from '../../lib/house/overlay';
import { LEVELS, type Level, type ModelRoom } from '../../lib/house/rooms';
import { formatValue } from '../../lib/loxone/format';
import { describeControl } from '../../lib/loxone/controls';
import { FloorPlan2D } from './FloorPlan2D';
import { type HouseApi, publishHouseApi } from './houseApi';
import { OverlayLegend } from './OverlayLegend';
import { planOrder, useHouseData, useRoomActions } from './useHouse';

// The 3D scene (three + react-three-fiber + drei) is its own chunk, fetched only when /house chooses 3D.
const HouseScene = lazy(() => import('./HouseScene'));

const LEVEL_OPTS: { id: 'all' | Level; label: string }[] = [{ id: 'all', label: 'All' }, { id: 'OG', label: 'OG' }, { id: 'EG', label: 'EG' }, { id: 'UG', label: 'UG' }];

function Seg<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { id: T; label: string }[]; onChange(v: T): void }) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map((o) => <button key={o.id} aria-pressed={value === o.id} onClick={() => onChange(o.id)}>{o.label}</button>)}
    </div>
  );
}

function GlobalChips({ onMode }: { onMode(m: HouseMode): void }) {
  const model = useApp((s) => s.model)!;
  const relevant = useMemo(() => model.topLevelControls.filter((c) => c.type === 'Alarm' || c.type === 'Window' || (c.type === 'InfoOnlyAnalog' && /temp/i.test(c.name) && guessFloor(model.roomName(c) ?? '') === 'AUSSEN')), [model]);
  const st = useDerived(relevant, (r) => {
    let windows = 0, outside: string | undefined, alarm: { text: string; tone: string } | undefined;
    for (const c of relevant) {
      if (c.type === 'Window' && (r.num(c, 'position') ?? 0) > 0.01) windows++;
      else if (c.type === 'Alarm') { const d = describeControl(c, r); alarm = { text: d.primary, tone: d.tone === 'alert' ? 'alert' : d.active ? 'on' : '' }; }
      else if (c.type === 'InfoOnlyAnalog' && !outside) { const d = describeControl(c, r); if (d.value !== undefined) outside = formatValue(d.value, c.details?.format ?? '%.1f°').text; }
    }
    return { windows, outside, alarm };
  });
  return (
    <div className="status-strip" data-testid="house-chips">
      {st.alarm && <button className="status-chip" data-tone={st.alarm.tone} onClick={() => onMode('security')}><Icon name="shield" /><span><span className="lbl">Alarm </span>{st.alarm.text}</span></button>}
      {st.outside && <button className="status-chip" onClick={() => onMode('climate')}><Icon name="temp" /><span><span className="lbl">Outside </span>{st.outside}</span></button>}
      <button className="status-chip" data-tone={st.windows ? 'warn' : undefined} onClick={() => onMode('security')}><Icon name="window" /><span><span className="lbl">Windows </span>{st.windows ? `${st.windows} open` : 'closed'}</span></button>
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

export function House() {
  const data = useHouseData();
  const model = useApp((s) => s.model)!;
  const surroundings = useApp((s) => s.settings.house.surroundings);
  const wide = typeof window !== 'undefined' && window.innerWidth >= 900;
  const setHouse = useApp((s) => s.setHouse);
  const actions = useRoomActions(data.effective);
  const [menu, setMenu] = useState(false);
  const [showList, setShowList] = useState(false);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [resetTick, setResetTick] = useState(0);
  const [hover, setHover] = useState<{ id: string; x: number; y: number } | null>(null);
  const [announce, setAnnounce] = useState('');
  const { modelRooms, overlays, mode, level, renderer, e2e } = data;
  const [sp] = useSearchParams();
  const forceSlow = sp.get('forceSlow') === '1';
  const projectRef = useRef<HouseApi['project']>(() => null);

  const visibleRooms = useMemo(() => (modelRooms ?? []).filter((r) => level === 'all' || r.level === level), [modelRooms, level]);
  const onboarding = needsMappingOnboarding(model, data.effective) && !!modelRooms;

  // mode / level change: announce a one-line summary
  useEffect(() => { setAnnounce(summaryLine(mode, overlays, visibleRooms.map((r) => r.id))); }, [mode, level]); // eslint-disable-line react-hooks/exhaustive-deps

  // Esc resets the view
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && !actions.unmapped) { setMenu(false); setResetTick((n) => n + 1); } };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [actions.unmapped]);

  // test hook (2D); the 3D scene publishes its own
  useEffect(() => {
    if (!e2e || renderer !== '2d' || !modelRooms) return;
    publishHouseApi({ renderer: '2d', ready: true, project: (id) => projectRef.current(id) });
    return () => publishHouseApi(null);
  }, [e2e, renderer, modelRooms]);

  const onSlow = useCallback((reason: string) => {
    setHouse({ perfFallback: true });
    useApp.getState().toast('Switched to the 2D plan for speed', 'info');
    console.info('house: perf probe failed', reason);
  }, [setHouse]);

  const planProps = {
    overlays, label: data.label, mode, highlightId: actions.highlight, focusId, onOpen: actions.open, resetTick,
    onHover: (id: string | null, e?: React.PointerEvent) => setHover(id && e && e.pointerType === 'mouse' ? { id, x: e.clientX, y: e.clientY } : null),
  };

  const setLevel = (l: 'all' | Level) => setHouse({ level: l });
  const unmappedRoom = modelRooms?.find((r) => r.id === actions.unmapped);

  return (
    <>
      <PageHead title="House" sub={renderer === '3d' ? '3D view' : 'Floor plan'} />
      <GlobalChips onMode={(m) => setHouse({ mode: m })} />
      {onboarding && (
        <div className="panel onboarding" data-testid="map-onboarding">
          <h3>Link your rooms</h3>
          <p className="note">Most Loxone rooms are not linked to the model yet. It takes about two minutes and makes every room tappable.</p>
          <Link to="/house/map" className="btn primary" style={{ marginTop: 'var(--s-3)' }}>Link rooms</Link>
        </div>
      )}
      <div className="house-controls">
        <Seg label="Level" value={level} options={LEVEL_OPTS} onChange={setLevel} />
        <Seg label="Overlay" value={mode} options={HOUSE_MODES} onChange={(m) => setHouse({ mode: m })} />
        <div className="menu-wrap">
          <button className="icon-btn" aria-label="More" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu((m) => !m)} data-testid="house-menu"><Icon name="more" /></button>
          {menu && (
            <div className="menu" role="menu" onClick={() => setMenu(false)}>
              <Link to="/house/map" role="menuitem" className="menu-item"><Icon name="map" />Map rooms</Link>
              <button role="menuitem" className="menu-item" aria-pressed={renderer === '2d'} onClick={() => setHouse({ renderer: '2d' })}><Icon name="rooms" />2D plan</button>
              <button role="menuitem" className="menu-item" aria-pressed={renderer === '3d'} onClick={() => setHouse({ renderer: '3d', perfFallback: false })}><Icon name="cube" />3D view</button>
              <button role="menuitem" className="menu-item" onClick={() => setHouse({ renderer: 'auto', perfFallback: false })}><Icon name="reset" />Automatic</button>
              {wide && renderer === '3d' && <button role="menuitem" className="menu-item" aria-pressed={surroundings} onClick={() => setHouse({ surroundings: !surroundings })}><Icon name="map" />Surroundings</button>}
              <button role="menuitem" className="menu-item" aria-pressed={showList} onClick={() => setShowList((s) => !s)}><Icon name="list" />{showList ? 'Hide' : 'Show'} room list</button>
            </div>
          )}
        </div>
      </div>

      {!modelRooms ? <div className="skeleton house-skeleton" /> : renderer === '3d' ? (
        <div className="house-stage" data-testid="house-3d" data-renderer="3d">
          <Suspense fallback={<div className="plan-loading"><FloorPlan2D {...planProps} rooms={modelRooms} level={level === 'all' ? 'EG' : level} controls={false} /><span className="plan-loading-note">Loading 3D…</span></div>}>
            <HouseScene {...planProps} rooms={modelRooms} level={level} setLevel={setLevel} e2e={e2e} forceSlow={forceSlow} onSlow={onSlow} surroundings={wide && surroundings} />
          </Suspense>
        </div>
      ) : (
        <div className="house-stage plan" data-testid="house-2d" data-renderer="2d">
          <FloorPlan2D {...planProps} rooms={modelRooms} level={level} onReady={(p) => { projectRef.current = p; }} />
        </div>
      )}
      <OverlayLegend mode={mode} />
      {modelRooms && <RoomList rooms={modelRooms} overlays={overlays} label={data.label} onOpen={actions.open} onFocus={setFocusId} visible={showList} mode={mode} />}
      <div className="sr-only" aria-live="polite" data-testid="house-announce">{announce}</div>
      {hover && overlays[hover.id] && <div className="house-tip" style={{ left: hover.x + 14, top: hover.y + 14 }} role="tooltip">{overlays[hover.id].aria}</div>}

      {unmappedRoom && (
        <div className="confirm-back" role="presentation" onClick={actions.closeUnmapped}>
          <div className="confirm" role="dialog" aria-modal="true" aria-label="Room not linked" onClick={(e) => e.stopPropagation()} data-testid="unmapped-sheet">
            <h3>Not linked</h3>
            <p className="note">“{unmappedRoom.displayName}” is not linked to a Loxone room.</p>
            <div className="btn-row">
              <button className="btn primary" onClick={() => actions.linkNow(unmappedRoom.id)} data-testid="link-now">Link now</button>
              <button className="btn" onClick={() => actions.notLoxone(unmappedRoom.id)} data-testid="not-loxone">Not a Loxone room</button>
            </div>
            <button className="btn" onClick={actions.closeUnmapped}>Cancel</button>
          </div>
        </div>
      )}
    </>
  );
}
