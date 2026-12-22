import { coverageSec, lastValueIndex } from '../lib/chart/chartData';
import type { Series } from '@bramasole/core/loxone/rollup';

/** Below this share of the window a sparkline is drawn dotted ("collecting"): 40 s of data must not look like 24 h (R3-05). */
export const SPARK_MIN_COVERAGE = 0.1;

/**
 * A tiny trend line for tables (no axes). The x domain is the SELECTED WINDOW, never the data's own extent (P0-4c), so a short
 * series occupies only its share of the width; the last point is a dot; gaps break the line.
 */
export function Spark({ series, range, width = 72, height = 22 }: { series: Series | null; range?: { from: number; to: number }; width?: number; height?: number }) {
  const vals = series ? series.v.filter((v): v is number => v !== null) : [];
  if (!series || vals.length === 0) return <svg className="spark" width={width} height={height} aria-hidden="true"><line x1="0" x2={width} y1={height / 2} y2={height / 2} stroke="var(--border)" strokeDasharray="2 3" /></svg>;
  const lo = Math.min(...vals), hi = Math.max(...vals);
  const span = hi - lo || 1;
  const from = range?.from ?? series.t[0];
  const to = range?.to ?? (series.t[series.t.length - 1] || from + 1);
  const x = (t: number) => Math.min(width - 3, Math.max(3, ((t - from) / (to - from || 1)) * (width - 6) + 3));
  const y = (v: number) => (hi === lo ? height / 2 : height - 3 - ((v - lo) / span) * (height - 6));
  const parts: string[] = [];
  let run: string[] = [];
  series.t.forEach((t, i) => {
    const v = series.v[i];
    if (v === null) { if (run.length) parts.push(run.join(' ')); run = []; return; }
    run.push(`${run.length ? 'L' : 'M'}${x(t).toFixed(1)},${y(v).toFixed(1)}`);
  });
  if (run.length) parts.push(run.join(' '));
  const li = lastValueIndex(series.v);
  const collecting = coverageSec(series) < (to - from) * SPARK_MIN_COVERAGE;
  return (
    <svg className="spark" width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true" data-collecting={collecting ? 'true' : undefined}>
      {range && <line x1="0" x2={width} y1={height - 0.5} y2={height - 0.5} stroke="var(--border)" strokeWidth="1" />}
      <path d={parts.join(' ')} fill="none" stroke="var(--chart-1)" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" strokeDasharray={collecting ? '1.5 3' : undefined} />
      {li >= 0 && <circle cx={x(series.t[li]).toFixed(1)} cy={y(series.v[li]!).toFixed(1)} r="2.5" fill="var(--chart-1)" data-testid="spark-dot" />}
    </svg>
  );
}
