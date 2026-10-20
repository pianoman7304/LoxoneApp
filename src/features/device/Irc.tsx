import { useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../../app/appStore';
import { connection } from '../../app/connection';
import { stateUuidsOf, makeReader } from '../../app/reader';
import { useStateVersion } from '../../app/stateStore';
import { CommandButton, PendingNote, type CommandApi } from '../../components/CommandButton';
import { Icon } from '../../components/Icon';
import { Commands, IRC_STEP } from '../../lib/loxone/commands';
import { formatValue } from '../../lib/loxone/format';
import { IRC_MODES, activeTimer, formatRemaining, ircTimerModes, ircView, overrideDurations } from '../../lib/loxone/irc';
import { StepAccumulator } from '../../lib/loxone/stepper';
import { unixToLoxLocal } from '../../lib/loxone/tz';
import type { LoxControl } from '../../lib/loxone/structure';
import { useNow } from './common';

const timeFmt = (unix: number, tz: string) => new Intl.DateTimeFormat('de-CH', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: tz }).format(new Date(unix * 1000));

/** Thermostat (P1-1a): comfort stepper that accumulates taps, mode chips with a duration, the running timer with a countdown. */
export function ThermostatPanel({ control, cmd }: { control: LoxControl; cmd: CommandApi }) {
  const model = useApp((s) => s.model)!;
  const tz = useApp((s) => s.settings.miniserverTz);
  const uuids = useMemo(() => stateUuidsOf([control]), [control]);
  useStateVersion(uuids);
  const v = ircView(control, makeReader(model));
  const f = control.details?.format ?? '%.1f°';
  const fmt = (x: number | undefined) => formatValue(x, f).text;
  const now = useNow(15_000);
  const nowUnix = Math.floor(now / 1000);

  // ---- accumulating stepper
  const [pending, setPending] = useState<number | null>(null);
  const acc = useRef<StepAccumulator | null>(null);
  if (!acc.current) acc.current = new StepAccumulator({ step: IRC_STEP, min: 5, max: 35, send: (t) => connection.send(control, Commands.setComfortModeTemp(t)), onChange: setPending });
  useEffect(() => { const a = acc.current; return () => a?.cancel(); }, []);
  useEffect(() => { acc.current?.confirmed(v.comfortEffective); }, [v.comfortEffective, v.offset]);
  const base = v.comfortEffective;
  const shown = pending ?? base;
  const canStep = base !== undefined;
  const adjusted = Math.abs(v.offset) > 0.001;

  // ---- modes + timers
  const modes = ircTimerModes(control);
  const durations = overrideDurations(nowUnix, tz);
  const [dur, setDur] = useState('2h');
  const chosen = durations.find((d) => d.key === dur) ?? durations[1];
  const timer = activeTimer(v, tz);
  const startMode = (id: number) => cmd.send(Commands.override(id, unixToLoxLocal(chosen.endUnix, tz), id === 3 ? (v.target ?? v.comfortEffective) : undefined));

  return (
    <>
      <div className="panel" data-testid="thermostat">
        <h3>Comfort temperature</h3>
        <div className="btn-row" style={{ alignItems: 'center', flexWrap: 'nowrap' }}>
          <button className="btn" style={{ flex: 1 }} aria-label="Lower comfort temperature by 0.5" disabled={!canStep} data-testid="irc-minus" onClick={() => base !== undefined && acc.current!.tap(-1, base)}><Icon name="minus" /></button>
          <div style={{ flex: 2, textAlign: 'center' }}>
            <div className="num" style={{ fontSize: 'var(--fs-2xl)', fontWeight: 700, opacity: pending !== null ? 0.6 : 1 }} data-testid="target-temp" data-pending={pending !== null ? 'true' : undefined}>{fmt(shown)}</div>
            <div className="note" style={{ minHeight: 18 }} data-testid="irc-pending" aria-live="polite">{pending !== null ? `Setting ${fmt(pending)}…` : ''}</div>
          </div>
          <button className="btn" style={{ flex: 1 }} aria-label="Raise comfort temperature by 0.5" disabled={!canStep} data-testid="irc-plus" onClick={() => base !== undefined && acc.current!.tap(1, base)}><Icon name="plus" /></button>
        </div>
        <p className="note" style={{ marginTop: 'var(--s-3)' }} data-testid="irc-note">
          {adjusted ? `Adjusted by ${v.offset > 0 ? '+' : ''}${v.offset.toFixed(1)}° until the end of the comfort period. ` : 'Changes apply until the end of the comfort period. '}
          The schedule is not modified.
        </p>
      </div>
      <div className="panel" data-testid="irc-modes">
        <h3>Mode</h3>
        {timer && (
          <div className="timer-row" data-testid="irc-timer">
            <span><b>{timer.label}</b>{timer.endUnix ? <> until <span className="num" data-testid="irc-until">{timeFmt(timer.endUnix, tz)}</span> <span className="meta">(in {formatRemaining(timer.endUnix - nowUnix)})</span></> : ' until the next schedule change'}</span>
            <CommandButton cmd={cmd} command={Commands.stopOverride} testId="irc-stop-override">Stop</CommandButton>
          </div>
        )}
        <div className="chips-scroll" style={{ flexWrap: 'wrap', overflow: 'visible', margin: 0, padding: 0 }} role="group" aria-label="Mode">
          {[...modes, { id: 3, label: IRC_MODES[3] }].map((m) => (
            <button key={m.id} className="pill-btn" aria-pressed={v.activeMode === m.id} disabled={cmd.busy} aria-busy={cmd.active(`override/${m.id}`) || undefined} data-testid={`irc-mode-${m.id}`} onClick={() => startMode(m.id)}>{m.label}</button>
          ))}
        </div>
        <div className="field" style={{ marginTop: 'var(--s-3)' }}>
          <label>Start a mode for</label>
          <div className="seg" role="group" aria-label="Duration">
            {durations.map((d) => <button key={d.key} aria-pressed={dur === d.key} onClick={() => setDur(d.key)} data-testid={`irc-dur-${d.key}`}>{d.label}</button>)}
          </div>
        </div>
        <dl className="kv" style={{ marginTop: 'var(--s-3)' }}>
          <dt>Active mode</dt><dd data-testid="irc-mode">{v.modeLabel}</dd>
          <dt>Current target</dt><dd>{fmt(v.target)}</dd>
          {v.prepare && <><dt>Status</dt><dd data-testid="irc-prepare">{v.prepare === 'heating' ? 'Heating up' : 'Cooling down'}</dd></>}
          {v.openWindow && <><dt>Window</dt><dd>Open: heating paused</dd></>}
        </dl>
        <PendingNote cmd={cmd} />
      </div>
    </>
  );
}
