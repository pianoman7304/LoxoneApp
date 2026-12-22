import { useMemo, useState } from 'react';
import { useApp } from '../../app/appStore';
import { connection } from '../../app/connection';
import { usePendingStatus } from '../../app/pending';
import { makeReader, stateUuidsOf } from '../../app/reader';
import { stateStore, useStateVersion } from '../../app/stateStore';
import { CommandButton, PendingNote, type CommandApi } from '../../components/CommandButton';
import { Icon } from '../../components/Icon';
import { Commands } from '@bramasole/core/loxone/commands';
import { activeMoodIds, moodsOf } from '@bramasole/core/loxone/controls';
import type { LoxControl } from '@bramasole/core/loxone/structure';
import { parseJsonObject } from '@bramasole/core/loxone/json';

/** One light circuit of a LightControllerV2 (a sub control: Dimmer or Switch). */
function Circuit({ parent, sub, label, disabled }: { parent: LoxControl; sub: LoxControl; label: string; disabled: boolean }) {
  const model = useApp((s) => s.model)!;
  const status = usePendingStatus(sub.uuidAction);
  const isDimmer = sub.type === 'Dimmer';
  const stateName = isDimmer ? 'position' : 'active';
  const uuid = model.stateUuid(sub, stateName);
  useStateVersion(uuid ? [uuid] : []);
  const live = stateStore.num(uuid) ?? 0;
  const busy = status !== 'idle';
  const send = (cmd: string) => { void connection.send(sub, cmd, { guard: true }); };
  void parent;
  return (
    <div className="circuit" data-testid="circuit" data-name={label}>
      <div className="circuit-head">
        <span className="title">{label}</span>
        <span className="num meta" data-testid="circuit-state">{live > 0 ? (isDimmer ? `${Math.round(live)}%` : 'On') : 'Off'}</span>
        <button role="switch" className="switch" aria-checked={live > 0} aria-label={`${label} on or off`} disabled={disabled || busy} aria-busy={busy || undefined} data-testid="circuit-switch" onClick={() => send(live > 0 ? Commands.off : Commands.on)} />
      </div>
      {isDimmer && <CircuitSlider value={Math.round(live)} label={label} disabled={disabled || busy} onCommit={(v) => send(Commands.dim(v))} />}
    </div>
  );
}

function CircuitSlider({ value, label, disabled, onCommit }: { value: number; label: string; disabled: boolean; onCommit(v: number): void }) {
  const [drag, setDrag] = useState<number | null>(null);
  const commit = () => { if (drag !== null) { onCommit(drag); setDrag(null); } };
  return <input type="range" min={0} max={100} step={1} value={drag ?? value} disabled={disabled} aria-label={`${label} brightness`} data-testid="circuit-slider" onChange={(e) => setDrag(Number(e.target.value))} onPointerUp={commit} onKeyUp={commit} />;
}

/** LightControllerV2 (P1-1c): Off / All on, the moods, and under them the circuits (sub controls) as dimmers and switches. */
export function LightPanel({ control, cmd }: { control: LoxControl; cmd: CommandApi }) {
  const model = useApp((s) => s.model)!;
  const subs = useMemo(() => Object.values(control.subControls ?? {}).filter((s) => s.type === 'Dimmer' || s.type === 'Switch'), [control]);
  const uuids = useMemo(() => stateUuidsOf([control, ...subs]), [control, subs]);
  useStateVersion(uuids);
  const r = makeReader(model);
  const moods = moodsOf(control, r);
  const active = activeMoodIds(control, r);
  const names = parseJsonObject<Record<string, string>>(r.text(control, 'circuitNames'));
  const labelOf = (s: LoxControl) => names[s.uuidAction] ?? names[s.uuidAction.split('/').pop() ?? ''] ?? s.name;
  return (
    <>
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
      {subs.length > 0 && (
        <div className="panel" data-testid="circuits">
          <h3>Circuits</h3>
          <div className="stack" style={{ gap: 'var(--s-3)' }}>
            {subs.map((s) => <Circuit key={s.uuidAction} parent={control} sub={s} label={labelOf(s)} disabled={cmd.busy} />)}
          </div>
        </div>
      )}
    </>
  );
}
