/** Pure helpers for the chart: x/y ranges, tick precision, aligned data, summaries. No DOM, no uPlot. */
import { type NowView, type Words, fmtSpan, formatReading, onTime, timeWeightedMean } from './readout';
import { type Series, resampleOn, unionTimes } from '@bramasole/core/loxone/rollup';

export interface ChartLine {
  series: Series;
  label: string;
  /** CSS custom property name without `--` (e.g. `chart-1`) */
  color: string;
  /** setpoint overlays: dashed step line */
  dashed?: boolean;
  /** hold the last value (step series) when this line is aligned on another line's time stamps */
  hold?: boolean;
  /** a hold / interpolation never spans more than this (s) */
  gapSec: number;
}

export interface ChartModel {
  /** uPlot AlignedData: x, then one array per line, then (optionally) band min and max of the primary line */
  data: (number[] | (number | null)[])[];
  hasBand: boolean;
  /** for each aligned x index, the index into the primary series (or -1 where only another line has a point) */
  primaryIndex: number[];
}

export function buildChartData(lines: ChartLine[]): ChartModel {
  const base = lines[0].series;
  const useBand = !!base.min && !!base.max && !base.digital && !base.bars && !base.step;
  if (lines.length === 1) {
    return { data: useBand ? [base.t, base.v, base.min!, base.max!] : [base.t, base.v], hasBand: useBand, primaryIndex: base.t.map((_, i) => i) };
  }
  const x = unionTimes(lines.map((l) => l.series));
  const idx = new Map(base.t.map((t, i) => [t, i] as const));
  const ys = lines.map((l) => resampleOn(l.series, x, !!l.hold, l.gapSec));
  return { data: [x, ...ys], hasBand: false, primaryIndex: x.map((t) => idx.get(t) ?? -1) };
}

/** x range of a chart: ALWAYS the requested window, never derived from the data (P0-1, R2-01). */
export function xRangeOf(range: { from: number; to: number }, bars = false, stepSec = 0): [number, number] {
  const pad = bars ? stepSec / 2 : 0;
  return [range.from - pad, range.to + pad];
}

/** Indices of points that have no neighbour (lone samples, points between gaps): they get a visible dot. */
export function isolatedPoints(v: (number | null)[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < v.length; i++) {
    if (v[i] === null || v[i] === undefined) continue;
    if ((i === 0 || v[i - 1] == null) && (i === v.length - 1 || v[i + 1] == null)) out.push(i);
  }
  return out;
}

/** Index of the last non-null value, or -1. */
export function lastValueIndex(v: (number | null)[]): number {
  for (let i = v.length - 1; i >= 0; i--) if (v[i] !== null && v[i] !== undefined) return i;
  return -1;
}

/** Points that always get a visible dot: lone samples (no neighbours) and the LAST point (the "now" of the series). */
export function markedPoints(v: (number | null)[]): number[] {
  const out = new Set(isolatedPoints(v));
  const last = lastValueIndex(v);
  if (last >= 0) out.add(last);
  return [...out].sort((a, b) => a - b);
}

/** Seconds between the first and the last real sample of a series. */
export function coverageSec(s: { t: number[]; v: (number | null)[] }): number {
  let first = -1, last = -1;
  for (let i = 0; i < s.v.length; i++) if (s.v[i] !== null && s.v[i] !== undefined) { if (first < 0) first = i; last = i; }
  return first < 0 ? 0 : s.t[last] - s.t[first];
}

/** A series covers less than 2 % of its window, or less than 10 minutes: too little to call a chart (P0-4a). */
export const COLLECTING_FRACTION = 0.02;
export const COLLECTING_MIN_SEC = 600;
export function collectingThresholdSec(range: { from: number; to: number }): number {
  return Math.max((range.to - range.from) * COLLECTING_FRACTION, COLLECTING_MIN_SEC);
}
/** "Collecting" is judged by the TIME the data covers, not by how many samples there are (two samples 40 s apart are not a chart). */
export function isCollecting(source: string, s: { t: number[]; v: (number | null)[] }, range: { from: number; to: number }): boolean {
  return source === 'local' && coverageSec(s) < collectingThresholdSec(range);
}

/** Y range with padding and a minimum span of two display steps (no duplicate ticks on a constant series). */
export function yRangeOf(min: number, max: number, digits: number, o: { bars?: boolean; fixed?: [number, number] | null; digital?: boolean } = {}): [number, number] {
  if (o.fixed) return o.fixed;
  if (o.digital) return [-0.05, 1.05];
  const step = Math.pow(10, -Math.min(digits, 3));
  if (o.bars) return [0, Math.max(max, step * 2) * 1.1];
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [0, 1];
  let lo = min, hi = max;
  if (hi - lo < step * 2) { const mid = (hi + lo) / 2; lo = mid - step; hi = mid + step; }
  const pad = (hi - lo) * 0.12;
  return [lo - pad, hi + pad];
}

/** Y axis increments no finer than the displayed precision (so ticks never repeat after rounding). */
export function yIncrs(digits: number): number[] {
  const base = [1, 2, 2.5, 5];
  const out: number[] = [];
  for (let e = -Math.min(digits, 3); e <= 7; e++) for (const b of base) { const v = b * Math.pow(10, e); if (v >= Math.pow(10, -digits) - 1e-12) out.push(+v.toFixed(6)); }
  return out;
}

/** Tick labels: fixed precision, no "-0", consecutive duplicates blanked. */
export function yTickLabels(vals: (number | null)[], digits: number, digital = false): string[] {
  let prev = '';
  return vals.map((v) => {
    if (v === null || v === undefined) return '';
    if (digital) return v === 0 ? 'Off' : v === 1 ? 'On' : '';
    let s = (Math.abs(v) < Math.pow(10, -digits) / 2 ? 0 : v).toFixed(digits);
    if (/^-0(\.0+)?$/.test(s)) s = s.slice(1);
    if (s === prev) return '';
    prev = s;
    return s;
  });
}

export interface ChartSummary { now?: number; min?: number; max?: number; avg?: number; text: string }

export interface SummaryOptions {
  /** the card's ONE "now" (P0-2); without it the last point counts as "now" */
  now?: NowView | null;
  /** the series is still being collected on this device: no min / max / average (they would describe minutes, not the range) */
  collecting?: { since?: string } | null;
  words?: Words;
}

/** One-line text for assistive technology and the note under the chart. Its "now" is the header's "now" (same NowView). */
export function chartSummary(s: Series, label: string, rangeLabel: string, format?: string, o: SummaryOptions = {}): ChartSummary {
  const vals = s.v.filter((v): v is number => v !== null && Number.isFinite(v));
  if (vals.length === 0) return { text: `${label}: no data in the last ${rangeLabel}.` };
  const lo = Math.min(...(s.min ? s.min.filter((v): v is number => v !== null) : vals));
  const hi = Math.max(...(s.max ? s.max.filter((v): v is number => v !== null) : vals));
  const avg = timeWeightedMean(s) ?? vals[vals.length - 1];
  const last = vals[vals.length - 1];
  const digital = !!s.digital;
  const f = (v: number) => formatReading(v, { format, digital, words: o.words });
  const nv = o.now ?? { value: f(last), stamp: 'now', live: true, raw: last };
  const nowText = nv.live ? `now ${nv.value}` : `latest ${nv.value} at ${nv.stamp}`;
  if (o.collecting) return { now: nv.raw, text: `${label}: collecting${o.collecting.since ? ` since ${o.collecting.since}` : ''} · ${nowText}.` };
  if (digital) {
    const { on, covered } = onTime(s);
    const word = (o.words ?? ['On', 'Off'])[0].toLowerCase();
    return { now: nv.raw, min: lo, max: hi, avg, text: `${label} over ${rangeLabel}: ${nowText}${covered > 0 ? `, ${word} for ${fmtSpan(on)} in ${rangeLabel}` : ''}.` };
  }
  return { now: nv.raw, min: lo, max: hi, avg, text: `${label} over ${rangeLabel}: ${nowText}, min ${f(lo)}, max ${f(hi)}, average ${f(avg)}.` };
}

/** "now" when the last point is live, otherwise its clock time (F20). */
export function lastPointLabel(lastT: number | undefined, to: number, fmt: (t: number) => string): string {
  if (lastT === undefined) return '';
  return to - lastT <= 300 ? 'now' : fmt(lastT);
}

export { fmtSpan };
