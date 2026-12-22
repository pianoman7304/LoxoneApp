import { memo, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { connection } from '../app/connection';
import { useControlSummary, useStatesReady } from '../app/hooks';
import { usePending } from '../app/pending';
import type { LoxControl } from '@bramasole/core/loxone/structure';
import { displayRoomName } from '@bramasole/core/house/names';
import { Icon } from './Icon';
import { ago } from './ConnectionBanner';
import { useApp } from '../app/appStore';

interface Props { control: LoxControl; roomName?: string; showRoom?: boolean }

/**
 * Tap semantics (P0-3): only lights, switches, dimmers and pushbuttons toggle on tap (`summary.tap`).
 * Blinds, gates, windows, the alarm and sensors open the detail page; those cards show a chevron
 * because that is what a chevron means. Toggle cards have none: long-press, right-click or
 * Shift+Enter opens the detail instead. While a command is pending (P0-2) taps are ignored and the
 * icon shows a progress ring.
 */
export const DeviceCard = memo(function DeviceCard({ control, roomName, showRoom }: Props) {
  const live = useControlSummary(control);
  const ready = useStatesReady();
  // before the first states arrive a default ("Off", "Closed") would be a made-up fact
  const phase = useApp((st) => st.conn.phase);
  const stale = useApp((st) => st.stale);
  const snapshotAt = useApp((st) => st.snapshotAt);
  const lastUpdate = useApp((st) => st.conn.lastUpdate);
  // offline (P1-2d): dimmed, "last known", and a tap explains instead of sending
  const offline = ready && (stale || !(phase === 'connected' || phase === 'degraded'));
  // ... and per control: its own primary state must have a value (P0-1), the global flag alone is not enough
  const s = !ready || !live.known ? { ...live, primary: '–', secondary: undefined, tone: 'neutral' as const, active: false, tap: null } : live;
  const busy = usePending(control.uuidAction);
  const nav = useNavigate();
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const long = useRef(false);
  const open = useCallback(() => nav(`/device/${control.uuidAction}`), [nav, control.uuidAction]);
  const toggles = !!s.tap;

  const down = () => {
    long.current = false;
    if (!toggles) return;
    timer.current = setTimeout(() => { long.current = true; navigator.vibrate?.(10); open(); }, 450);
  };
  const cancel = () => clearTimeout(timer.current);
  const click = (e: React.MouseEvent) => {
    if (long.current) { long.current = false; return; }
    if (!s.tap) { open(); return; }
    if (e.shiftKey) { open(); return; }
    if (offline) { useApp.getState().toast('Offline: showing the last known state. Commands are paused until the connection is back.', 'info'); return; }
    void connection.send(control, s.tap.command, { guard: true });
  };
  const small = s.primary.length > 11;

  return (
    <div className="card" data-tone={offline ? 'neutral' : s.tone} data-offline={offline ? 'true' : undefined} data-pending={busy ? 'true' : undefined} data-nav={toggles ? undefined : 'true'} data-testid="device-card" data-type={control.type} data-name={control.name}>
      <button
        className="card-main"
        onPointerDown={down} onPointerUp={cancel} onPointerLeave={cancel} onPointerCancel={cancel}
        onContextMenu={(e) => { e.preventDefault(); open(); }}
        onClick={click}
        aria-busy={busy || undefined}
        aria-keyshortcuts={toggles ? 'Shift+Enter' : undefined}
        aria-label={`${control.name}, ${s.primary}${s.tap ? `. ${s.tap.label}. Long press for details` : '. Opens details'}`}
      >
        <span className="card-top"><span className="card-icon"><Icon name={s.icon} />{busy && <span className="ring" aria-hidden="true" />}</span></span>
        <span>
          <span className={`card-value${small ? ' small' : ''}`} data-testid="card-value">{s.primary}</span>
          {offline ? <span className="card-sub" style={{ display: 'block' }} data-testid="last-known"><span className="sr-only">last known · </span><span className="lk"><Icon name="clock" size={12} />{ago(stale ? snapshotAt ?? lastUpdate : lastUpdate ?? snapshotAt ?? undefined, Date.now()).replace(/ ago$/, '')}</span></span>
            : s.secondary && control.type !== 'Meter' && <span className="card-sub" style={{ display: 'block' }}>{s.secondary}</span>}
          <span className="card-name" style={{ display: 'block', marginTop: 4 }}>{control.name}</span>
          {showRoom && roomName && <span className="card-room" style={{ display: 'block' }}>{displayRoomName(roomName)}</span>}
        </span>
      </button>
      {!toggles && <span className="chevron" aria-hidden="true"><Icon name="chevron" /></span>}
    </div>
  );
});
