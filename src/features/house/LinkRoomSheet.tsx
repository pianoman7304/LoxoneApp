import { useEffect, useMemo, useState } from 'react';
import { useHouseMapping } from '../../app/house';
import { AUTO_THRESHOLD, SUGGEST_THRESHOLD, rankCandidates } from '@bramasole/core/house/mapping';
import { displayRoomName } from '@bramasole/core/house/names';
import type { ModelRoom } from '@bramasole/core/house/rooms';
import { MiniPlan } from './MiniPlan';
import { clearLink, linkModelRoom, markNotLoxone } from './mapActions';

/**
 * Bottom sheet that links ONE model room (P1-6): a large plan with the room highlighted, the Loxone rooms ranked by
 * similarity ("Good match" / "Possible"), "Same as ..." for rooms that are already linked to another model room, and
 * "Not a Loxone room". Used from the mapping screen and straight from the plan (plan-first linking).
 */
export function LinkRoomSheet({ room, modelRooms, onClose }: { room: ModelRoom; modelRooms: ModelRoom[]; onClose(): void }) {
  const { lox, entries } = useHouseMapping();
  const [all, setAll] = useState(false);
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose(); window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [onClose]);
  const entry = entries.find((e) => e.modelId === room.id);
  const ranked = useMemo(() => rankCandidates(room, lox), [room, lox]);
  const usedBy = useMemo(() => {
    const m = new Map<string, string>();
    for (const e of entries) if (e.lox && e.modelId !== room.id && (e.status === 'auto' || e.status === 'manual')) m.set(e.lox.uuid, modelRooms.find((r) => r.id === e.modelId)?.displayName ?? '');
    return m;
  }, [entries, room.id, modelRooms]);
  const good = ranked.filter((c) => c.score >= SUGGEST_THRESHOLD);
  const shown = all ? ranked : good.length ? good.slice(0, 6) : ranked.slice(0, 4);
  const choose = (c: (typeof ranked)[number]) => { linkModelRoom(room.id, c.lox); onClose(); };

  return (
    <div className="confirm-back" role="presentation" onClick={onClose}>
      <div className="confirm sheet-tall link-sheet" role="dialog" aria-modal="true" aria-label={`Link ${room.displayName}`} onClick={(e) => e.stopPropagation()} data-testid="link-sheet">
        <div className="link-sheet-head">
          <MiniPlan rooms={modelRooms} level={room.level} selectedId={room.id} large />
          <div>
            <h3>{displayRoomName(room.displayName)}</h3>
            <p className="note">{room.level} · {room.areaM2.toFixed(0)} m²{entry?.status === 'excluded' ? ' · not a Loxone room' : entry?.lox ? ` · linked to ${displayRoomName(entry.lox.name)}` : ' · not linked'}</p>
          </div>
        </div>
        <div className="sheet-scroll">
          <div className="candidate-list" role="list">
            {shown.map((c) => (
              <button key={c.lox.uuid} role="listitem" className="candidate" data-testid="candidate" data-name={displayRoomName(c.lox.name)} aria-current={entry?.lox?.uuid === c.lox.uuid ? 'true' : undefined} onClick={() => choose(c)}>
                <span className="grow">{displayRoomName(c.lox.name)}</span>
                {usedBy.has(c.lox.uuid) && <span className="chip">Same as {usedBy.get(c.lox.uuid)}</span>}
                {c.score >= AUTO_THRESHOLD ? <span className="chip" data-tone="on">Good match</span> : c.score >= SUGGEST_THRESHOLD ? <span className="chip" data-tone="warn">Possible</span> : null}
              </button>
            ))}
          </div>
          {!all && ranked.length > shown.length && <button className="btn" style={{ width: '100%', marginTop: 'var(--s-2)' }} onClick={() => setAll(true)} data-testid="show-all-lox">Show all {ranked.length} Loxone rooms</button>}
        </div>
        <div className="btn-row">
          <button className="btn" onClick={() => { markNotLoxone([room.id]); onClose(); }} data-testid="not-loxone">Not a Loxone room</button>
          {(entry?.status === 'manual' || entry?.status === 'excluded') && <button className="btn" onClick={() => { clearLink(room.id); onClose(); }} data-testid="link-auto">Automatic</button>}
          <button className="btn" onClick={onClose}>Cancel</button>
        </div>
      </div>
    </div>
  );
}
