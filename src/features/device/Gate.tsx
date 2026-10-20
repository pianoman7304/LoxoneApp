import { useMemo } from 'react';
import { useApp } from '../../app/appStore';
import { stateStore, useStateVersion } from '../../app/stateStore';
import { CommandButton, PendingNote, type CommandApi } from '../../components/CommandButton';
import { Commands } from '../../lib/loxone/commands';
import type { LoxControl } from '../../lib/loxone/structure';
import { PositionBar } from './common';

/** Gate (P0-3): a position bar, Open / Close disabled while the Miniserver prevents them, Stop only while moving. Open is confirmed centrally. */
export function GatePanel({ control, cmd }: { control: LoxControl; cmd: CommandApi }) {
  const model = useApp((s) => s.model)!;
  const uuids = useMemo(() => ['position', 'active', 'preventOpen', 'preventClose'].map((n) => model.stateUuid(control, n)).filter(Boolean) as string[], [model, control]);
  useStateVersion(uuids);
  const n = (name: string) => stateStore.num(model.stateUuid(control, name));
  const pos = n('position') ?? 0;
  const act = n('active') ?? 0;
  const noOpen = (n('preventOpen') ?? 0) > 0, noClose = (n('preventClose') ?? 0) > 0;
  const label = act > 0 ? `Opening… ${Math.round(pos * 100)}%` : act < 0 ? `Closing… ${Math.round(pos * 100)}%` : pos <= 0.01 ? 'Closed' : pos >= 0.99 ? 'Open' : `${Math.round(pos * 100)}% open`;
  return (
    <div className="panel">
      <h3>Gate</h3>
      <PositionBar value={pos} label={label} moving={act !== 0} testId="gate-bar" />
      <div className="btn-row" style={{ marginTop: 'var(--s-3)' }}>
        <CommandButton cmd={cmd} command={Commands.gateOpen} testId="gate-open" disabled={noOpen}>Open</CommandButton>
        <CommandButton cmd={cmd} command={Commands.gateStop} testId="gate-stop" disabled={act === 0}>Stop</CommandButton>
        <CommandButton cmd={cmd} command={Commands.gateClose} testId="gate-close" disabled={noClose}>Close</CommandButton>
      </div>
      {(noOpen || noClose) && <p className="note" style={{ marginTop: 'var(--s-2)' }} data-testid="gate-blocked">{noOpen && noClose ? 'Opening and closing are blocked right now.' : noOpen ? 'Opening is blocked right now.' : 'Closing is blocked right now.'}</p>}
      <PendingNote cmd={cmd} />
    </div>
  );
}
