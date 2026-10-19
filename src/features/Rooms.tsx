import { useMemo } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useApp } from '../app/appStore';
import { useRoomSummary } from '../app/hooks';
import { DeviceCard } from '../components/DeviceCard';
import { Icon } from '../components/Icon';
import { PageHead } from '../components/PageHead';
import { groupByFloor } from '../lib/loxone/floors';
import type { RoomSummary } from '../lib/loxone/summary';

export function SummaryChips({ s }: { s: RoomSummary }) {
  return (
    <span className="chips">
      {s.tempText && <span className="chip"><Icon name="temp" />{s.tempText}</span>}
      {s.humidityText && <span className="chip"><Icon name="humidity" />{s.humidityText}</span>}
      {s.co2 !== undefined && s.alerts > 0 && <span className="chip" data-tone="warn"><Icon name="co2" />{Math.round(s.co2)}</span>}
      {s.lightsTotal > 0 && <span className="chip" data-tone={s.lightsOn ? 'on' : undefined}><Icon name="bulb" />{s.lightsOn ? `${s.lightsOn} on` : 'off'}</span>}
      {s.windowsOpen > 0 && <span className="chip" data-tone="warn"><Icon name="window" />{s.windowsOpen} open</span>}
    </span>
  );
}

function RoomRow({ uuid, name, count }: { uuid: string; name: string; count: number }) {
  const s = useRoomSummary(uuid);
  return (
    <Link to={`/rooms/${uuid}`} className="row" data-testid="room-row">
      <span className="grow"><span className="title">{name}</span><br /><span className="meta">{count} devices</span></span>
      <SummaryChips s={s} />
      <Icon name="chevron" size={18} />
    </Link>
  );
}

export function Rooms() {
  const model = useApp((s) => s.model)!;
  const overrides = useApp((s) => s.settings.floorOverrides);
  const floors = useMemo(() => groupByFloor(model.rooms, overrides), [model, overrides]);
  return (
    <>
      <PageHead title="Rooms" sub={`${model.rooms.length} rooms on ${floors.length} levels`} />
      {floors.map((f) => (
        <section key={f.id} data-testid={`floor-${f.id}`}>
          <div className="floor-head"><h2>{f.id === 'OTHER' || f.id === 'AUSSEN' ? f.name : `${f.short} · ${f.name}`}</h2><span>{f.rooms.length} rooms</span></div>
          <div className="list">
            {f.rooms.map((r) => <RoomRow key={r.uuid} uuid={r.uuid} name={r.name} count={model.controlsInRoom(r.uuid).length} />)}
          </div>
        </section>
      ))}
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
  if (!room) return <><PageHead title="Room not found" back={{ to: '/rooms', label: 'Rooms' }} /><div className="empty"><h3>This room no longer exists</h3></div></>;
  return (
    <>
      <PageHead title={room.name} sub={<SummaryChips s={s} />} back={{ to: '/rooms', label: 'Rooms' }} />
      {groups.map((g) => (
        <section className="section" key={g.name} style={{ marginTop: 'var(--s-5)' }}>
          <header><h2>{g.name}</h2></header>
          <div className="grid">{g.items.map((c) => <DeviceCard key={c.uuidAction} control={c} />)}</div>
        </section>
      ))}
      {groups.length === 0 && <div className="empty"><h3>No devices</h3><p>Nothing is assigned to this room.</p></div>}
    </>
  );
}
