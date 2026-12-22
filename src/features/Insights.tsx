import { useCallback, useMemo, useState } from 'react';
import { useApp } from '../app/appStore';
import type { RangeKey, SeriesResult } from '../app/stats/repository';
import { ChartCard, RangeSelector } from '../components/ChartCard';
import { PageHead } from '../components/PageHead';
import { ROOM_GROUPS, activityRooms, COMPARE_MAX, energyItems, isEmptySeries, roomItems, seriesExtent, sharedExtent } from '@bramasole/core/loxone/insights';
import type { SeriesGroup } from '@bramasole/core/loxone/statistics';
import { guessFloor } from '@bramasole/core/loxone/floors';
import { ActivityTimeline } from './insights/ActivityTimeline';
import { CompareCard } from './insights/CompareCard';
import { OverviewTable } from './insights/OverviewTable';
import { EnergyView } from './insights/EnergyView';

const GROUPS: { id: SeriesGroup; label: string }[] = [
  { id: 'temperature', label: 'Temperature' }, { id: 'humidity', label: 'Humidity' }, { id: 'co2', label: 'CO₂' }, { id: 'light', label: 'Light' },
  { id: 'energy', label: 'Energy' }, { id: 'activity', label: 'Activity' },
];

function load<T extends string>(k: string, fallback: T): T { try { return (localStorage.getItem(k) as T) || fallback; } catch { return fallback; } }

/**
 * Sensor history, organised for reading (P1-1): an overview table first, then ONE card per room per quantity (the room's
 * sensor, with the setpoint as a dashed overlay), optional shared Y axis and compare, activity as timelines, and series without
 * data folded away behind "N without data".
 */
export function Insights() {
  const model = useApp((s) => s.model)!;
  const [range, setRange] = useState<RangeKey>(() => load('lox.range', '24H'));
  const [group, setGroup] = useState<SeriesGroup>(() => load('lox.group', 'temperature'));
  const [shared, setShared] = useState(true); // one scale per quantity by default: cards of one quantity are comparable at a glance
  const [showTarget, setShowTarget] = useState(true); // one "Target" toggle for the whole tab (P1-2)
  const [compare, setCompare] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [extents, setExtents] = useState<Record<string, [number, number]>>({});
  const [empties, setEmpties] = useState<Record<string, boolean>>({});
  const set = (r: RangeKey) => { setRange(r); setEmpties({}); setExtents({}); try { localStorage.setItem('lox.range', r); } catch { /* ignore */ } };
  const setG = (g: SeriesGroup) => { setGroup(g); setPicked([]); setOpen(null); setEmpties({}); setExtents({}); try { localStorage.setItem('lox.group', g); } catch { /* ignore */ } };

  const roomGroup = ROOM_GROUPS.includes(group);
  const itemsByGroup = useMemo(() => {
    const m = {} as Record<SeriesGroup, ReturnType<typeof roomItems>>;
    for (const g of ROOM_GROUPS) m[g] = roomItems(model, g);
    m.energy = energyItems(model);
    m.activity = [];
    return m;
  }, [model]);
  const rooms = useMemo(() => activityRooms(model), [model]);
  const counts: Record<SeriesGroup, number> = { ...Object.fromEntries(GROUPS.map((g) => [g.id, itemsByGroup[g.id].length])) as Record<SeriesGroup, number>, activity: rooms.length };

  const items = itemsByGroup[group];
  const onResult = useCallback((key: string, r: SeriesResult) => {
    const empty = r.source === 'none' || isEmptySeries(r.series);
    setEmpties((e) => (e[key] === empty ? e : { ...e, [key]: empty }));
    const x = seriesExtent(r.series);
    if (x) setExtents((e) => (e[key] && e[key][0] === x[0] && e[key][1] === x[1] ? e : { ...e, [key]: x }));
  }, []);
  const onRoomEmpty = useCallback((id: string, empty: boolean) => setEmpties((e) => (e[id] === empty ? e : { ...e, [id]: empty })), []);

  // the shared scale is the INDOOR rooms' scale: an outdoor series (3 to 14 degrees) would flatten every indoor curve, so it keeps its own
  const outdoor = (i: (typeof items)[number]) => guessFloor(i.title) === 'AUSSEN';
  const yRange = shared && roomGroup ? sharedExtent(items.filter((i) => !empties[i.desc.key] && !outdoor(i)).flatMap((i) => (extents[i.desc.key] ? [extents[i.desc.key]] : []))) : null;
  const hiddenItems = items.filter((i) => empties[i.desc.key]);
  const hiddenRooms = rooms.filter((r) => empties[r.id]);
  const pickedItems = picked.flatMap((id) => { const it = items.find((i) => i.id === id); return it ? [it] : []; });
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.length < COMPARE_MAX ? [...p, id] : p));
  const openCard = (id: string) => {
    setOpen(id);
    requestAnimationFrame(() => document.getElementById(`card-${id}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }));
  };
  const total = group === 'activity' ? rooms.length : items.length;
  const shown = total - (group === 'activity' ? hiddenRooms.length : hiddenItems.length); // cards on screen: the folded ones are not counted

  return (
    <>
      <PageHead title="Insights" sub="Sensor history" />
      <div className="chips-scroll" role="group" aria-label="Chart group" data-testid="groups" style={{ marginBottom: 'var(--s-3)' }}>
        {GROUPS.map((g) => <button key={g.id} className="pill-btn" aria-pressed={group === g.id} onClick={() => setG(g.id)}>{g.label}<span className="count">{counts[g.id]}</span></button>)}
      </div>
      <div className="toolbar">
        <span className="note">{shown} {group === 'activity' ? (shown === 1 ? 'room' : 'rooms') : shown === 1 ? 'chart' : 'charts'}</span>
        <RangeSelector value={range} onChange={set} />
      </div>
      {roomGroup && items.length > 1 && (
        <div className="insight-tools" role="group" aria-label="Chart options">
          <button className="pill-btn" aria-pressed={shared} onClick={() => setShared((s) => !s)} data-testid="shared-y">Shared scale</button>
          {items.some((i) => i.target) && <button className="pill-btn" aria-pressed={showTarget} onClick={() => setShowTarget((t) => !t)} data-testid="target-toggle">Target</button>}
          <button className="pill-btn" aria-pressed={compare} onClick={() => { setCompare((c) => !c); setPicked([]); }} data-testid="compare-toggle">Compare</button>
          {compare && <span className="note">Tick up to {COMPARE_MAX} rooms in the table</span>}
        </div>
      )}
      {group === 'energy' ? <EnergyView range={range} /> : total === 0 ? <div className="empty"><h3>Nothing to chart in this group</h3><p>Sensors and devices of this kind show up here automatically.</p></div> : group === 'activity' ? (
        <>
          <div className="chart-grid" data-testid="insight-grid">
            {rooms.map((r) => <ActivityTimeline key={r.id} room={r} range={range} onEmpty={onRoomEmpty} hidden={!!empties[r.id]} />)}
          </div>
          {hiddenRooms.length > 0 && <details className="without-data" data-testid="without-data"><summary>{hiddenRooms.length} without data in this range</summary><p className="note">{hiddenRooms.map((r) => r.title).join(', ')}</p></details>}
        </>
      ) : (
        <>
          {roomGroup && compare && pickedItems.length > 0 && <CompareCard items={pickedItems} range={range} />}
          {roomGroup && <OverviewTable items={items} hiddenKeys={empties} compare={compare} selected={picked} onToggle={toggle} onOpen={openCard} range={range} />}
          <div className="chart-grid" data-testid="insight-grid">
            {items.map((it) => (
              <ChartCard key={it.id} hidden={!!empties[it.desc.key]} id={`card-${it.id}`} desc={it.desc} target={showTarget ? it.target : undefined} range={range} link={`/device/${it.desc.controlUuid}`} title={it.title} yRange={outdoor(it) ? null : yRange}
                colorIndex={0} onResult={onResult} highlight={open === it.id} />
            ))}
          </div>
          {hiddenItems.length > 0 && <details className="without-data" data-testid="without-data"><summary>{hiddenItems.length} without data in this range</summary><p className="note">{hiddenItems.map((i) => i.title).join(', ')}</p></details>}
        </>
      )}
    </>
  );
}
