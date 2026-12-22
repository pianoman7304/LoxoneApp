import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useApp } from '../app/appStore';
import { useRoomSummary } from '../app/hooks';
import { DeviceCard } from '../components/DeviceCard';
import { useFloors, useHouseMapping, useHouseRoomsStore } from '../app/house';
import { displayRoomName } from '@bramasole/core/house/names';
import { AssignFloorsSheet } from '../components/AssignFloorsSheet';
import { Icon } from '../components/Icon';
import { PageHead } from '../components/PageHead';
import type { RoomSummary } from '@bramasole/core/loxone/summary';
import type { LoxRoom } from '@bramasole/core/loxone/structure';

export function SummaryChips({ s }: { s: RoomSummary }) {
  return (
    <span className="chips">
      {s.tempText && <span className="chip"><Icon name="temp" />{s.tempText}</span>}
      {s.humidityText && <span className="chip"><Icon name="humidity" />{s.humidityText}</span>}
      {s.co2 !== undefined && s.alerts > 0 && <span className="chip" data-tone="warn"><Icon name="co2" />{Math.round(s.co2)}</span>}
      {s.lightsOn > 0 && <span className="chip" data-tone="on"><Icon name="bulb" />{s.lightsOn} on</span>}
      {s.windowsOpen > 0 && <span className="chip" data-tone="warn"><Icon name="window" />{s.windowsOpen} open</span>}
    </span>
  );
}

function RoomRow({ uuid, name, count }: { uuid: string; name: string; count: number }) {
  const s = useRoomSummary(uuid);
  return (
    <Link to={`/rooms/${uuid}`} className="row room-row" data-testid="room-row">
      <span className="grow"><span className="title" lang="de">{displayRoomName(name)}</span><br /><span className="meta">{count} {count === 1 ? 'device' : 'devices'}</span></span>
      <SummaryChips s={s} />
      <Icon name="chevron" size={18} />
    </Link>
  );
}

export function Rooms() {
  const model = useApp((s) => s.model)!;
  const dismissed = useApp((s) => s.settings.floorsPromptDismissed);
  const { floors, unassigned: live } = useFloors();
  // the house model decides many floors: wait until rooms.json has loaded (or failed) before saying a room has no floor (P1-11)
  const load = useHouseRoomsStore((s) => s.load);
  const settled = useHouseRoomsStore((s) => s.rooms !== null || s.error !== null);
  useEffect(() => { void load(); }, [load]);
  const unassigned = settled ? live : [];
  // the sheet works on the list as it was when it opened: rows must not vanish while you pick
  const [sheet, setSheet] = useState<LoxRoom[] | null>(null);
  const open = () => setSheet(unassigned);
  useEffect(() => { if (settled && unassigned.length > 0 && !dismissed) setSheet((cur) => cur ?? unassigned); }, [settled, unassigned.length, dismissed]); // eslint-disable-line react-hooks/exhaustive-deps
  const close = () => { setSheet(null); useApp.getState().setSettings({ floorsPromptDismissed: true }); };
  return (
    <>
      <PageHead title="Rooms" sub={`${model.rooms.length} rooms on ${floors.filter((f) => f.id !== 'OTHER').length} levels`} />
      {unassigned.length > 0 && (
        <button className="alert-row" style={{ width: '100%' }} onClick={open} data-testid="assign-floors-cta">
          <Icon name="alert" />{unassigned.length} {unassigned.length === 1 ? 'room needs' : 'rooms need'} a floor. Assign floors
        </button>
      )}
      {floors.map((f) => (
        <section key={f.id} data-testid={`floor-${f.id}`}>
          <div className="floor-head"><h2>{f.id === 'OTHER' || f.id === 'AUSSEN' ? f.name : `${f.short} · ${f.name}`}</h2><span>{f.rooms.length} {f.rooms.length === 1 ? 'room' : 'rooms'}</span></div>
          <div className="list">
            {f.rooms.map((r) => <RoomRow key={r.uuid} uuid={r.uuid} name={r.name} count={model.controlsInRoom(r.uuid).length} />)}
          </div>
        </section>
      ))}
      {sheet && <AssignFloorsSheet rooms={sheet} onClose={close} />}
    </>
  );
}

const ORDER = ['lights', 'shading', 'indoortemperature', 'doorsandwindows', 'safety', 'sensors', 'energy'];

export function RoomPage() {
  const { roomId } = useParams();
  const model = useApp((s) => s.model)!;
  const room = model.roomMap.get(roomId ?? '');
  const s = useRoomSummary(roomId ?? '');
  const groups = useMemo(() => {
    const m = new Map<string, { name: string; order: number; items: ReturnType<typeof model.controlsInRoom> }>();
    for (const c of model.controlsInRoom(roomId ?? '')) {
      const cat = model.category(c);
      const key = cat?.uuid ?? 'other';
      const g = m.get(key) ?? { name: cat?.name ?? 'Other', order: cat ? ORDER.indexOf(cat.type ?? '') : 99, items: [] };
      g.items.push(c); m.set(key, g);
    }
    return [...m.values()].sort((a, b) => (a.order < 0 ? 50 : a.order) - (b.order < 0 ? 50 : b.order));
  }, [model, roomId]);
  const { effective } = useHouseMapping();
  const onPlan = [...effective.values()].some((l) => l.uuid === roomId);
  if (!room) return <><PageHead title="Room not found" back={{ to: '/rooms', label: 'Rooms' }} /><div className="empty"><h3>This room no longer exists</h3></div></>;
  return (
    <>
      <PageHead title={displayRoomName(room.name)} sub={<span className="room-sub"><SummaryChips s={s} />{onPlan && <Link to={`/house?room=${room.uuid}`} className="show-on-plan" data-testid="show-on-plan"><Icon name="map" size={16} />Show on plan</Link>}</span>} back={{ to: '/rooms', label: 'Rooms' }} />
      {groups.map((g) => (
        <section className="section" key={g.name} style={{ marginTop: 'var(--s-5)' }}>
          <header><h2>{g.name}</h2></header>
          <div className="grid wide">{g.items.map((c) => <DeviceCard key={c.uuidAction} control={c} />)}</div>
        </section>
      ))}
      {groups.length === 0 && <div className="empty"><h3>No devices</h3><p>Nothing is assigned to this room.</p></div>}
    </>
  );
}
