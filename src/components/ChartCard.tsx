import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useApp } from '../app/appStore';
import { connection } from '../app/connection';
import { type RangeKey, type SeriesResult } from '../app/stats/repository';
import { formatValue } from '../lib/loxone/format';
import type { SeriesDescriptor } from '../lib/loxone/statistics';
import { Chart, lastValidIndex, readoutAt } from './Chart';

export const RANGE_KEYS: RangeKey[] = ['1H', '24H', '7D', '30D', '1Y'];

export function RangeSelector({ value, onChange }: { value: RangeKey; onChange(r: RangeKey): void }) {
  return (
    <div className="seg" role="group" aria-label="Time range" data-testid="range">
      {RANGE_KEYS.map((r) => <button key={r} aria-pressed={value === r} onClick={() => onChange(r)}>{r}</button>)}
    </div>
  );
}

export function useSeries(desc: SeriesDescriptor, range: RangeKey, enabled = true): { result: SeriesResult | null; loading: boolean } {
  const [result, setResult] = useState<SeriesResult | null>(null);
  const [loading, setLoading] = useState(true);
  const conn = useApp((s) => s.conn.phase);
  const online = conn === 'connected' || conn === 'degraded';
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    setLoading(true);
    connection.stats.getSeries(desc, range).then((r) => { if (!cancelled) { setResult(r); setLoading(false); } }).catch(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [desc, range, enabled, online]);
  return { result, loading };
}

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

const COLORS = ['chart-1', 'chart-2', 'chart-3'] as const;

export function ChartCard({ desc, range, title, link, height = 160, colorIndex = 0 }: { desc: SeriesDescriptor; range: RangeKey; title?: string; link?: string; height?: number; colorIndex?: number }) {
  const [ref, visible] = useVisible<HTMLDivElement>();
  const { result, loading } = useSeries(desc, range, visible);
  const [scrub, setScrub] = useState<number | null>(null);
  const ro = result ? readoutAt(result.series, scrub, desc.format) : null;
  const unit = formatValue(0, desc.format).unit;
  const live = result ? result.series.v[lastValidIndex(result.series)] : null;
  void live;
  return (
    <div className="chart-card" ref={ref} data-testid="chart-card" data-series={desc.key}>
      <header>
        <div>
          {link ? <Link to={link} className="t">{title ?? desc.controlName}</Link> : <span className="t">{title ?? desc.controlName}</span>}
          <div className="s">{desc.label}{desc.accumulated ? ` · per ${range === '1H' || range === '24H' ? 'hour' : 'day'}` : ''}</div>
        </div>
        {ro && <div className="readout" aria-live="off"><b data-testid="readout-value">{ro.value}</b><span>{scrub === null ? 'latest' : ro.time}</span></div>}
      </header>
      {!visible || (loading && !result) ? <div className="skeleton" style={{ height }} />
        : result ? <Chart series={result.series} format={desc.format} height={height} color={COLORS[colorIndex % 3]} onScrub={setScrub} label={`${desc.controlName} ${desc.label}`} />
        : <div className="chart-empty" style={{ height }}>Could not load data</div>}
      {result && (
        <div className="chart-note" data-testid="chart-source">
          {result.source === 'miniserver' && 'Miniserver statistics'}
          {result.source === 'both' && 'Miniserver statistics + collected on this device'}
          {result.source === 'local' && `Collected on this device${result.localSince ? ` since ${new Date(result.localSince * 1000).toLocaleDateString()}` : ''}`}
          {result.source === 'none' && (result.error ? `No data (${result.error})` : 'No data in this range')}
          {unit ? ` · ${unit}` : ''}
        </div>
      )}
    </div>
  );
}
