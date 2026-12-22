import { useCallback } from 'react';
import { connection } from '../app/connection';
import { usePendingStatus, type PendingStatus } from '../app/pending';
import type { LoxControl } from '@bramasole/core/loxone/structure';

/** the command last sent to each control: the spinner sits on the button that was pressed */
const lastCommand = new Map<string, string>();
/** timed commands (`override/1/{until}`) differ on every render: compare their verb and mode only */
const cmdKey = (c: string) => (c.startsWith('override/') ? c.split('/').slice(0, 2).join('/') : c);

export interface CommandApi {
  status: PendingStatus;
  /** a command is in flight (or the password sheet is open): every button of the control is locked */
  busy: boolean;
  send(command: string): void;
  /** true for the button whose command is the one in flight */
  active(command: string): boolean;
}

/** Command surface of one control: guarded sends (no double send while pending) plus its pending status. */
export function useCommand(control: LoxControl): CommandApi {
  const status = usePendingStatus(control.uuidAction);
  const busy = status !== 'idle';
  const send = useCallback((command: string) => {
    lastCommand.set(control.uuidAction, cmdKey(command));
    void connection.send(control, command, { guard: true });
  }, [control]);
  return { status, busy, send, active: (c) => busy && lastCommand.get(control.uuidAction) === cmdKey(c) };
}

/** A device-page button that sends one command: aria-busy, disabled and a small spinner while it is in flight. */
export function CommandButton({ cmd, command, className = 'btn', children, testId, label, disabled }: {
  cmd: CommandApi; command: string; className?: string; children: React.ReactNode; testId?: string; label?: string; disabled?: boolean;
}) {
  const here = cmd.active(command);
  return (
    <button className={className} disabled={cmd.busy || disabled} aria-busy={here || undefined} aria-label={label} data-testid={testId} data-pending={here ? 'true' : undefined} onClick={() => cmd.send(command)}>
      {here ? <span className="btn-spin" aria-hidden="true" /> : null}{children}
    </button>
  );
}

/** "Still sending…" after 4 s, "Waiting for the password…" while the sheet is open. Quiet otherwise. */
export function PendingNote({ cmd }: { cmd: CommandApi }) {
  if (cmd.status !== 'slow' && cmd.status !== 'locked') return <div className="pending-note" aria-live="polite" />;
  return (
    <div className="pending-note" role="status" aria-live="polite" data-testid="pending-note" data-status={cmd.status}>
      <span className="btn-spin" aria-hidden="true" />{cmd.status === 'slow' ? 'Still sending…' : 'Waiting for your answer…'}
    </div>
  );
}
