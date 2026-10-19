import { memo, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { connection } from '../app/connection';
import { useControlSummary } from '../app/hooks';
import type { LoxControl } from '../lib/loxone/structure';
import { Icon } from './Icon';

interface Props { control: LoxControl; roomName?: string; showRoom?: boolean }

/**
 * Tap toggles (when the control has a primary action), long-press or the chevron opens the detail.
 * Controls without a safe toggle (windows, gates, alarms, sensors) open the detail on tap.
 */
export const DeviceCard = memo(function DeviceCard({ control, roomName, showRoom }: Props) {
  const s = useControlSummary(control);
  const nav = useNavigate();
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const long = useRef(false);
  const open = useCallback(() => nav(`/device/${control.uuidAction}`), [nav, control.uuidAction]);

  const down = () => {
    long.current = false;
    timer.current = setTimeout(() => { long.current = true; navigator.vibrate?.(10); open(); }, 450);
  };
  const cancel = () => clearTimeout(timer.current);
  const click = () => {
    if (long.current) { long.current = false; return; }
    if (s.tap) void connection.send(control, s.tap.command);
    else open();
  };
  const small = s.primary.length > 11;

  return (
    <div className="card" data-tone={s.tone} data-testid="device-card" data-type={control.type} data-name={control.name}>
      <button
        className="card-main"
        onPointerDown={down} onPointerUp={cancel} onPointerLeave={cancel} onPointerCancel={cancel}
        onContextMenu={(e) => { e.preventDefault(); open(); }}
        onClick={click}
        aria-label={`${control.name}, ${s.primary}${s.tap ? `. ${s.tap.label}` : ''}`}
      >
        <span className="card-top"><span className="card-icon"><Icon name={s.icon} /></span></span>
        <span>
          <span className={`card-value${small ? ' small' : ''}`} data-testid="card-value">{s.primary}</span>
          {s.secondary && <span className="card-sub" style={{ display: 'block' }}>{s.secondary}</span>}
          <span className="card-name" style={{ display: 'block', marginTop: 4 }}>{control.name}</span>
          {showRoom && roomName && <span className="card-room" style={{ display: 'block' }}>{roomName}</span>}
        </span>
      </button>
      <button className="chevron" aria-label={`Open details for ${control.name}`} onClick={open}><Icon name="chevron" /></button>
    </div>
  );
});
