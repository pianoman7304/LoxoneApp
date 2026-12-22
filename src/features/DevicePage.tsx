import { fmtTime } from '../lib/format/locale';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useApp } from '../app/appStore';
import { defaultFavourites } from '../app/favourites';
import { useControlSummary } from '../app/hooks';
import { stateUuidsOf } from '../app/reader';
import { stateStore, useStateVersion } from '../app/stateStore';
import { ChartCard, RangeSelector } from '../components/ChartCard';
import { CommandButton, PendingNote, useCommand } from '../components/CommandButton';
import { Icon } from '../components/Icon';
import { PageHead } from '../components/PageHead';
import type { RangeKey } from '../app/stats/repository';
import { displayRoomName } from '@bramasole/core/house/names';
import { Commands } from '@bramasole/core/loxone/commands';
import { deviceCharts, quantityLabel } from '@bramasole/core/loxone/insights';
import { kindLabel } from '@bramasole/core/loxone/kinds';
import type { LoxControl } from '@bramasole/core/loxone/structure';
import { HistoryTimeline } from './History';
import { AlarmPanel } from './device/Alarm';
import { BlindPanel } from './device/Blind';
import { SliderControl } from './device/common';
import { GatePanel } from './device/Gate';
import { ThermostatPanel } from './device/Irc';
import { LightPanel } from './device/Light';

function Controls({ control }: { control: LoxControl }) {
  const s = useControlSummary(control);
  const cmd = useCommand(control);
  switch (control.type) {
    case 'LightControllerV2': return <LightPanel control={control} cmd={cmd} />;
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
      return <div className="panel"><CommandButton cmd={cmd} command={Commands.pulse} className="btn primary" testId="push">Push</CommandButton><PendingNote cmd={cmd} /></div>;
    case 'Jalousie': return <BlindPanel control={control} cmd={cmd} />;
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
    case 'Gate': return <GatePanel control={control} cmd={cmd} />;
    case 'Alarm': return <AlarmPanel control={control} cmd={cmd} />;
    case 'IRoomControllerV2': return <ThermostatPanel control={control} cmd={cmd} />;
    case 'CentralLightController':
      return <div className="panel"><h3>All lights</h3><div className="btn-row"><CommandButton cmd={cmd} command="on" testId="central-on">All on</CommandButton><CommandButton cmd={cmd} command="reset" testId="central-reset">Reset to normal</CommandButton></div><PendingNote cmd={cmd} /></div>;
    case 'CentralJalousie':
      return <div className="panel"><h3>All blinds</h3><div className="btn-row"><CommandButton cmd={cmd} command={Commands.blindUp}><Icon name="up" />Open</CommandButton><CommandButton cmd={cmd} command={Commands.blindStop}><Icon name="stop" />Stop</CommandButton><CommandButton cmd={cmd} command={Commands.blindDown}><Icon name="down" />Close</CommandButton></div><PendingNote cmd={cmd} /></div>;
    default: return null;
  }
}

/** STATES: raw state values, for people who debug a Loxone Config. Behind Settings > Expert details. */
function StatesTable({ control }: { control: LoxControl }) {
  const model = useApp((s) => s.model)!;
  const uuids = useMemo(() => stateUuidsOf([control]), [control]);
  useStateVersion(uuids);
  const rows = Object.keys(control.states ?? {}).map((n) => [n, stateStore.get(model.stateUuid(control, n))] as const);
  if (!rows.length) return null;
  return (
    <div className="panel" data-testid="states-table">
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
  const charts = useMemo(() => deviceCharts(model, control), [model, control]);
  const sum = useControlSummary(control);

  const favs = settings.favourites ?? defaultFavourites(model);
  const pinned = favs.includes(control.uuidAction);
  const togglePin = () => useApp.getState().setSettings({ favourites: pinned ? favs.filter((u) => u !== control.uuidAction) : [...favs, control.uuidAction] });
  const room = model.roomName(control) ? displayRoomName(model.roomName(control)) : undefined;
  const isSensor = sum.sensor !== undefined || control.type === 'Meter';
  const expert = settings.expertDetails;
  const pulsedAt = useApp((st) => st.lastPulse[control.uuidAction]);

  // the back link already names the room, so the header does not repeat it (P1-10)
  return (
    <div ref={top} className="device-page">
      <PageHead title={control.name} back={{ to: control.room ? `/rooms/${control.room}` : '/rooms', label: room ?? 'Back' }} />
      <div className="device-layout">
      <div className="device-main">
      <div className="hero">
        {control.type === 'Pushbutton' ? (
          // a pushbutton has no state: the hero says what it is and when this app last pushed it, not the verb "Push"
          <>
            <div className="value" data-testid="detail-value">{pulsedAt ? 'Pushed' : 'Ready'}</div>
            <div className="sub" data-testid="last-pulse">{pulsedAt ? `Last pushed ${fmtTime(Math.floor(pulsedAt / 1000))}` : 'Not pushed from this app yet'}</div>
          </>
        ) : (
          <>
            <div className="value" data-testid="detail-value">{sum.primary}</div>
            {sum.secondary && <div className="sub">{sum.secondary}</div>}
          </>
        )}
      </div>
      <Controls control={control} />
      {control.isSecured && <p className="note" style={{ marginTop: 'var(--s-2)' }} data-testid="secured-note"><Icon name="lock" size={14} /> Protected by the visualization password.</p>}
      </div>
      <div className="device-side">
      {charts.length > 0 && (
        <section className="section" style={{ marginTop: 'var(--s-4)' }}>
          <div className="toolbar"><h2 style={{ fontSize: 'var(--fs-lg)' }}>History</h2><RangeSelector value={range} onChange={setRange} /></div>
          <div className="stack" style={{ gap: 'var(--s-3)' }}>
            {charts.map(({ desc: d, target }, i) => <ChartCard key={d.key} desc={d} target={target} range={range} title={quantityLabel(d)} subtitle={d.controlUuid !== control.uuidAction ? d.controlName : undefined} height={220} colorIndex={i} />)}
          </div>
        </section>
      )}
      {charts.length === 0 && isSensor && (
        <div className="panel" style={{ marginTop: 'var(--s-4)' }}><h3>History</h3><p className="note">No history for this device yet.</p></div>
      )}
      {control.details?.hasHistory && <div style={{ marginTop: 'var(--s-3)' }}><HistoryTimeline uuid={control.uuidAction} /></div>}
      <div className="panel">
        <h3>Details</h3>
        <dl className="kv">
          <dt>Kind</dt><dd>{kindLabel(control.type)}</dd>
          {expert && <><dt>Type</dt><dd data-testid="expert-type">{control.type}</dd></>}
          <dt>Room</dt><dd>{control.room ? <Link to={`/rooms/${control.room}`}>{room}</Link> : '–'}</dd>
          <dt>Category</dt><dd>{model.category(control)?.name ?? '–'}</dd>
        </dl>
        {expert && (
          <div style={{ marginTop: 'var(--s-3)' }} data-testid="confirm-override">
            <div className="meta" style={{ marginBottom: 'var(--s-1)' }}>Ask before sending{control.isSecured ? ' (a secured device always asks for its password instead)' : ''}</div>
            <div className="seg" role="group" aria-label="Ask before sending">
              {([['auto', 'Automatic'], ['ask', 'Always'], ['never', 'Never']] as const).map(([v, label]) => {
                const cur = settings.confirmOverride?.[control.uuidAction] ?? 'auto';
                return <button key={v} aria-pressed={cur === v} data-testid={`override-${v}`} onClick={() => {
                  const next = { ...settings.confirmOverride };
                  if (v === 'auto') delete next[control.uuidAction]; else next[control.uuidAction] = v;
                  useApp.getState().setSettings({ confirmOverride: next });
                }}>{label}</button>;
              })}
            </div>
          </div>
        )}
        <div className="btn-row" style={{ marginTop: 'var(--s-3)' }}>
          <button className="btn" onClick={togglePin} aria-pressed={pinned} data-testid="pin">{pinned ? 'Remove from Home' : 'Pin to Home'}</button>
        </div>
      </div>
      {expert && <StatesTable control={control} />}
      </div>
      </div>
    </div>
  );
}
