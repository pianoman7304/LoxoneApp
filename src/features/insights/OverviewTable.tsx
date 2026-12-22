import { useEffect, useMemo, useRef, useState } from 'react';
import { Spark } from '../../components/Spark';
import { Icon } from '../../components/Icon';
import { isCollecting, lastValueIndex } from '../../lib/chart/chartData';
import type { Series } from '@bramasole/core/loxone/rollup';
import { useSeries, useLiveValues } from '../../components/ChartCard';
import type { RangeKey } from '../../app/stats/repository';
import { formatValue } from '@bramasole/core/loxone/format';
import { type InsightItem, seriesExtent } from '@bramasole/core/loxone/insights';

type SortKey = 'room' | 'now' | 'spread';
const lastValue = (s: Series): number | undefined => { const i = lastValueIndex(s.v); return i < 0 ? undefined : s.v[i] ?? undefined; };
export const rangeLabel = (r: RangeKey): string => r.replace(/^(\d+)([HDY])$/, (_m, n, u) => `${n} ${u.toLowerCase()}`);

function useVisible<T extends Element>(): [React.RefObject<T | null>, boolean] {
  const ref = useRef<T>(null);
  const [vis, setVis] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (typeof IntersectionObserver === 'undefined') { setVis(true); return; }
    const io = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) { setVis(true); io.disconnect(); } }, { rootMargin: '200px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return [ref, vis];
}

function Row({ item, live, compare, selected, canSelect, onOpen, onToggle, hidden, range }: {
  range: RangeKey; hidden: boolean; item: InsightItem; live: number | undefined; compare: boolean; selected: boolean; canSelect: boolean; onOpen(): void; onToggle(): void;
}) {
  const [ref, vis] = useVisible<HTMLTableRowElement>();
  const { result } = useSeries(item.desc, range, vis);
  const ext = result ? seriesExtent(result.series) : null;
  const fmt = (v: number | undefined | null) => (v === undefined || v === null ? '–' : formatValue(v, item.desc.format).text);
  return (
    <tr ref={ref} data-testid="overview-row" data-room={item.title} hidden={hidden} className="ov-row" onClick={(e) => { if ((e.target as HTMLElement).closest('input,button')) return; onOpen(); }}>
      {compare && (
        <td className="ov-check"><input type="checkbox" checked={selected} disabled={!selected && !canSelect} onChange={onToggle} aria-label={`Compare ${item.title}`} /></td>
      )}
      <th scope="row"><button className="linklike" onClick={onOpen} aria-label={`Open the chart of ${item.title}`}>{item.title}</button></th>
      <td className="num" data-testid="ov-now">{fmt(live ?? (result ? lastValue(result.series) : undefined))}</td>
      <td className="num ov-range" data-testid="ov-range">{ext && !(result && isCollecting(result.source, result.series, { from: result.from, to: result.to })) ? `${fmt(ext[0])} – ${fmt(ext[1])}` : '–'}</td>
      <td className="ov-spark"><Spark series={result?.series ?? null} range={result ? { from: result.from, to: result.to } : undefined} /></td>
      <td className="ov-go" aria-hidden="true"><Icon name="chevron" size={16} /></td>
    </tr>
  );
}

/**
 * Overview first (P1-1b): a room x quantity table with the value now, the 24 h minimum and maximum and a sparkline.
 * Sortable by room, value now or spread; a tap opens the room's chart. In compare mode up to four rows can be ticked.
 */
export function OverviewTable({ items, hiddenKeys, compare, selected, onToggle, onOpen, range }: {
  items: InsightItem[]; hiddenKeys: Record<string, boolean>; compare: boolean; selected: string[]; onToggle(id: string): void; onOpen(id: string): void; range: RangeKey;
}) {
  const [sort, setSort] = useState<{ by: SortKey; dir: 1 | -1 }>({ by: 'room', dir: 1 });
  const descs = useMemo(() => items.map((i) => i.desc), [items]);
  const live = useLiveValues(descs);
  const sorted = useMemo(() => {
    const val = (i: InsightItem) => live.get(i.desc.key) ?? -Infinity;
    const out = [...items];
    if (sort.by === 'room') out.sort((a, b) => sort.dir * a.title.localeCompare(b.title, 'de'));
    else out.sort((a, b) => sort.dir * (val(a) - val(b)) || a.title.localeCompare(b.title, 'de'));
    return out;
  }, [items, live, sort]);
  const head = (by: SortKey, label: string) => (
    <th scope="col" aria-sort={sort.by === by ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'} className={by === 'room' ? '' : 'num'}>
      <button className="linklike sort" onClick={() => setSort((s) => ({ by, dir: s.by === by ? (s.dir === 1 ? -1 : 1) : by === 'room' ? 1 : -1 }))} data-testid={`sort-${by}`}>
        {label}{sort.by === by ? (sort.dir === 1 ? ' ↑' : ' ↓') : ''}
      </button>
    </th>
  );
  return (
    <div className="overview" data-testid="overview">
      <table className="insight-table">
        <thead>
          <tr>
            {compare && <th scope="col"><span className="sr-only">Compare</span></th>}
            {head('room', 'Room')}
            {head('now', 'Now')}
            <th scope="col" className="num ov-range" data-testid="ov-range-head">{rangeLabel(range)}</th>
            <th scope="col"><span className="sr-only">Trend</span></th>
            <th scope="col"><span className="sr-only">Open</span></th>
          </tr>
        </thead>
        <tbody>
          {sorted.map((i) => (
            <Row key={i.id} range={range} hidden={!!hiddenKeys[i.desc.key]} item={i} live={live.get(i.desc.key)} compare={compare} selected={selected.includes(i.id)} canSelect={selected.length < 4} onOpen={() => onOpen(i.id)} onToggle={() => onToggle(i.id)} />
          ))}
        </tbody>
      </table>
    </div>
  );
}
