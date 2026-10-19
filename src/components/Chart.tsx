import { useEffect, useMemo, useRef, useState } from 'react';
import uPlot from 'uplot';
import { formatDigits, formatValue } from '../lib/loxone/format';
import type { Series } from '../lib/loxone/rollup';

export interface ChartProps {
  series: Series;
  format?: string;
  height?: number;
  color?: 'chart-1' | 'chart-2' | 'chart-3';
  /** called while scrubbing: index into series (or null when the cursor leaves) */
  onScrub?: (i: number | null) => void;
  label: string;
}

const css = (n: string) => getComputedStyle(document.documentElement).getPropertyValue(n).trim() || '#888';

/**
 * uPlot wrapper. Scrubbing (cursor/touch crosshair), step lines for digital values, bars for
 * per-interval consumption, min/max band, gaps for missing data (null points are not spanned).
 */
export function Chart({ series, format, height = 180, color = 'chart-1', onScrub, label }: ChartProps) {
  const host = useRef<HTMLDivElement>(null);
  const plot = useRef<uPlot | null>(null);
  const scrub = useRef(onScrub);
  scrub.current = onScrub;
  const [scheme, setScheme] = useState(0);

  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const h = () => setScheme((n) => n + 1);
    mq.addEventListener('change', h);
    return () => mq.removeEventListener('change', h);
  }, []);

  const data = useMemo<uPlot.AlignedData>(() => {
    const hasBand = !!series.min && !!series.max && !series.digital && !series.bars && !series.step;
    return hasBand
      ? [series.t, series.v, series.min!, series.max!]
      : [series.t, series.v];
  }, [series]);
  const hasBand = data.length === 4;
  const digits = formatDigits(format);

  useEffect(() => {
    const el = host.current;
    if (!el || series.t.length === 0) return;
    const stroke = css(`--${color}`);
    const grid = css('--chart-grid');
    const axis = css('--chart-axis');
    const opts: uPlot.Options = {
      width: el.clientWidth || 300,
      height,
      padding: [8, 8, 0, 0],
      legend: { show: false },
      cursor: { drag: { x: false, y: false, setScale: false }, points: { size: 9, fill: stroke, stroke: css('--surface'), width: 2 }, y: false },
      scales: { x: { time: true, range: (_u, min, max) => (max - min < 600 ? [max - 3600, max] : [min, max]) }, y: { range: (_u, min, max) => {
        if (series.bars) return [0, Math.max(max, 1e-9) * 1.1];
        const pad = (max - min || Math.abs(max) || 1) * 0.15;
        return [min - pad, max + pad];
      } } },
      axes: [
        { stroke: axis, grid: { stroke: grid, width: 1 }, ticks: { show: false }, font: '11px system-ui', size: 40 },
        { stroke: axis, grid: { stroke: grid, width: 1 }, ticks: { show: false }, font: '11px system-ui', size: 44, values: (_u, vals) => vals.map((v) => (v === null ? '' : Number(v).toFixed(Math.min(digits, 2)))) },
      ],
      series: [
        {},
        {
          label,
          stroke,
          width: 2,
          fill: series.bars ? stroke : undefined,
          paths: series.bars ? uPlot.paths.bars!({ size: [0.7, 40], radius: 0.15 }) : series.digital || series.step ? uPlot.paths.stepped!({ align: 1 }) : uPlot.paths.linear!(),
          spanGaps: false,
          points: { show: false },
        },
        ...(hasBand ? [
          { label: 'min', stroke: 'transparent', width: 0, points: { show: false }, spanGaps: false },
          { label: 'max', stroke: 'transparent', width: 0, points: { show: false }, spanGaps: false },
        ] : []),
      ],
      bands: hasBand ? [{ series: [3, 2], fill: stroke + '26' }] : [],
      hooks: {
        setCursor: [(u) => { const i = u.cursor.idx; scrub.current?.(i === null || i === undefined ? null : i); }],
      },
    };
    const u = new uPlot(opts, data, el);
    plot.current = u;
    const ro = new ResizeObserver(() => { if (el.clientWidth > 0) u.setSize({ width: el.clientWidth, height }); });
    ro.observe(el);
    return () => { ro.disconnect(); u.destroy(); plot.current = null; };
  }, [data, height, color, label, digits, series.bars, series.digital, series.step, series.t.length, hasBand, scheme]);

  if (series.t.length === 0) return <div className="chart-empty" style={{ height }}>No data for this range</div>;
  return <div className="chart-host" ref={host} style={{ height }} role="img" aria-label={`${label} chart`} data-testid="chart" />;
}

/** Helper for readouts */
export function readoutAt(series: Series, i: number | null, format?: string): { value: string; time: string } | null {
  const idx = i ?? lastValidIndex(series);
  if (idx < 0) return null;
  const v = series.v[idx];
  const t = new Date(series.t[idx] * 1000);
  return { value: v === null ? '–' : formatValue(v, format).text, time: t.toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'short' }) };
}

export function lastValidIndex(s: Series): number {
  for (let i = s.v.length - 1; i >= 0; i--) if (s.v[i] !== null) return i;
  return -1;
}
