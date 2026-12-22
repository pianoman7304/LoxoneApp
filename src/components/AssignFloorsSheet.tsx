import { useEffect } from 'react';
import { useApp } from '../app/appStore';
import { setFloor } from '../app/house';
import type { LoxRoom } from '@bramasole/core/loxone/structure';
import { displayRoomName } from '@bramasole/core/house/names';
import { FloorPicker } from './FloorPicker';

/** First-run sheet: the Miniserver has no floors, so rooms we could not place are assigned here (no silent "Other"). */
export function AssignFloorsSheet({ rooms, onClose }: { rooms: LoxRoom[]; onClose(): void }) {
  const overrides = useApp((s) => s.settings.floorOverrides);
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose(); window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [onClose]);
  return (
    <div className="confirm-back" role="presentation" onClick={onClose}>
      <div className="confirm sheet-tall" role="dialog" aria-modal="true" aria-label="Assign floors" onClick={(e) => e.stopPropagation()} data-testid="assign-floors">
        <h3>Assign floors</h3>
        <p className="note">The Miniserver does not know floors, and these rooms could not be placed from their names or the house model. Choose where each one belongs.</p>
        <div className="stack sheet-scroll">
          {rooms.map((r) => (
            <div key={r.uuid} className="assign-row">
              <span className="title">{displayRoomName(r.name)}</span>
              <FloorPicker value={overrides[r.uuid] ?? null} label={`Floor for ${displayRoomName(r.name)}`} onChange={(f) => setFloor(r.uuid, f)} />
            </div>
          ))}
        </div>
        <div className="btn-row"><button className="btn primary" onClick={onClose} data-testid="assign-done">Done</button></div>
      </div>
    </div>
  );
}
