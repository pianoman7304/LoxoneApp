import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { connection } from '../app/connection';
import { useApp } from '../app/appStore';
import { defaultFavourites, defaultPinnedRooms } from '../app/favourites';
import { useDerived, useRoomSummary, useStatesReady } from '../app/hooks';
import { Confirm } from '../components/Confirm';
import { DeviceCard } from '../components/DeviceCard';
import { Icon, type UiIcon } from '../components/Icon';
import { PageHead } from '../components/PageHead';
import { isContactSensor, openingsOf, windowsOpen } from '@bramasole/core/loxone/openings';
import { MOOD_ALL_OFF, MOOD_ALL_ON, isLightControl } from '@bramasole/core/loxone/commands';
import { describeControl, isKnown, isLightOn, moodsOf, activeMoodIds, parseJsonArray } from '@bramasole/core/loxone/controls';
import { formatValue } from '@bramasole/core/loxone/format';
import { guessFloor } from '@bramasole/core/loxone/floors';
import { displayRoomName } from '@bramasole/core/house/names';
import { houseAlerts } from '@bramasole/core/loxone/summary';
import type { LoxControl, StructureModel } from '@bramasole/core/loxone/structure';

function Chip({ icon, label, value, tone, to, stale }: { icon: UiIcon; label: string; value: string; tone?: string; to?: string; stale?: boolean }) {
  // offline (P1-6): the tile is dimmed and carries a clock glyph: it shows the last known value, not a live one
  const inner = <><Icon name={icon} /><span className="st-text"><span className="lbl">{label}{stale && <Icon name="clock" size={12} />}</span><b>{value}</b></span></>;
  return to ? <Link to={to} className="status-chip" data-tone={stale ? undefined : tone} data-stale={stale ? 'true' : undefined}>{inner}</Link> : <div className="status-chip" data-tone={stale ? undefined : tone} data-stale={stale ? 'true' : undefined}>{inner}</div>;
}

function StatusStrip({ model }: { model: StructureModel }) {
  const relevant = useMemo(() => model.topLevelControls.filter((c) => isLightControl(c, model.category(c)) || c.type === 'Window' || c.type === 'WindowMonitor' || isContactSensor(c, model.category(c)) || c.type === 'Alarm' || c.type === 'Meter' || c.type === 'Gate' || (c.type === 'InfoOnlyAnalog' && /temp/i.test(c.name) && guessFloor(model.roomName(c) ?? '') === 'AUSSEN')), [model]);
  const st = useDerived(relevant, (r) => {
    let lights = 0, windows = 0, gates = 0, lightsUnknown = false, windowsUnknown = false;
    let outside: string | undefined, alarm: { text: string; tone: string } | undefined, power: string | undefined;
    for (const c of relevant) {
      const known = isKnown(c, r); // P0-1: a control that has not reported its own state counts for nothing, and its tile says "–"
      if (isLightControl(c, model.category(c))) { if (!known) lightsUnknown = true; else if (c.type === 'LightControllerV2' ? isLightOn(c, r) : (r.num(c, c.type === 'Dimmer' ? 'position' : 'active') ?? 0) > 0) lights++; }
      else if (c.type === 'Window' || c.type === 'WindowMonitor' || isContactSensor(c, model.category(c))) { if (!known) windowsUnknown = true; else windows += windowsOpen(openingsOf([c], r, (x) => model.category(x))); }
      else if (c.type === 'Gate' && known && (r.num(c, 'position') ?? 0) > 0.01) gates++;
      else if (c.type === 'Alarm') { const d = describeControl(c, r); alarm = { text: d.primary, tone: d.tone === 'alert' ? 'alert' : d.active ? 'on' : '' }; }
      else if (c.type === 'Meter' && known && !power && !/photovolt/i.test(c.name)) power = formatValue(r.num(c, 'actual'), c.details?.actualFormat ?? '%.2f kW').text;
      else if (c.type === 'InfoOnlyAnalog' && known) outside = describeControl(c, r).primary;
    }
    return { lights, windows, gates, outside, alarm, power, lightsUnknown, windowsUnknown };
  });
  const ready = useStatesReady();
  const stale = useApp((x) => x.stale);
  const phase = useApp((x) => x.conn.phase);
  const offline = ready && (stale || !(phase === 'connected' || phase === 'degraded'));
  if (!ready) return (
    <div className="status-strip" data-testid="status-strip" data-ready="false">
      <Chip icon="shield" label="Alarm" value="–" /><Chip icon="bulb" label="Lights" value="–" /><Chip icon="window" label="Windows" value="–" />
    </div>
  );
  return (
    <div className="status-strip" data-testid="status-strip" data-stale={offline ? 'true' : undefined}>
      {st.outside && <Chip icon="temp" label="Outside" value={st.outside} stale={offline} />}
      {st.alarm && <Chip icon="shield" label="Alarm" value={st.alarm.text} tone={st.alarm.tone} stale={offline} />}
      <Chip icon="bulb" label="Lights" value={st.lightsUnknown ? '–' : st.lights ? `${st.lights} on` : 'all off'} tone={!st.lightsUnknown && st.lights ? 'on' : undefined} to="/rooms" stale={offline} />
      <Chip icon="window" label="Windows" value={st.windowsUnknown ? '–' : st.windows ? `${st.windows} open` : 'closed'} tone={!st.windowsUnknown && st.windows ? 'warn' : undefined} stale={offline} />
      {st.gates > 0 && <Chip icon="gate" label="Gate" value="open" tone="warn" stale={offline} />}
      {st.power && <Chip icon="bolt" label="Power" value={st.power} to="/insights" stale={offline} />}
    </div>
  );
}

function Alerts({ model }: { model: StructureModel }) {
  const controls = model.topLevelControls;
  const alerts = useDerived(controls, (r) => houseAlerts(model, r).filter((a) => a.level !== 'info'));
  if (!alerts.length) return null;
  return (
    <div className="stack section" data-testid="alerts" style={{ marginTop: 'var(--s-3)' }}>
      {alerts.slice(0, 4).map((a) => (
        <Link key={a.id} to={a.control ? `/device/${a.control.uuidAction}` : '/'} className="alert-row" data-level={a.level}><Icon name="alert" />{a.text}</Link>
      ))}
    </div>
  );
}

function MoodRow({ model, lights }: { model: StructureModel; lights: LoxControl[] }) {
  const staleNow = useApp((x) => x.stale || !(x.conn.phase === 'connected' || x.conn.phase === 'degraded'));
  const items = useDerived(lights, (r) => lights.flatMap((c) => {
    // the controller's own favourite moods, in its order (never the "all off / all on" system moods); the first three when it has none
    const all = moodsOf(c, r).filter((m) => m.id !== MOOD_ALL_OFF && m.id !== MOOD_ALL_ON);
    const fav = parseJsonArray<number>(r.text(c, 'favoriteMoods')).map(Number);
    const chosen = fav.length ? fav.map((id) => all.find((m) => m.id === id)).filter((m): m is NonNullable<typeof m> => !!m) : all.slice(0, 3);
    return chosen.slice(0, 4).map((m) => ({ c, m, active: activeMoodIds(c, r).includes(m.id) }));
  }));
  if (!items.length) return null;
  return (
    <section className="section">
      <header><h2>Scenes</h2></header>
      <div className="chips-scroll" data-testid="moods">
        {items.map(({ c, m, active }) => (
          <button key={`${c.uuidAction}-${m.id}`} className="pill-btn" aria-pressed={active && !staleNow} onClick={() => void connection.send(c, `changeTo/${m.id}`)}>
            {model.roomLabel(c)} · {m.name}
          </button>
        ))}
      </div>
    </section>
  );
}

function RoomTile({ uuid, name }: { uuid: string; name: string }) {
  const s = useRoomSummary(uuid);
  return (
    <Link to={`/rooms/${uuid}`} className="card room-tile" style={{ textDecoration: 'none', color: 'inherit' }} data-testid="room-tile">
      <div className="card-main">
        <span className="card-top"><span className="card-icon"><Icon name="rooms" /></span>{s.lightsOn > 0 && <span className="chip" data-tone="on"><Icon name="bulb" />{s.lightsOn}</span>}</span>
        <span>
          <span className="card-value">{s.tempText ?? '–'}</span>
          <span className="card-name" style={{ display: 'block', marginTop: 4 }}>{name}</span>
        </span>
      </div>
    </Link>
  );
}

export function Home() {
  const model = useApp((s) => s.model)!;
  const settings = useApp((s) => s.settings);
  const [confirm, setConfirm] = useState(false);
  const favs = settings.favourites ?? defaultFavourites(model);
  const pinned = settings.pinnedRooms ?? defaultPinnedRooms(model);
  const favControls = favs.map((u) => model.controls.get(u)).filter(Boolean) as LoxControl[];
  const lightsForMoods = useMemo(() => favControls.filter((c) => c.type === 'LightControllerV2').slice(0, 2), [favControls]);
  const lightCount = model.topLevelControls.filter((c) => isLightControl(c, model.category(c))).length;
  const centrals = useMemo(() => model.topLevelControls.filter((c) => c.type.startsWith('Central')), [model]);
  const info = model.raw.msInfo;
  const readOnly = !!useApp.getState().bridge?.readOnly || settings.readOnly;

  const doAllOff = async () => {
    setConfirm(false);
    const r = await connection.allLightsOff();
    useApp.getState().toast(r.failed ? `${r.sent} lights switched off, ${r.failed} failed` : `${r.sent} lights switched off`, r.failed ? 'error' : 'success');
  };

  return (
    <>
      <PageHead title={info?.projectName ?? info?.msName ?? 'Home'} sub={info?.location} wrap />
      <Alerts model={model} />
      <StatusStrip model={model} />
      <section className="section">
        <header><h2>Favourites</h2></header>
        {favControls.length ? (
          <div className="grid compact" data-testid="favourites">
            {favControls.map((c) => <DeviceCard key={c.uuidAction} control={c} roomName={model.roomLabel(c)} showRoom />)}
          </div>
        ) : <div className="empty"><h3>No favourites yet</h3><p>Open a device and choose “Pin to Home”.</p></div>}
      </section>
      <MoodRow model={model} lights={lightsForMoods} />
      {centrals.length > 0 && (
        <section className="section" data-testid="central">
          <header><h2>Central</h2></header>
          <div className="grid compact">{centrals.map((c) => <DeviceCard key={c.uuidAction} control={c} />)}</div>
        </section>
      )}
      <section className="section">
        <header><h2>Rooms</h2><Link to="/rooms" className="more">All rooms</Link></header>
        <div className="grid compact">{pinned.map((u) => model.roomMap.get(u)).filter(Boolean).map((r) => <RoomTile key={r!.uuid} uuid={r!.uuid} name={displayRoomName(r!.name)} />)}</div>
      </section>
      <section className="section">
        <header><h2>Quick actions</h2></header>
        <button className="btn" onClick={() => (readOnly ? useApp.getState().toast('Read-only mode is on – commands are disabled') : setConfirm(true))} data-testid="all-lights-off">
          <Icon name="power" />All lights off
        </button>
        <p className="note" style={{ marginTop: 'var(--s-2)' }}>Only lights are switched ({lightCount} circuits). Alarm, blinds, gates and other devices are never touched.</p>
      </section>
      {confirm && <Confirm title="Switch all lights off?" body={`This turns off ${lightCount} lighting circuits. Blinds, alarm, gates and other devices stay as they are.`} confirmLabel="Lights off" onCancel={() => setConfirm(false)} onConfirm={doAllOff} />}
    </>
  );
}
