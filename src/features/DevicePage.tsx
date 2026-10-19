import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useApp } from '../app/appStore';
import { defaultFavourites } from '../app/favourites';
import { useControlSummary } from '../app/hooks';
import { stateUuidsOf } from '../app/reader';
import { stateStore, useStateVersion } from '../app/stateStore';
import { ChartCard, RangeSelector } from '../components/ChartCard';
import { CommandButton, PendingNote, useCommand, type CommandApi } from '../components/CommandButton';
import { Confirm } from '../components/Confirm';
import { Icon } from '../components/Icon';
import { PageHead } from '../components/PageHead';
import type { RangeKey } from '../app/stats/repository';
import { displayRoomName } from '../lib/house/names';
import { Commands } from '../lib/loxone/commands';
import { activeMoodIds, moodsOf } from '../lib/loxone/controls';
import { formatValue } from '../lib/loxone/format';
import { comfortStepCommand, ircView } from '../lib/loxone/irc';
import { unixToLoxLocal } from '../lib/loxone/tz';
import { describeSeries, withTargets } from '../lib/loxone/statistics';
import type { LoxControl } from '../lib/loxone/structure';
import { makeReader } from '../app/reader';
import { HistoryTimeline } from './History';

function SliderControl({ control, stateName, scale = 1, onCommit, label, unit, disabled }: { control: LoxControl; stateName: string; scale?: number; onCommit(v: number): void; label: string; unit: string; disabled?: boolean }) {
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
      <input id={`sl-${stateName}`} type="range" min={0} max={100} step={1} value={shown} disabled={disabled} aria-busy={disabled || undefined}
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
  const cmd = useCommand(control);
  const [confirm, setConfirm] = useState<null | 'arm' | 'disarm'>(null);

  const panel = (() => {
    switch (control.type) {
      case 'LightControllerV2': {
        const moods = moodsOf(control, r);
        const active = activeMoodIds(control, r);
        return (
          <div className="panel">
            <h3>Light</h3>
            <div className="btn-row" style={{ marginBottom: 'var(--s-3)' }}>
              <CommandButton cmd={cmd} command={Commands.lightOff} testId="light-off"><Icon name="power" />Off</CommandButton>
              <CommandButton cmd={cmd} command={Commands.lightAllOn}>All on</CommandButton>
            </div>
            <h3>Moods</h3>
            <div className="chips-scroll" data-testid="mood-list" style={{ flexWrap: 'wrap', overflow: 'visible' }}>
              {moods.map((m) => <button key={m.id} className="pill-btn" aria-pressed={active.includes(m.id)} disabled={cmd.busy} aria-busy={cmd.active(Commands.mood(m.id)) || undefined} onClick={() => cmd.send(Commands.mood(m.id))}>{m.name}</button>)}
            </div>
            <PendingNote cmd={cmd} />
          </div>
        );
      }
      case 'Dimmer':
        return (
          <div className="panel">
            <h3>Brightness</h3>
            <SliderControl control={control} stateName="position" label="Level" unit="%" disabled={cmd.busy} onCommit={(v) => cmd.send(Commands.dim(v))} />
            <div className="btn-row"><CommandButton cmd={cmd} command={Commands.off}>Off</CommandButton><CommandButton cmd={cmd} command={Commands.on}>On</CommandButton></div>
            <PendingNote cmd={cmd} />
          </div>
        );
      case 'Switch': case 'TimedSwitch': case 'LightController':
        return <div className="panel"><div className="btn-row"><CommandButton cmd={cmd} command={s.tap?.command ?? Commands.pulse} className="btn primary" disabled={!s.tap}>{s.tap?.label ?? 'Toggle'}</CommandButton></div><PendingNote cmd={cmd} /></div>;
      case 'Pushbutton':
        return <div className="panel"><CommandButton cmd={cmd} command={Commands.pulse} className="btn primary">Push</CommandButton><PendingNote cmd={cmd} /></div>;
      case 'Jalousie':
        return (
          <div className="panel">
            <h3>Blind</h3>
            <div className="btn-row">
              <CommandButton cmd={cmd} command={Commands.blindUp}><Icon name="up" />Open</CommandButton>
              <CommandButton cmd={cmd} command={Commands.blindStop}><Icon name="stop" />Stop</CommandButton>
              <CommandButton cmd={cmd} command={Commands.blindDown}><Icon name="down" />Close</CommandButton>
            </div>
            <div className="btn-row" style={{ marginTop: 'var(--s-2)' }}>
              <CommandButton cmd={cmd} command={Commands.blindShade}>Shade</CommandButton>
              <CommandButton cmd={cmd} command={Commands.blindAuto}>Auto</CommandButton>
            </div>
            <PendingNote cmd={cmd} />
          </div>
        );
      case 'Window':
        return (
          <div className="panel">
            <h3>Window</h3>
            <div className="btn-row">
              <CommandButton cmd={cmd} command={Commands.windowFullOpen}>Open</CommandButton>
              <CommandButton cmd={cmd} command="stop">Stop</CommandButton>
              <CommandButton cmd={cmd} command={Commands.windowFullClose}>Close</CommandButton>
            </div>
            <div style={{ marginTop: 'var(--s-3)' }}><SliderControl control={control} stateName="position" scale={100} label="Position" unit="%" disabled={cmd.busy} onCommit={(v) => cmd.send(Commands.windowTo(v))} /></div>
            <PendingNote cmd={cmd} />
          </div>
        );
      case 'Gate':
        return (
          <div className="panel">
            <h3>Gate</h3>
            <div className="btn-row">
              <CommandButton cmd={cmd} command={Commands.gateOpen} testId="gate-open">Open</CommandButton>
              <CommandButton cmd={cmd} command={Commands.gateStop}>Stop</CommandButton>
              <CommandButton cmd={cmd} command={Commands.gateClose} testId="gate-close">Close</CommandButton>
            </div>
            <PendingNote cmd={cmd} />
          </div>
        );
      case 'Alarm':
        return (
          <div className="panel">
            <h3>Alarm system</h3>
            <div className="btn-row">
              {s.active ? <button className="btn danger" disabled={cmd.busy} onClick={() => setConfirm('disarm')} data-testid="alarm-disarm">Disarm</button> : <button className="btn primary" disabled={cmd.busy} onClick={() => setConfirm('arm')} data-testid="alarm-arm">Arm</button>}
              {s.tone === 'alert' && <CommandButton cmd={cmd} command={Commands.alarmQuit} testId="alarm-quit">Acknowledge alarm</CommandButton>}
            </div>
            <PendingNote cmd={cmd} />
            {confirm && <Confirm title={confirm === 'arm' ? 'Arm the alarm?' : 'Disarm the alarm?'} body="Armed or disarmed state is sent to the Miniserver immediately." confirmLabel={confirm === 'arm' ? 'Arm' : 'Disarm'} danger={confirm === 'disarm'} onCancel={() => setConfirm(null)} onConfirm={() => { cmd.send(confirm === 'arm' ? 'on' : 'off'); setConfirm(null); }} />}
          </div>
        );
      case 'IRoomControllerV2': return <ThermostatPanel control={control} cmd={cmd} />;
      default: return null;
    }
  })();
  return panel;
}

function ThermostatPanel({ control, cmd }: { control: LoxControl; cmd: CommandApi }) {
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
          <CommandButton cmd={cmd} command={down ?? ''} label="Lower comfort temperature by 0.5" disabled={!down} testId="irc-minus"><Icon name="minus" /></CommandButton>
          <div className="num" style={{ flex: 2, textAlign: 'center', fontSize: 'var(--fs-2xl)', fontWeight: 700 }} data-testid="target-temp">{fmt(v.comfortEffective)}</div>
          <CommandButton cmd={cmd} command={up ?? ''} label="Raise comfort temperature by 0.5" disabled={!up} testId="irc-plus"><Icon name="plus" /></CommandButton>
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
        <PendingNote cmd={cmd} />
      </div>
      <div className="panel">
        <h3>Timer</h3>
        <div className="btn-row">
          <CommandButton cmd={cmd} command={Commands.override(1, unixToLoxLocal(Date.now() / 1000 + 2 * 3600, tz))} testId="irc-comfort-2h">Comfort for 2 h</CommandButton>
          {v.timerActive && <CommandButton cmd={cmd} command={Commands.stopOverride} testId="irc-stop-override">Stop override</CommandButton>}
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
  const [range, setRange] = useState<RangeKey>('24H');
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => { window.scrollTo(0, 0); }, []);
  const descs = useMemo(() => describeSeries(control), [control]);
  const sum = useControlSummary(control);

  const favs = settings.favourites ?? defaultFavourites(model);
  const pinned = favs.includes(control.uuidAction);
  const togglePin = () => useApp.getState().setSettings({ favourites: pinned ? favs.filter((u) => u !== control.uuidAction) : [...favs, control.uuidAction] });
  const room = model.roomName(control) ? displayRoomName(model.roomName(control)) : undefined;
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
            {withTargets(descs).map(({ desc: d, target }, i) => <ChartCard key={d.key} desc={d} target={target} range={range} title={d.label} height={220} colorIndex={i} />)}
          </div>
        </section>
      )}
      {descs.length === 0 && isSensor && (
        <div className="panel" style={{ marginTop: 'var(--s-4)' }}><h3>History</h3><p className="note">No history for this device yet.</p></div>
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
        </div>
      </div>
      <StatesTable control={control} />
    </div>
  );
}
