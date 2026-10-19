/** Series, rollups and merging used by the stats repository. Times are Unix seconds (UTC). */
export interface Sample { t: number; v: number }
export interface Bucket { t: number; min: number; max: number; avg: number; n: number; last: number }

export interface Series {
  t: number[];
  v: (number | null)[];
  min?: (number | null)[];
  max?: (number | null)[];
  /** true for digital (0/1) series: drawn as steps */
  digital?: boolean;
  /** draw as bars (per-interval consumption) */
  bars?: boolean;
  /** draw step-after (hold the last value until the next change): change-driven recordings, setpoints */
  step?: boolean;
}

export const FIVE_MIN = 300;
export const HOUR = 3600;

export function rollup(samples: Sample[], bucketSec: number): Bucket[] {
  const sorted = [...samples].sort((a, b) => a.t - b.t);
  const out: Bucket[] = [];
  let cur: Bucket | null = null;
  let sum = 0;
  for (const s of sorted) {
    if (!Number.isFinite(s.v)) continue;
    const bt = Math.floor(s.t / bucketSec) * bucketSec;
    if (!cur || cur.t !== bt) {
      if (cur) { cur.avg = sum / cur.n; out.push(cur); }
      cur = { t: bt, min: s.v, max: s.v, avg: s.v, n: 0, last: s.v };
      sum = 0;
    }
    cur.min = Math.min(cur.min, s.v);
    cur.max = Math.max(cur.max, s.v);
    cur.last = s.v;
    cur.n++;
    sum += s.v;
  }
  if (cur) { cur.avg = sum / cur.n; out.push(cur); }
  return out;
}

/** Combine finer buckets into coarser ones (n-weighted average); exact for min/max/avg. */
export function rollupBuckets(buckets: Bucket[], bucketSec: number): Bucket[] {
  const out: Bucket[] = [];
  let cur: Bucket | null = null;
  let sum = 0;
  for (const b of [...buckets].sort((a, c) => a.t - c.t)) {
    const bt = Math.floor(b.t / bucketSec) * bucketSec;
    if (!cur || cur.t !== bt) {
      if (cur) { cur.avg = sum / cur.n; out.push(cur); }
      cur = { t: bt, min: b.min, max: b.max, avg: b.avg, n: 0, last: b.last };
      sum = 0;
    }
    cur.min = Math.min(cur.min, b.min);
    cur.max = Math.max(cur.max, b.max);
    cur.last = b.last;
    cur.n += b.n;
    sum += b.avg * b.n;
  }
  if (cur) { cur.avg = sum / cur.n; out.push(cur); }
  return out;
}

export function bucketsToSeries(buckets: Bucket[], digital = false): Series {
  return {
    t: buckets.map((b) => b.t),
    v: buckets.map((b) => b.avg),
    min: buckets.map((b) => b.min),
    max: buckets.map((b) => b.max),
    digital,
  };
}

export function samplesToSeries(samples: Sample[], digital = false): Series {
  const s = [...samples].sort((a, b) => a.t - b.t);
  return { t: s.map((x) => x.t), v: s.map((x) => x.v), digital };
}

/**
 * Merge two series. `primary` wins wherever it has data; `secondary` only fills time after
 * the primary's last point or before its first point, or inside gaps wider than `gapSec`.
 */
export function mergeSeries(primary: Series, secondary: Series, gapSec = 1800): Series {
  if (primary.t.length === 0) return secondary;
  if (secondary.t.length === 0) return primary;
  const pts: { t: number; v: number | null; min?: number | null; max?: number | null }[] = [];
  for (let i = 0; i < primary.t.length; i++) pts.push({ t: primary.t[i], v: primary.v[i], min: primary.min?.[i], max: primary.max?.[i] });
  const first = primary.t[0];
  const last = primary.t[primary.t.length - 1];
  for (let i = 0; i < secondary.t.length; i++) {
    const t = secondary.t[i];
    let take = t < first || t > last;
    if (!take) {
      // inside primary range: take only if no primary point within gapSec
      let lo = 0, hi = primary.t.length - 1;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (primary.t[mid] < t) lo = mid + 1; else hi = mid; }
      const near = Math.min(Math.abs(primary.t[lo] - t), lo > 0 ? Math.abs(primary.t[lo - 1] - t) : Infinity);
      take = near > gapSec;
    }
    if (take) pts.push({ t, v: secondary.v[i], min: secondary.min?.[i], max: secondary.max?.[i] });
  }
  pts.sort((a, b) => a.t - b.t);
  const hasBand = pts.some((p) => p.min != null);
  return {
    t: pts.map((p) => p.t),
    v: pts.map((p) => p.v),
    min: hasBand ? pts.map((p) => p.min ?? p.v) : undefined,
    max: hasBand ? pts.map((p) => p.max ?? p.v) : undefined,
    digital: primary.digital || secondary.digital,
  };
}

/** Insert null points so that uPlot draws gaps where data is missing for more than `gapSec`. */
export function withGaps(s: Series, gapSec: number): Series {
  const t: number[] = [];
  const v: (number | null)[] = [];
  const min: (number | null)[] = [];
  const max: (number | null)[] = [];
  for (let i = 0; i < s.t.length; i++) {
    if (i > 0 && s.t[i] - s.t[i - 1] > gapSec) {
      const gt = s.t[i - 1] + gapSec;
      t.push(gt); v.push(null); min.push(null); max.push(null);
    }
    t.push(s.t[i]); v.push(s.v[i]); min.push(s.min?.[i] ?? null); max.push(s.max?.[i] ?? null);
  }
  return { t, v, min: s.min ? min : undefined, max: s.max ? max : undefined, digital: s.digital, bars: s.bars, step: s.step };
}

/**
 * Hold-last-value for change-only recordings: the Miniserver writes nothing while a value is unchanged, so
 * the line must continue to "now". With a live value the final point is that value (the truth); without
 * one the last recorded value is held, but only while it is younger than `gapSec` (a dead sensor stays a gap).
 */
export function extendToNow(s: Series, now: number, live: number | undefined, gapSec: number, changeOnly: boolean): Series {
  if (s.t.length === 0) return s;
  const lastT = s.t[s.t.length - 1];
  if (lastT >= now - 60) return s;
  let v: number | undefined;
  if (live !== undefined && Number.isFinite(live)) v = live;
  else if (changeOnly) {
    const last = s.v[s.v.length - 1];
    if (last !== null && now - lastT <= gapSec) v = last;
  }
  if (v === undefined) return s;
  return {
    ...s,
    t: [...s.t, now], v: [...s.v, v],
    min: s.min ? [...s.min, v] : undefined, max: s.max ? [...s.max, v] : undefined,
  };
}

/** Downsample to at most `maxPoints` using min/max-preserving bucket reduction. */
export function downsample(s: Series, maxPoints: number): Series {
  if (s.t.length <= maxPoints) return s;
  const size = Math.ceil(s.t.length / maxPoints);
  const t: number[] = [], v: (number | null)[] = [], mn: (number | null)[] = [], mx: (number | null)[] = [];
  for (let i = 0; i < s.t.length; i += size) {
    const end = Math.min(i + size, s.t.length);
    let sum = 0, n = 0, lo = Infinity, hi = -Infinity;
    for (let j = i; j < end; j++) {
      const val = s.v[j];
      if (val === null) continue;
      sum += val; n++;
      lo = Math.min(lo, s.min?.[j] ?? val);
      hi = Math.max(hi, s.max?.[j] ?? val);
    }
    t.push(s.t[i]);
    v.push(n ? sum / n : null);
    mn.push(n ? lo : null);
    mx.push(n ? hi : null);
  }
  return { t, v, min: mn, max: mx, digital: s.digital, step: s.step };
}
