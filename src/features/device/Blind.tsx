import { useMemo } from 'react';
import { useApp } from '../../app/appStore';
import { stateStore, useStateVersion } from '../../app/stateStore';
import { CommandButton, PendingNote, type CommandApi } from '../../components/CommandButton';
import { Icon } from '../../components/Icon';
import { Commands } from '@bramasole/core/loxone/commands';
import type { LoxControl } from '@bramasole/core/loxone/structure';
import { SliderControl } from './common';

/** The blind drawn at its position: slats from the top down to `pos` (0 open .. 1 closed), tilted by `slat` (0 horizontal .. 1 vertical). */
export function BlindGlyph({ pos, slat }: { pos: number; slat: number }) {
  const h = 64, w = 56, n = 8, covered = Math.round(Math.min(1, Math.max(0, pos)) * h);
  const slatH = h / n;
  return (
    <svg width={w} height={h + 8} viewBox={`0 0 ${w} ${h + 8}`} role="img" aria-label={`Blind ${Math.round(pos * 100)}% closed`} className="blind-glyph" data-testid="blind-glyph">
      <rect x="1" y="1" width={w - 2} height={h + 6} rx="4" fill="none" stroke="currentColor" strokeOpacity="0.45" strokeWidth="2" />
      {covered > 1 && <rect x="3" y={3 + covered - 1.5} width={w - 6} height="3" rx="1.5" fill="currentColor" data-testid="blind-rail" />}
      {Array.from({ length: n }, (_, i) => {
        const y = 3 + i * slatH;
        if (y - 3 >= covered) return null;
        const th = Math.max(1.5, slatH * (0.35 + 0.6 * slat));
        return <rect key={i} x="4" y={y} width={w - 8} height={th} rx="1" fill="currentColor" fillOpacity={0.55 + 0.4 * slat} />;
      })}
    </svg>
  );
}

/** Jalousie (P1-1b): position slider (manualPosition), slats (manualLamelle) for blinds, Auto toggle with its real state, Shade. */
export function BlindPanel({ control, cmd }: { control: LoxControl; cmd: CommandApi }) {
  const model = useApp((s) => s.model)!;
  const uuids = useMemo(() => ['position', 'shadePosition', 'autoActive', 'autoAllowed', 'up', 'down', 'locked', 'safetyActive'].map((n) => model.stateUuid(control, n)).filter(Boolean) as string[], [model, control]);
  useStateVersion(uuids);
  const n = (name: string) => stateStore.num(model.stateUuid(control, name));
  const isAutomatic = !!control.details?.isAutomatic;
  const auto = (n('autoActive') ?? 0) > 0;
  const animation = typeof control.details?.animation === 'number' ? control.details.animation : 0;
  const hasSlats = animation === 0 && model.stateUuid(control, 'shadePosition') !== undefined;
  const locked = (n('locked') ?? 0) > 0 || (n('safetyActive') ?? 0) > 0;
  const moving = (n('up') ?? 0) > 0 || (n('down') ?? 0) > 0;
  return (
    <div className="panel" data-testid="blind-panel">
      <div className="blind-head">
        <BlindGlyph pos={n('position') ?? 0} slat={n('shadePosition') ?? 0} />
        <div className="grow">
          <h3 style={{ marginBottom: 'var(--s-2)' }}>Blind</h3>
          {locked && <p className="note" data-testid="blind-locked">Locked by the system right now.</p>}
          {moving && <p className="note">Moving…</p>}
        </div>
      </div>
      <div className="btn-row">
        <CommandButton cmd={cmd} command={Commands.blindUp} testId="blind-open"><Icon name="up" />Open</CommandButton>
        <CommandButton cmd={cmd} command={Commands.blindStop} testId="blind-stop"><Icon name="stop" />Stop</CommandButton>
        <CommandButton cmd={cmd} command={Commands.blindDown} testId="blind-close"><Icon name="down" />Close</CommandButton>
      </div>
      <div style={{ marginTop: 'var(--s-3)' }}>
        <SliderControl control={control} stateName="position" scale={100} label="Position" unit="% closed" hint={['Open', 'Closed']} disabled={cmd.busy} onCommit={(v) => cmd.send(Commands.blindPosition(v))} />
      </div>
      {hasSlats && <SliderControl control={control} stateName="shadePosition" scale={100} label="Slats" unit="%" hint={['Horizontal', 'Closed']} disabled={cmd.busy} onCommit={(v) => cmd.send(Commands.blindSlats(v))} />}
      <div className="field" style={{ marginTop: 'var(--s-3)' }}>
        <label>Mode</label>
        <div className="seg" role="group" aria-label="Blind mode">
          {isAutomatic && <button aria-pressed={auto} disabled={cmd.busy} aria-busy={cmd.active(Commands.blindAuto) || undefined} data-testid="blind-auto" onClick={() => cmd.send(Commands.blindAuto)}>Auto</button>}
          <button aria-pressed={false} disabled={cmd.busy} aria-busy={cmd.active(Commands.blindShade) || undefined} data-testid="blind-shade" onClick={() => cmd.send(Commands.blindShade)}>Shade</button>
          {isAutomatic && <button aria-pressed={!auto} disabled={cmd.busy} aria-busy={cmd.active(Commands.blindNoAuto) || undefined} data-testid="blind-manual" onClick={() => cmd.send(Commands.blindNoAuto)}>Manual</button>}
        </div>
        {isAutomatic && <p className="note" style={{ marginTop: 'var(--s-1)' }}>{auto ? 'Auto follows sun and weather.' : 'Manual: the blind only moves when you say so.'}</p>}
      </div>
      <PendingNote cmd={cmd} />
    </div>
  );
}
