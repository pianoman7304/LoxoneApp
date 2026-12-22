import { useEffect, useMemo, useRef, useState } from 'react';
import { connection } from '../../app/connection';
import { useApp } from '../../app/appStore';
import type { RangeKey, SeriesResult } from '../../app/stats/repository';
import { Chart } from '../../components/Chart';
import { useLiveValues } from '../../components/ChartCard';
import type { ChartLine } from '../../lib/chart/chartData';
import { formatValue } from '@bramasole/core/loxone/format';
import type { InsightItem } from '@bramasole/core/loxone/insights';
import { gapThresholdSec } from '@bramasole/core/loxone/statistics';

const COLORS = ['chart-1', 'chart-2', 'chart-3', 'chart-4'];

/** One chart with up to four rooms overlaid on a common Y axis (P1-1c, F22). */
export function CompareCard({ items, range }: { items: InsightItem[]; range: RangeKey }) {
  const descs = useMemo(() => items.map((i) => i.desc), [items]);
  const live = useLiveValues(descs);
  const liveRef = useRef(live);
  liveRef.current = live;
  const online = useApp((s) => s.conn.phase === 'connected' || s.conn.phase === 'degraded');
  const [results, setResults] = useState<(SeriesResult | null)[]>([]);
  const key = items.map((i) => i.desc.key).join('|');
  useEffect(() => {
    let off = false;
    void Promise.all(items.map((i) => connection.stats.getSeries(i.desc, range, liveRef.current.get(i.desc.key)).catch(() => null))).then((r) => { if (!off) setResults(r); });
    return () => { off = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, range, online]);
  const lines = useMemo<ChartLine[]>(() => items.flatMap((i, n) => {
    const r = results[n];
    return r && r.series.t.length ? [{ series: { ...r.series, min: undefined, max: undefined }, label: i.title, color: COLORS[n % 4], gapSec: gapThresholdSec(i.desc), hold: i.desc.stepAfter }] : [];
  }), [items, results]);
  const win = results.find((r) => r)?.from !== undefined ? { from: results.find((r) => r)!.from, to: results.find((r) => r)!.to } : null;
  if (items.length === 0) return null;
  return (
    <div className="chart-card compare" data-testid="compare-card">
      <header><div><span className="t">Compare</span><div className="s">{items.length} {items.length === 1 ? 'room' : 'rooms'} on one scale</div></div></header>
      {lines.length && win ? <Chart lines={lines} range={win} format={items[0].desc.format} height={220} label={`Comparison of ${items.map((i) => i.title).join(', ')}`} /> : <div className="chart-empty" style={{ height: 220 }}>Loading…</div>}
      <ul className="legend-list" aria-label="Legend">
        {items.map((i, n) => {
          const v = live.get(i.desc.key);
          return <li key={i.id}><span className="swatch" style={{ background: `var(--${COLORS[n % 4]})` }} aria-hidden="true" />{i.title}{v !== undefined && <b className="num"> {formatValue(v, i.desc.format).text}</b>}</li>;
        })}
      </ul>
    </div>
  );
}
