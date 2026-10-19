import { useMemo, useState } from 'react';
import { useApp } from '../app/appStore';
import { ChartCard, RangeSelector } from '../components/ChartCard';
import { PageHead } from '../components/PageHead';
import type { RangeKey } from '../app/stats/repository';
import { describeStatistics, type SeriesDescriptor } from '../lib/loxone/statistics';
import { sensorKindOf } from '../lib/loxone/controls';

type Group = 'temperature' | 'humidity' | 'co2' | 'energy';
const GROUPS: { id: Group; label: string }[] = [
  { id: 'temperature', label: 'Temperature' }, { id: 'humidity', label: 'Humidity' }, { id: 'co2', label: 'CO₂' }, { id: 'energy', label: 'Energy' },
];

function load<T extends string>(k: string, fallback: T): T { try { return (localStorage.getItem(k) as T) || fallback; } catch { return fallback; } }

export function Insights() {
  const model = useApp((s) => s.model)!;
  const [range, setRange] = useState<RangeKey>(() => load('lox.range', '24H'));
  const [group, setGroup] = useState<Group>(() => load('lox.group', 'temperature'));
  const set = (r: RangeKey) => { setRange(r); try { localStorage.setItem('lox.range', r); } catch { /* ignore */ } };
  const setG = (g: Group) => { setGroup(g); try { localStorage.setItem('lox.group', g); } catch { /* ignore */ } };

  const items = useMemo(() => {
    const out: Record<Group, { desc: SeriesDescriptor; room?: string; id: string }[]> = { temperature: [], humidity: [], co2: [], energy: [] };
    for (const c of model.topLevelControls) {
      for (const d of describeStatistics(c)) {
        const g: Group | null = c.type === 'Meter' ? 'energy' : c.type === 'InfoOnlyAnalog' ? (({ temperature: 'temperature', humidity: 'humidity', co2: 'co2' }) as Record<string, Group>)[sensorKindOf(c)] ?? null : null;
        if (g) out[g].push({ desc: d, room: model.roomName(c), id: c.uuidAction });
      }
    }
    for (const g of Object.keys(out) as Group[]) out[g].sort((a, b) => (a.room ?? '').localeCompare(b.room ?? '') || a.desc.label.localeCompare(b.desc.label));
    return out;
  }, [model]);

  const list = items[group];
  return (
    <>
      <PageHead title="Insights" sub="Sensor history from the Miniserver and this device" />
      <div className="toolbar">
        <div className="seg" role="group" aria-label="Chart group" data-testid="groups">
          {GROUPS.map((g) => <button key={g.id} aria-pressed={group === g.id} onClick={() => setG(g.id)}>{g.label}</button>)}
        </div>
        <RangeSelector value={range} onChange={set} />
      </div>
      {list.length === 0 ? <div className="empty"><h3>No statistics in this group</h3><p>Enable statistics for sensors in Loxone Config to chart them here.</p></div> : (
        <div className="chart-grid" data-testid="insight-grid">
          {list.map((it, i) => <ChartCard key={it.desc.key} desc={it.desc} range={range} link={`/device/${it.id}`} title={group === 'energy' ? it.desc.controlName : it.room ?? it.desc.controlName} colorIndex={group === 'energy' ? i : 0} />)}
        </div>
      )}
    </>
  );
}
