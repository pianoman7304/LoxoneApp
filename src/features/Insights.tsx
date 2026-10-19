import { useMemo, useState } from 'react';
import { useApp } from '../app/appStore';
import { ChartCard, RangeSelector } from '../components/ChartCard';
import { PageHead } from '../components/PageHead';
import type { RangeKey } from '../app/stats/repository';
import { describeSeries, type SeriesDescriptor, type SeriesGroup } from '../lib/loxone/statistics';

const GROUPS: { id: SeriesGroup; label: string }[] = [
  { id: 'temperature', label: 'Temperature' }, { id: 'humidity', label: 'Humidity' }, { id: 'co2', label: 'CO₂' }, { id: 'light', label: 'Light' },
  { id: 'energy', label: 'Energy' }, { id: 'activity', label: 'Activity' },
];

function load<T extends string>(k: string, fallback: T): T { try { return (localStorage.getItem(k) as T) || fallback; } catch { return fallback; } }

/** Every chartable series of every control: Miniserver statistics where enabled, otherwise collected on this device (P0-8). */
export function Insights() {
  const model = useApp((s) => s.model)!;
  const [range, setRange] = useState<RangeKey>(() => load('lox.range', '24H'));
  const [group, setGroup] = useState<SeriesGroup>(() => load('lox.group', 'temperature'));
  const set = (r: RangeKey) => { setRange(r); try { localStorage.setItem('lox.range', r); } catch { /* ignore */ } };
  const setG = (g: SeriesGroup) => { setGroup(g); try { localStorage.setItem('lox.group', g); } catch { /* ignore */ } };

  const items = useMemo(() => {
    const out: Record<SeriesGroup, { desc: SeriesDescriptor; room?: string; id: string }[]> = { temperature: [], humidity: [], co2: [], light: [], energy: [], activity: [] };
    for (const c of model.topLevelControls) {
      for (const d of describeSeries(c)) out[d.group ?? 'activity'].push({ desc: d, room: model.roomName(c), id: c.uuidAction });
    }
    for (const g of Object.keys(out) as SeriesGroup[]) out[g].sort((a, b) => (a.room ?? '').localeCompare(b.room ?? '', 'de') || a.desc.controlName.localeCompare(b.desc.controlName, 'de') || a.desc.label.localeCompare(b.desc.label));
    return out;
  }, [model]);

  const list = items[group];
  return (
    <>
      <PageHead title="Insights" sub="Sensor history from the Miniserver and this device" />
      <div className="chips-scroll" role="group" aria-label="Chart group" data-testid="groups" style={{ marginBottom: 'var(--s-3)' }}>
        {GROUPS.map((g) => <button key={g.id} className="pill-btn" aria-pressed={group === g.id} onClick={() => setG(g.id)}>{g.label}<span className="count">{items[g.id].length}</span></button>)}
      </div>
      <div className="toolbar"><span className="note">{list.length} {list.length === 1 ? 'chart' : 'charts'}</span><RangeSelector value={range} onChange={set} /></div>
      {list.length === 0 ? <div className="empty"><h3>Nothing to chart in this group</h3><p>Sensors and devices of this kind show up here automatically.</p></div> : (
        <div className="chart-grid" data-testid="insight-grid">
          {list.map((it, i) => (
            <ChartCard key={it.desc.key} desc={it.desc} range={range} link={`/device/${it.id}`}
              title={group === 'energy' || group === 'activity' ? it.desc.controlName : it.room ?? it.desc.controlName} colorIndex={group === 'energy' ? i : 0} />
          ))}
        </div>
      )}
    </>
  );
}
