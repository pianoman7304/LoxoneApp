import type { Series } from '../lib/loxone/rollup';

/** A tiny trend line for tables (no axes). Gaps break the line. */
export function Spark({ series, width = 72, height = 22 }: { series: Series | null; width?: number; height?: number }) {
  if (!series || series.t.length < 2) return <svg className="spark" width={width} height={height} aria-hidden="true"><line x1="0" x2={width} y1={height / 2} y2={height / 2} stroke="var(--border)" strokeDasharray="2 3" /></svg>;
  const vals = series.v.filter((v): v is number => v !== null);
  const lo = Math.min(...vals), hi = Math.max(...vals);
  const span = hi - lo || 1;
  const t0 = series.t[0], t1 = series.t[series.t.length - 1] || t0 + 1;
  const x = (t: number) => ((t - t0) / (t1 - t0 || 1)) * (width - 2) + 1;
  const y = (v: number) => height - 2 - ((v - lo) / span) * (height - 4);
  const parts: string[] = [];
  let run: string[] = [];
  series.t.forEach((t, i) => {
    const v = series.v[i];
    if (v === null) { if (run.length) parts.push(run.join(' ')); run = []; return; }
    run.push(`${run.length ? 'L' : 'M'}${x(t).toFixed(1)},${y(v).toFixed(1)}`);
  });
  if (run.length) parts.push(run.join(' '));
  return (
    <svg className="spark" width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
      <path d={parts.join(' ')} fill="none" stroke="var(--chart-1)" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}
