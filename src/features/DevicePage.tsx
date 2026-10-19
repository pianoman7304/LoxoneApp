import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useApp } from '../app/appStore';
import { connection } from '../app/connection';
import { defaultFavourites } from '../app/favourites';
import { useControlSummary } from '../app/hooks';
import { stateUuidsOf } from '../app/reader';
import { stateStore, useStateVersion } from '../app/stateStore';
import { ChartCard, RangeSelector } from '../components/ChartCard';
import { Confirm } from '../components/Confirm';
import { Icon } from '../components/Icon';
import { PageHead } from '../components/PageHead';
import type { RangeKey } from '../app/stats/repository';
import { Commands } from '../lib/loxone/commands';
import { activeMoodIds, moodsOf } from '../lib/loxone/controls';
import { formatValue } from '../lib/loxone/format';
import { comfortStepCommand, ircView } from '../lib/loxone/irc';
import { unixToLoxLocal } from '../lib/loxone/tz';
import { describeStatistics } from '../lib/loxone/statistics';
import type { LoxControl } from '../lib/loxone/structure';
import { makeReader } from '../app/reader';
import { HistoryTimeline } from './History';

const send = (c: LoxControl, cmd: string) => void connection.send(c, cmd);

function SliderControl({ control, stateName, scale = 1, onCommit, label, unit }: { control: LoxControl; stateName: string; scale?: number; onCommit(v: number): void; label: string; unit: string }) {
  const model = useApp((s) => s.model)!;
  const uuid = model.stateUuid(control, stateName);
  const v = useStateVersion(uuid ? [uuid] : []);
  const live = Math.round((stateStore.num(uuid) ?? 0) * scale);
  const [drag, setDrag] = useState<number | null>(null);
  void v;
  const shown = drag ?? live;
  return (
    <div className="field">
      <label htmlFor={`sl-${stateName}`}>{label}: <span className="num">{shown}{unit}</span></label>
      <input id={`sl-${stateName}`} type="range" min={0} max={100} step={1} value={shown}
        onChange={(e) => setDrag(Number(e.target.value))}
        onPointerUp={() => { if (drag !== null) { onCommit(drag); setDrag(null); } }}
        onKeyUp={() => { if (drag !== null) { onCommit(drag); setDrag(null); } }} />
    </div>
  );
}

function Controls({ control }: { control: LoxControl }) {
  const model = useApp((s) => s.model)!;
  const s = useControlSummary(control);
  const uuids = useMemo(() => stateUuidsOf([control]), [control]);
  useStateVersion(uuids);
  const r = makeReader(model);
  const [confirm, setConfirm] = useState<null | 'arm' | 'disarm'>(null);

  switch (control.type) {
    case 'LightControllerV2': {
      const moods = moodsOf(control, r);
      const active = activeMoodIds(control, r);
      return (
        <div className="panel">
          <h3>Light</h3>
          <div className="btn-row" style={{ marginBottom: 'var(--s-3)' }}>
            <button className="btn" onClick={() => send(control, Commands.lightOff)} data-testid="light-off"><Icon name="power" />Off</button>
            <button className="btn" onClick={() => send(control, Commands.lightAllOn)}>All on</button>
          </div>
          <h3>Moods</h3>
          <div className="chips-scroll" data-testid="mood-list" style={{ flexWrap: 'wrap', overflow: 'visible' }}>
            {moods.map((m) => <button key={m.id} className="pill-btn" aria-pressed={active.includes(m.id)} onClick={() => send(control, Commands.mood(m.id))}>{m.name}</button>)}
          </div>
        </div>
      );
    }
    case 'Dimmer':
      return (
        <div className="panel">
          <h3>Brightness</h3>
          <SliderControl control={control} stateName="position" label="Level" unit="%" onCommit={(v) => send(control, Commands.dim(v))} />
          <div className="btn-row"><button className="btn" onClick={() => send(control, Commands.off)}>Off</button><button className="btn" onClick={() => send(control, Commands.on)}>On</button></div>
        </div>
      );
    case 'Switch': case 'TimedSwitch': case 'LightController':
      return <div className="panel"><div className="btn-row"><button className="btn primary" onClick={() => s.tap && send(control, s.tap.command)}>{s.tap?.label ?? 'Toggle'}</button></div></div>;
    case 'Pushbutton':
      return <div className="panel"><button className="btn primary" style={{ width: '100%' }} onClick={() => send(control, Commands.pulse)}>Push</button></div>;
    case 'Jalousie':
      return (
        <div className="panel">
          <h3>Blind</h3>
          <div className="btn-row">
            <button className="btn" onClick={() => send(control, Commands.blindUp)}><Icon name="up" />Open</button>
            <button className="btn" onClick={() => send(control, Commands.blindStop)}><Icon name="stop" />Stop</button>
            <button className="btn" onClick={() => send(control, Commands.blindDown)}><Icon name="down" />Close</button>
          </div>
          <div className="btn-row" style={{ marginTop: 'var(--s-2)' }}>
            <button className="btn" onClick={() => send(control, Commands.blindShade)}>Shade</button>
            <button className="btn" onClick={() => send(control, Commands.blindAuto)}>Auto</button>
          </div>
        </div>
      );
    case 'Window':
      return (
        <div className="panel">
          <h3>Window</h3>
          <div className="btn-row">
            <button className="btn" onClick={() => send(control, Commands.windowFullOpen)}>Open</button>
            <button className="btn" onClick={() => send(control, 'stop')}>Stop</button>
            <button className="btn" onClick={() => send(control, Commands.windowFullClose)}>Close</button>
          </div>
          <div style={{ marginTop: 'var(--s-3)' }}><SliderControl control={control} stateName="position" scale={100} label="Position" unit="%" onCommit={(v) => send(control, Commands.windowTo(v))} /></div>
        </div>
      );
    case 'Gate':
      return (
        <div className="panel">
          <h3>Gate</h3>
          <div className="btn-row">
            <button className="btn" onClick={() => send(control, Commands.gateOpen)}>Open</button>
            <button className="btn" onClick={() => send(control, Commands.gateStop)}>Stop</button>
            <button className="btn" onClick={() => send(control, Commands.gateClose)}>Close</button>
          </div>
        </div>
      );
    case 'Alarm':
      return (
        <div className="panel">
          <h3>Alarm system</h3>
          <div className="btn-row">
            {s.active ? <button className="btn danger" onClick={() => setConfirm('disarm')} data-testid="alarm-disarm">Disarm</button> : <button className="btn primary" onClick={() => setConfirm('arm')} data-testid="alarm-arm">Arm</button>}
            {s.tone === 'alert' && <button className="btn" onClick={() => send(control, Commands.alarmQuit)} data-testid="alarm-quit">Acknowledge alarm</button>}
          </div>
          {confirm && <Confirm title={confirm === 'arm' ? 'Arm the alarm?' : 'Disarm the alarm?'} body="Armed or disarmed state is sent to the Miniserver immediately." confirmLabel={confirm === 'arm' ? 'Arm' : 'Disarm'} danger={confirm === 'disarm'} onCancel={() => setConfirm(null)} onConfirm={() => { send(control, confirm === 'arm' ? 'on' : 'off'); setConfirm(null); }} />}
        </div>
      );
    case 'IRoomControllerV2': return <ThermostatPanel control={control} />;
    default: return null;
  }
}

function ThermostatPanel({ control }: { control: LoxControl }) {
  const model = useApp((s) => s.model)!;
  const tz = useApp((s) => s.settings.miniserverTz);
  const v = ircView(control, makeReader(model));
  const f = control.details?.format ?? '%.1f°';
  const up = comfortStepCommand(v, 1), down = comfortStepCommand(v, -1);
  const fmt = (x: number | undefined) => formatValue(x, f).text;
  const adjusted = Math.abs(v.offset) > 0.001;
  return (
    <>
      <div className="panel" data-testid="thermostat">
        <h3>Comfort temperature</h3>
        <div className="btn-row" style={{ alignItems: 'center', flexWrap: 'nowrap' }}>
          <button className="btn" aria-label="Lower comfort temperature by 0.5" disabled={!down} onClick={() => down && send(control, down)} data-testid="irc-minus"><Icon name="minus" /></button>
          <div className="num" style={{ flex: 2, textAlign: 'center', fontSize: 'var(--fs-2xl)', fontWeight: 700 }} data-testid="target-temp">{fmt(v.comfortEffective)}</div>
          <button className="btn" aria-label="Raise comfort temperature by 0.5" disabled={!up} onClick={() => up && send(control, up)} data-testid="irc-plus"><Icon name="plus" /></button>
        </div>
        <p className="note" style={{ marginTop: 'var(--s-3)' }} data-testid="irc-note">
          {adjusted ? `Adjusted by ${v.offset > 0 ? '+' : ''}${v.offset.toFixed(1)}° until the end of the comfort period. ` : 'Changes apply until the end of the comfort period. '}
          The schedule is not modified.
        </p>
        <div className="kv" style={{ marginTop: 'var(--s-3)' }}>
          <dt>Mode</dt><dd data-testid="irc-mode">{v.modeLabel}</dd>
          <dt>Current target</dt><dd>{fmt(v.target)}</dd>
          {v.prepare && <><dt>Status</dt><dd>{v.prepare === 'heating' ? 'Heating up' : 'Cooling down'}</dd></>}
          {v.openWindow && <><dt>Window</dt><dd>Open: heating paused</dd></>}
        </div>
      </div>
      <div className="panel">
        <h3>Timer</h3>
        <div className="btn-row">
          <button className="btn" onClick={() => send(control, Commands.override(1, unixToLoxLocal(Date.now() / 1000 + 2 * 3600, tz)))} data-testid="irc-comfort-2h">Comfort for 2 h</button>
          {v.timerActive && <button className="btn" onClick={() => send(control, Commands.stopOverride)} data-testid="irc-stop-override">Stop override</button>}
        </div>
      </div>
    </>
  );
}

function StatesTable({ control }: { control: LoxControl }) {
  const model = useApp((s) => s.model)!;
  const uuids = useMemo(() => stateUuidsOf([control]), [control]);
  useStateVersion(uuids);
  const rows = Object.keys(control.states ?? {}).map((n) => [n, stateStore.get(model.stateUuid(control, n))] as const);
  if (!rows.length) return null;
  return (
    <div className="panel">
      <h3>States</h3>
      <dl className="kv">{rows.map(([n, v]) => <div key={n} style={{ display: 'contents' }}><dt>{n}</dt><dd>{v === undefined ? '–' : String(v).slice(0, 80)}</dd></div>)}</dl>
    </div>
  );
}

export function DevicePage() {
  const { id } = useParams();
  const model = useApp((s) => s.model)!;
  const control = model.controls.get(id ?? '');
  if (!control) return <><PageHead title="Device not found" back={{ to: '/', label: 'Home' }} /><div className="empty"><h3>This device no longer exists</h3></div></>;
  return <DeviceView key={control.uuidAction} control={control} />;
}

function DeviceView({ control }: { control: LoxControl }) {
  const model = useApp((s) => s.model)!;
  const settings = useApp((s) => s.settings);
  const nav = useNavigate();
  const [range, setRange] = useState<RangeKey>('24H');
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => { window.scrollTo(0, 0); }, []);
  const descs = useMemo(() => describeStatistics(control), [control]);
  const sum = useControlSummary(control);

  const favs = settings.favourites ?? defaultFavourites(model);
  const pinned = favs.includes(control.uuidAction);
  const togglePin = () => useApp.getState().setSettings({ favourites: pinned ? favs.filter((u) => u !== control.uuidAction) : [...favs, control.uuidAction] });
  const room = model.roomName(control);
  const isSensor = sum.sensor !== undefined || control.type === 'Meter';

  return (
    <div ref={top}>
      <PageHead title={control.name} sub={room} back={{ to: control.room ? `/rooms/${control.room}` : '/rooms', label: room ?? 'Back' }} />
      <div className="hero">
        <div className="value" data-testid="detail-value">{sum.primary}</div>
        {sum.secondary && <div className="sub">{sum.secondary}</div>}
      </div>
      <Controls control={control} />
      {control.isSecured && <p className="note" style={{ marginTop: 'var(--s-2)' }} data-testid="secured-note"><Icon name="lock" size={14} /> Protected by the visualization password.</p>}
      {descs.length > 0 && (
        <section className="section" style={{ marginTop: 'var(--s-4)' }}>
          <div className="toolbar"><h2 style={{ fontSize: 'var(--fs-lg)' }}>History</h2><RangeSelector value={range} onChange={setRange} /></div>
          <div className="stack" style={{ gap: 'var(--s-3)' }}>
            {descs.map((d, i) => <ChartCard key={d.key} desc={d} range={range} title={d.label} height={220} colorIndex={i} />)}
          </div>
        </section>
      )}
      {descs.length === 0 && isSensor && control.type !== 'IRoomControllerV2' && (
        <div className="panel" style={{ marginTop: 'var(--s-4)' }}><h3>History</h3><p className="note">No statistics are enabled for this sensor on the Miniserver. Enable them in Loxone Config to see charts.</p></div>
      )}
      {control.details?.hasHistory && <div style={{ marginTop: 'var(--s-3)' }}><HistoryTimeline uuid={control.uuidAction} /></div>}
      <div className="panel">
        <h3>Details</h3>
        <dl className="kv">
          <dt>Type</dt><dd>{control.type}</dd>
          <dt>Room</dt><dd>{control.room ? <Link to={`/rooms/${control.room}`}>{room}</Link> : '–'}</dd>
          <dt>Category</dt><dd>{model.category(control)?.name ?? '–'}</dd>
        </dl>
        <div className="btn-row" style={{ marginTop: 'var(--s-3)' }}>
          <button className="btn" onClick={togglePin} aria-pressed={pinned} data-testid="pin">{pinned ? 'Remove from Home' : 'Pin to Home'}</button>
          <button className="btn" onClick={() => nav(-1)}>Back</button>
        </div>
      </div>
      <StatesTable control={control} />
    </div>
  );
}
