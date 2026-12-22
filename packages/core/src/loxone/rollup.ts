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
  /** the points are hour / day buckets (min and max are the bucket extent) */
  bucketed?: boolean;
  /** the last point is a running bucket ("today so far"): drawn as an open marker, never replaced by the instantaneous live value (R4-04) */
  open?: boolean;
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
/** Plain (per-sample) mean in arbitrary buckets, e.g. LOCAL days: `startOf` is evaluated once per bucket, not per sample. */
export function rollupWith(samples: Sample[], o: Pick<WeightedOptions, 'startOf' | 'next'>): Bucket[] {
  const sorted = samples.filter((x) => Number.isFinite(x.v)).sort((a, b) => a.t - b.t);
  const out: Bucket[] = [];
  let cur: Bucket | null = null, sum = 0, end = -Infinity;
  for (const s of sorted) {
    if (!cur || s.t >= end) {
      if (cur) { cur.avg = sum / cur.n; out.push(cur); }
      const start = o.startOf(s.t);
      end = o.next(start);
      cur = { t: start, min: s.v, max: s.v, avg: s.v, n: 0, last: s.v };
      sum = 0;
    }
    cur.min = Math.min(cur.min, s.v); cur.max = Math.max(cur.max, s.v); cur.last = s.v; cur.n++; sum += s.v;
  }
  if (cur) { cur.avg = sum / cur.n; out.push(cur); }
  return out;
}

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
  return { t, v, min: s.min ? min : undefined, max: s.max ? max : undefined, digital: s.digital, bars: s.bars, step: s.step, bucketed: s.bucketed, open: s.open };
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
  // a bucketed series (hour / day means) ends with its running bucket; appending the instantaneous value would draw a false jump
  if (s.bucketed) return s;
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
    // a rolled-up band keeps its last extent (no wedge down to the single live value); a raw series has min = max = value anyway
    min: s.min ? [...s.min, s.bucketed ? s.min[s.min.length - 1] ?? v : v] : undefined, max: s.max ? [...s.max, s.bucketed ? s.max[s.max.length - 1] ?? v : v] : undefined,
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
  return { t, v, min: mn, max: mx, digital: s.digital, step: s.step, bucketed: s.bucketed };
}

// ---------------------------------------------------------------- time-weighted rollup (P0-5)

export interface WeightedOptions {
  /** start of the bucket that contains t (e.g. a local midnight) */
  startOf(t: number): number;
  /** start of the bucket after the one starting at `start` */
  next(start: number): number;
  /** a sample's value is held for at most this long (a dead sensor / paused app is not extrapolated) */
  maxHoldSec: number;
  /** the held value of the last sample ends no later than this (usually "now") */
  endAt: number;
}

/**
 * Time-weighted buckets for change-only and step series: a recorded value holds until the next recording
 * (at most `maxHoldSec`, never beyond `endAt`), so a value that stood for 10 h weighs 10 h, not one sample.
 * `min`/`max` cover every value that was in force inside the bucket, including one carried in from the previous bucket.
 */
export function rollupTimeWeighted(samples: Sample[], o: WeightedOptions): Bucket[] {
  const s = samples.filter((x) => Number.isFinite(x.v)).sort((a, b) => a.t - b.t);
  const acc = new Map<number, { w: number; sum: number; min: number; max: number; n: number; last: number }>();
  const touch = (b: number, v: number, w: number, counted: boolean) => {
    let e = acc.get(b);
    if (!e) { e = { w: 0, sum: 0, min: v, max: v, n: 0, last: v }; acc.set(b, e); }
    e.w += w; e.sum += v * w; e.min = Math.min(e.min, v); e.max = Math.max(e.max, v); e.last = v;
    if (counted) e.n++;
  };
  for (let i = 0; i < s.length; i++) {
    const { t, v } = s[i];
    const stop = Math.min(i + 1 < s.length ? s[i + 1].t : Infinity, t + o.maxHoldSec, Math.max(o.endAt, t));
    let b = o.startOf(t);
    let from = t;
    touch(b, v, 0, true);
    for (let guard = 0; guard < 4000; guard++) {
      const end = o.next(b);
      const to = Math.min(end, stop);
      if (to > from) touch(b, v, to - from, false);
      if (end >= stop) break;
      b = end; from = end;
    }
  }
  return [...acc.entries()].sort((a, c) => a[0] - c[0]).map(([t, e]) => ({ t, min: e.min, max: e.max, avg: e.w > 0 ? e.sum / e.w : e.last, n: e.n, last: e.last }));
}

// ---------------------------------------------------------------- aligning series on one x axis (compare, target overlay)

/**
 * Values of `s` on the timestamps `ts`. `hold`: the last value stays in force for `maxAge` seconds (step series);
 * otherwise values are linearly interpolated between two neighbours at most `maxAge` apart. Anything else is null.
 */
export function resampleOn(s: Series, ts: number[], hold: boolean, maxAge: number): (number | null)[] {
  const out: (number | null)[] = [];
  let j = 0;
  for (const t of ts) {
    while (j + 1 < s.t.length && s.t[j + 1] <= t) j++;
    if (s.t.length === 0 || s.t[j] > t) { out.push(null); continue; }
    const v0 = s.v[j];
    if (v0 === null) { out.push(null); continue; }
    if (s.t[j] === t) { out.push(v0); continue; }
    if (hold) { out.push(t - s.t[j] <= maxAge ? v0 : null); continue; }
    const v1 = s.v[j + 1];
    if (j + 1 < s.t.length && v1 !== null && s.t[j + 1] - s.t[j] <= maxAge) out.push(v0 + ((v1 - v0) * (t - s.t[j])) / (s.t[j + 1] - s.t[j]));
    else out.push(null);
  }
  return out;
}

/** Sorted union of the time stamps of several series. */
export function unionTimes(list: Series[]): number[] {
  return [...new Set(list.flatMap((s) => s.t))].sort((a, b) => a - b);
}
