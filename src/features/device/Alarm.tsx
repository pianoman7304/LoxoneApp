import { useMemo } from 'react';
import { useApp } from '../../app/appStore';
import { stateStore, useStateVersion } from '../../app/stateStore';
import { CommandButton, PendingNote, type CommandApi } from '../../components/CommandButton';
import type { LoxControl } from '@bramasole/core/loxone/structure';
import { formatRemaining } from '@bramasole/core/loxone/irc';
import { useNow } from './common';

/**
 * Alarm (P1-1d). Commands per the structure file: on/{0|1} (arm without / with movement detection), delayedon/{0|1} (with the
 * configured exit delay), off, quit. Disarming is confirmed centrally unless the control is secured (password = confirmation).
 */
export function AlarmPanel({ control, cmd }: { control: LoxControl; cmd: CommandApi }) {
  const model = useApp((s) => s.model)!;
  const uuids = useMemo(() => ['armed', 'level', 'armedAt', 'disabledMove'].map((n) => model.stateUuid(control, n)).filter(Boolean) as string[], [model, control]);
  useStateVersion(uuids);
  const now = useNow(1000);
  const n = (name: string) => stateStore.num(model.stateUuid(control, name));
  const armed = (n('armed') ?? 0) > 0;
  const level = n('level') ?? 0;
  const armedAt = n('armedAt') ?? 0;
  const arming = armedAt * 1000 > now;
  const motionOff = (n('disabledMove') ?? 0) > 0;
  return (
    <div className="panel" data-testid="alarm-panel">
      <h3>Alarm system</h3>
      {arming && <p className="note" data-testid="alarm-arming" style={{ marginBottom: 'var(--s-3)' }}>Arming in {formatRemaining(Math.max(1, armedAt - now / 1000))}</p>}
      {armed && !arming && <p className="note" style={{ marginBottom: 'var(--s-3)' }}>{motionOff ? 'Armed without motion detection (staying home).' : 'Armed with motion detection.'}</p>}
      {!armed ? (
        <div className="btn-row" style={{ flexDirection: 'column' }}>
          <CommandButton cmd={cmd} command="delayedon/1" className="btn primary" testId="alarm-arm">Arm, leaving (with delay)</CommandButton>
          <CommandButton cmd={cmd} command="on/0" testId="alarm-arm-home">Arm, staying home (no motion)</CommandButton>
          <CommandButton cmd={cmd} command="on/1" testId="alarm-arm-now">Arm now (with motion)</CommandButton>
          {level > 0 && <CommandButton cmd={cmd} command="quit" testId="alarm-quit">Acknowledge alarm</CommandButton>}
        </div>
      ) : (
        <div className="btn-row">
          <CommandButton cmd={cmd} command="off" className="btn danger" testId="alarm-disarm">Disarm</CommandButton>
          {level > 0 && <CommandButton cmd={cmd} command="quit" testId="alarm-quit">Acknowledge alarm</CommandButton>}
        </div>
      )}
      <PendingNote cmd={cmd} />
    </div>
  );
}
