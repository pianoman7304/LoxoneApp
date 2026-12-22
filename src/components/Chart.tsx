import { useEffect, useMemo, useRef } from 'react';
import uPlot from 'uplot';
import { type ChartLine, buildChartData, lastValueIndex, markedPoints, xRangeOf, yIncrs, yRangeOf, yTickLabels } from '../lib/chart/chartData';
import { formatDigits } from '@bramasole/core/loxone/format';
import { type Words, formatReading } from '../lib/chart/readout';
import { useThemeVersion } from '../lib/themeVersion';
import { axisTimeLabels, fmtDayTime } from '../lib/format/locale';
import type { Series } from '@bramasole/core/loxone/rollup';
import type { ReferenceBand } from '@bramasole/core/loxone/statistics';

export interface ChartProps {
  /** the primary line first; further lines are setpoint overlays (dashed) or compare lines */
  lines: ChartLine[];
  /** the requested window: the x axis is exactly this (P0-1) */
  range: { from: number; to: number };
  format?: string;
  height?: number;
  /** called while scrubbing: index into the PRIMARY series (or null when the cursor leaves) */
  onScrub?: (i: number | null) => void;
  label: string;
  /** shared Y axis across cards (Insights compare) */
  yRange?: [number, number] | null;
  fixedRange?: [number, number] | null;
  bands?: ReferenceBand[];
  describedBy?: string;
}

const css = (n: string) => getComputedStyle(document.documentElement).getPropertyValue(n).trim() || '#888';
const alpha = (hex: string, a: string) => (/^#[0-9a-f]{6}$/i.test(hex) ? hex + a : hex);

/**
 * uPlot wrapper. Scrubbing, step lines for digital values, bars for per-interval consumption, min/max band,
 * dashed setpoint overlay, health reference bands, gaps for missing data. The x scale is the REQUESTED window,
 * so a series with one sample (uPlot would widen it to ~2.7 years) still shows exactly 24 h (R2-01).
 */
export function Chart({ lines, range, format, height = 180, onScrub, label, yRange, fixedRange, bands = [], describedBy }: ChartProps) {
  const host = useRef<HTMLDivElement>(null);
  const scrub = useRef(onScrub);
  scrub.current = onScrub;
  const theme = useThemeVersion();
  const primary = lines[0].series;
  const model = useMemo(() => buildChartData(lines), [lines]);
  const digits = formatDigits(format);
  const empty = primary.t.length === 0;
  const key = lines.map((l) => l.color + (l.dashed ? 'd' : '')).join() + (primary.open ? 'o' : '');

  useEffect(() => {
    const el = host.current;
    if (!el || empty) return;
    const lineCol = lines.map((l) => css(`--${l.color}`));
    const grid = css('--chart-grid');
    const axis = css('--chart-axis');
    const stroke = lineCol[0];
    const bars = !!primary.bars;
    const sideBySide = bars && lines.some((l, i) => i > 0 && l.series.bars); // consumption left, production right of each tick (P1-8)
    const stepSec = bars && primary.t.length > 1 ? primary.t[1] - primary.t[0] : 0;
    const digital = !!primary.digital;
    const xr = xRangeOf(range, bars, stepSec);
    // the last point of a running bucket ("today so far") is an open marker drawn in the draw hook, not a filled dot; reference lines get no dots
    const openLast = !!primary.open && !bars;
    const iso = (i: number) => {
      if ((bars && (i === 0 || lines[i].series.bars)) || lines[i].dashed) return [];
      const pts = markedPoints(model.data[i + 1] as (number | null)[]);
      return i === 0 && openLast ? pts.filter((k) => k !== lastValueIndex(model.data[1] as (number | null)[])) : pts;
    };
    const stepped = (l: ChartLine, i: number) => (i === 0 ? !!(primary.digital || primary.step) : !!(l.dashed || l.hold));
    const opts: uPlot.Options = {
      width: el.clientWidth || 300,
      height,
      padding: [8, 8, 0, 0],
      legend: { show: false },
      cursor: { drag: { x: false, y: false, setScale: false }, points: { size: 9, fill: stroke, stroke: css('--surface'), width: 2 }, y: false },
      scales: {
        // the window we asked for, whatever the data covers: uPlot would widen a single sample to ~2.7 years before calling this
        x: { time: true, range: () => xr },
        y: { range: (_u, min, max) => yRange ?? yRangeOf(min, max, digits, { bars, fixed: fixedRange ?? null, digital: digital && !fixedRange }) },
      },
      axes: [
        { stroke: axis, grid: { stroke: grid, width: 1 }, ticks: { show: false }, font: '11px system-ui', size: 40, values: (_u, splits) => { const labels = axisTimeLabels(splits as number[]); el.dataset.xLabels = labels.join('|'); return labels; } },
        {
          stroke: axis, grid: { stroke: grid, width: 1 }, ticks: { show: false }, font: '11px system-ui', size: digital ? 36 : 46,
          incrs: digital ? [1] : yIncrs(Math.min(digits, 2)),
          values: (_u, vals) => yTickLabels(vals as (number | null)[], Math.min(digits, 2), digital && !fixedRange),
        },
      ],
      series: [
        {},
        ...lines.map((l, i): uPlot.Series => {
          const colour = lineCol[i];
          const isolated = iso(i);
          return {
            label: l.label,
            stroke: colour,
            width: l.dashed ? 1.5 : 2,
            dash: l.dashed ? [6, 4] : undefined,
            fill: l.series.bars && (i === 0 || sideBySide) ? colour : undefined,
            paths: l.series.bars && (i === 0 || sideBySide) ? uPlot.paths.bars!({ size: [sideBySide ? 0.4 : 0.7, 40], radius: 0.15, align: sideBySide ? (i === 0 ? -1 : 1) : 0 }) : stepped(l, i) ? uPlot.paths.stepped!({ align: 1 }) : uPlot.paths.linear!(),
            spanGaps: false,
            // lone samples, points between gaps and ALWAYS the last point get a dot (a chart never looks empty)
            points: isolated.length ? { show: true, size: 7, fill: colour, stroke: css('--surface'), width: 1.5, filter: () => isolated } : { show: false },
          };
        }),
        ...(model.hasBand ? [
          { label: 'min', stroke: 'transparent', width: 0, points: { show: false }, spanGaps: false },
          { label: 'max', stroke: 'transparent', width: 0, points: { show: false }, spanGaps: false },
        ] : []),
      ],
      bands: model.hasBand ? [{ series: [lines.length + 2, lines.length + 1], fill: alpha(stroke, '26') }] : [],
      hooks: {
        draw: [(u) => {
          // the running bucket of a bar chart ("so far") is hatched and outlined, so it is not read as a full period (P1-8)
          if (primary.open && bars) {
            const ts = model.data[0] as number[];
            if (ts.length > 1) {
              const li = ts.length - 1;
              const px = u.valToPos(ts[li], 'x', true), step = Math.abs(u.valToPos(ts[1], 'x', true) - u.valToPos(ts[0], 'x', true));
              const bw = step * (sideBySide ? 0.4 : 0.7);
              for (let k = 1; k < lines.length + 1; k++) {
                const ys = model.data[k] as (number | null)[];
                const v = ys[li];
                if (v === null || v === undefined || !lines[k - 1].series.bars) continue;
                const left = sideBySide ? (k === 1 ? px - bw : px) : px - bw / 2;
                const top = u.valToPos(v, 'y', true), base = u.valToPos(0, 'y', true);
                const { ctx } = u;
                ctx.save();
                ctx.beginPath(); ctx.rect(left, top, bw, base - top); ctx.clip();
                ctx.strokeStyle = css('--surface'); ctx.lineWidth = 1.5 * devicePixelRatio;
                for (let x = left - (base - top); x < left + bw; x += 6 * devicePixelRatio) { ctx.beginPath(); ctx.moveTo(x, base); ctx.lineTo(x + (base - top), top); ctx.stroke(); }
                ctx.restore();
                ctx.save(); ctx.setLineDash([4 * devicePixelRatio, 3 * devicePixelRatio]); ctx.lineWidth = 1.5 * devicePixelRatio; ctx.strokeStyle = lineCol[k - 1]; ctx.strokeRect(left, top, bw, base - top); ctx.restore();
              }
            }
          }
          if (!openLast) return;
          const ys = model.data[1] as (number | null)[];
          const li = lastValueIndex(ys);
          if (li < 0) return;
          const x = u.valToPos(model.data[0][li] as number, 'x', true), y = u.valToPos(ys[li] as number, 'y', true);
          const { ctx } = u;
          ctx.save();
          ctx.beginPath(); ctx.arc(x, y, 4 * devicePixelRatio, 0, Math.PI * 2);
          ctx.fillStyle = css('--surface'); ctx.fill();
          ctx.lineWidth = 2 * devicePixelRatio; ctx.strokeStyle = stroke; ctx.stroke();
          ctx.restore();
        }],
        drawClear: [(u) => {
          if (bands.length === 0) return;
          const { ctx, bbox } = u;
          const y0 = u.scales.y.min ?? 0, y1 = u.scales.y.max ?? 1;
          ctx.save();
          for (const b of bands) {
            const top = u.valToPos(Math.min(b.to ?? y1, y1), 'y', true), bot = u.valToPos(Math.max(b.from, y0), 'y', true);
            if (!(bot > top)) continue;
            ctx.fillStyle = alpha(css(`--${b.tone}`), b.tone === 'ok' ? '1f' : '26');
            ctx.fillRect(bbox.left, top, bbox.width, bot - top);
          }
          ctx.restore();
        }],
        setCursor: [(u) => {
          const i = u.cursor.idx;
          if (i === null || i === undefined) { scrub.current?.(null); return; }
          const pi = model.primaryIndex[i];
          scrub.current?.(pi === undefined || pi < 0 ? null : pi);
        }],
      },
    };
    // test/diagnostic hook: the x window actually in force
    const publish = (u: uPlot) => { el.dataset.xMin = String(u.scales.x.min); el.dataset.xMax = String(u.scales.x.max); };
    opts.hooks!.setScale = [(u, k) => { if (k === 'x') publish(u); }];
    opts.hooks!.ready = [publish];
    const u = new uPlot(opts, model.data as uPlot.AlignedData, el);
    const ro = new ResizeObserver(() => { if (el.clientWidth > 0) u.setSize({ width: el.clientWidth, height }); });
    ro.observe(el);
    return () => { ro.disconnect(); u.destroy(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model, height, key, label, digits, range.from, range.to, theme, yRange?.[0], yRange?.[1], fixedRange?.[0], fixedRange?.[1], bands.length, empty]);

  if (empty) return <div className="chart-empty" style={{ height }}>No data for this range</div>;
  return <div className="chart-host" ref={host} style={{ height }} role="img" aria-label={`${label} chart`} aria-describedby={describedBy} data-testid="chart" />;
}

/** Helper for readouts */
export function readoutAt(series: Series, i: number | null, format?: string, words?: Words): { value: string; time: string; t: number } | null {
  const idx = i ?? lastValidIndex(series);
  if (idx < 0) return null;
  const v = series.v[idx];
  return { value: v === null ? '–' : formatReading(v, { format, digital: !!series.digital, words }), time: fmtDayTime(series.t[idx]), t: series.t[idx] };
}

export function lastValidIndex(s: Series): number {
  for (let i = s.v.length - 1; i >= 0; i--) if (s.v[i] !== null) return i;
  return -1;
}
