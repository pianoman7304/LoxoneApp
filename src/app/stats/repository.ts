import {
  type Bucket, type Sample, type Series, FIVE_MIN, HOUR, bucketsToSeries, downsample, extendToNow, mergeSeries, rollup, rollupBuckets, rollupTimeWeighted, rollupWith, samplesToSeries, withGaps,
} from '@bramasole/core/loxone/rollup';
import { type MiniserverStatisticsClient, type Resolution, type SeriesDescriptor, gapThresholdSec, monthKeyIsPast, monthsBetween, toSamples } from '@bramasole/core/loxone/statistics';
import { DEFAULT_MINISERVER_TZ, addLocalDays, startOfLocalDay, startOfLocalMonth } from '@bramasole/core/loxone/tz';
import type { KV } from '../kv';

export type RangeKey = '1H' | '24H' | '7D' | '30D' | '1Y';
export const RANGES: Record<RangeKey, { label: string; sec: number; maxPoints: number }> = {
  '1H': { label: '1H', sec: 3600, maxPoints: 400 },
  '24H': { label: '24H', sec: 86400, maxPoints: 400 },
  '7D': { label: '7D', sec: 7 * 86400, maxPoints: 500 },
  '30D': { label: '30D', sec: 30 * 86400, maxPoints: 500 },
  '1Y': { label: '1Y', sec: 365 * 86400, maxPoints: 400 },
};

const DAY = 86400;
const RAW_KEEP_SEC = 72 * 3600;
const FIVE_MIN_KEEP_SEC = 365 * DAY;

async function defaultStorageUsage(): Promise<number | undefined> {
  try { return (await navigator.storage?.estimate?.())?.usage; } catch { return undefined; }
}

export type Source = 'miniserver' | 'local' | 'both' | 'none';
export interface SeriesResult {
  series: Series;
  source: Source;
  localSince?: number;
  error?: string;
  /** the requested window (Unix s): the chart's x axis is exactly this, whatever the data covers (P0-1) */
  from: number;
  to: number;
  /** recorded samples inside the window (Miniserver + this device), without the live "now" point */
  sampleCount: number;
}

/** Above this the local cache is thinned: 5-minute buckets older than 90 days are folded into hourly ones (P0-5d). */
export const STORAGE_BUDGET_BYTES = 50 * 1024 * 1024;
const FIVE_MIN_KEEP_THIN_SEC = 90 * DAY;

const pad = (n: number, w = 2) => String(n).padStart(w, '0');
/** UTC hour key `YYYYMMDDHH` of a Unix time */
export function hourKeyOf(t: number): string {
  const d = new Date(t * 1000);
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}${pad(d.getUTCHours())}`;
}
/** start (Unix s) of an hour key; legacy per-day keys (a day number) are recognised by their length */
export function rawKeyStart(tail: string): { start: number; end: number } {
  if (tail.length === 10) {
    const start = Date.UTC(+tail.slice(0, 4), +tail.slice(4, 6) - 1, +tail.slice(6, 8), +tail.slice(8, 10)) / 1000;
    return { start, end: start + HOUR };
  }
  const day = Number(tail);
  return { start: day * DAY, end: (day + 1) * DAY };
}

/**
 * Merges Miniserver statistics with the local cache.
 *  - Miniserver V1 files: one per month; past months are cached forever, the current month for 2 min.
 *  - Miniserver V2: split into the immutable past (cached forever, day aligned) and today (short TTL).
 *  - Local samples: raw for 72 h, 5-minute rollups for a year, hourly rollups forever (compact()).
 */
export class StatsRepository {
  private clientRef: MiniserverStatisticsClient | null;
  /** the Miniserver's IANA zone: V1 months and V2 day/month boundaries are local (P0-9, F04) */
  tz: string;
  constructor(
    private readonly kv: KV,
    client: MiniserverStatisticsClient | null,
    private readonly now: () => number = () => Date.now() / 1000,
    tz: string = DEFAULT_MINISERVER_TZ,
    /** bytes used by this origin's storage (`navigator.storage.estimate`), injectable for tests */
    private readonly storageUsage: () => Promise<number | undefined> = defaultStorageUsage,
  ) { this.clientRef = client; this.tz = tz; }

  setClient(c: MiniserverStatisticsClient | null): void { this.clientRef = c; }
  setTz(tz: string): void { this.tz = tz; }

  // ------------------------------------------------------------- local samples

  /**
   * Append samples (any order). Raw samples live in per-UTC-hour keys `raw|series|YYYYMMDDHH` (at most ~70 entries each),
   * so a flush rewrites a few hundred bytes instead of a whole day (P0-5a, R2-03).
   */
  async addRaw(seriesKey: string, samples: Sample[]): Promise<void> {
    const byHour = new Map<string, Sample[]>();
    for (const s of samples) { const h = hourKeyOf(s.t); (byHour.get(h) ?? byHour.set(h, []).get(h)!).push(s); }
    for (const [h, list] of byHour) {
      const k = `raw|${seriesKey}|${h}`;
      const cur = (await this.kv.get<Sample[]>(k)) ?? [];
      await this.kv.set(k, [...cur, ...list].sort((a, b) => a.t - b.t));
    }
  }

  /** every series key that has local data */
  async seriesKeys(): Promise<string[]> {
    const out = new Set<string>();
    for (const prefix of ['raw|', 'r5|', 'r1h|', 'since|']) {
      for (const k of await this.kv.keys(prefix)) {
        const parts = k.split('|');
        if (prefix === 'since|') out.add(parts.slice(1).join('|'));
        else out.add(parts.slice(1, -1).join('|'));
      }
    }
    return [...out].sort();
  }

  /**
   * Raw -> 5 min (older than 72 h), 5 min -> hourly (older than `fiveMinKeepSec`, default a year). Handles hour keys
   * and the per-day keys of older builds. Deterministic: it runs on start and every hour (P0-5b).
   */
  async compact(seriesKey: string, fiveMinKeepSec = FIVE_MIN_KEEP_SEC): Promise<void> {
    const now = this.now();
    const byDay = new Map<number, Sample[]>();
    const consumed: string[] = [];
    for (const k of await this.kv.keys(`raw|${seriesKey}|`)) {
      const { end } = rawKeyStart(k.split('|').pop()!);
      if (end > now - RAW_KEEP_SEC) continue;
      const samples = (await this.kv.get<Sample[]>(k)) ?? [];
      for (const s of samples) { const d = Math.floor(s.t / DAY); (byDay.get(d) ?? byDay.set(d, []).get(d)!).push(s); }
      consumed.push(k);
    }
    for (const [day, samples] of byDay) {
      const rk = `r5|${seriesKey}|${day}`;
      const existing = (await this.kv.get<Bucket[]>(rk)) ?? [];
      await this.kv.set(rk, rollupBuckets([...existing, ...rollup(samples, FIVE_MIN)], FIVE_MIN));
    }
    for (const k of consumed) await this.kv.del(k);
    const folded = new Map<number, Bucket[]>();
    const old: string[] = [];
    for (const k of await this.kv.keys(`r5|${seriesKey}|`)) {
      const day = Number(k.split('|').pop());
      if ((day + 1) * DAY > now - fiveMinKeepSec) continue;
      const m = Math.floor(day / 31);
      const b = (await this.kv.get<Bucket[]>(k)) ?? [];
      (folded.get(m) ?? folded.set(m, []).get(m)!).push(...rollupBuckets(b, HOUR));
      old.push(k);
    }
    for (const [m, b] of folded) {
      const hk = `r1h|${seriesKey}|${m}`;
      const existing = (await this.kv.get<Bucket[]>(hk)) ?? [];
      await this.kv.set(hk, rollupBuckets([...existing, ...b], HOUR));
    }
    for (const k of old) await this.kv.del(k);
  }

  /** Remove local data of series that no longer exist (deleted controls), P0-5c. Returns the removed series keys. */
  async prune(active: ReadonlySet<string>): Promise<string[]> {
    const gone = (await this.seriesKeys()).filter((k) => !active.has(k));
    for (const key of gone) {
      for (const prefix of ['raw|', 'r5|', 'r1h|']) for (const k of await this.kv.keys(`${prefix}${key}|`)) await this.kv.del(k);
      await this.kv.del(`since|${key}`);
    }
    return gone;
  }

  /** Compaction of every series + the storage guard (P0-5b, d): above the budget older 5-minute buckets are thinned to hourly. */
  async maintain(active?: ReadonlySet<string>): Promise<{ pruned: string[]; thinned: boolean; usage?: number }> {
    const pruned = active ? await this.prune(active) : [];
    const usage = await this.storageUsage();
    const thinned = usage !== undefined && usage > STORAGE_BUDGET_BYTES;
    for (const key of await this.seriesKeys()) await this.compact(key, thinned ? FIVE_MIN_KEEP_THIN_SEC : FIVE_MIN_KEEP_SEC);
    return { pruned, thinned, usage };
  }

  /** Local series between from..to assembled from raw, 5 min and hourly tiers. */
  async getLocal(seriesKey: string, from: number, to: number): Promise<{ series: Series; since?: number }> {
    const pts: { t: number; v: number; min: number; max: number }[] = [];
    for (const k of await this.kv.keys(`raw|${seriesKey}|`)) {
      const { start, end } = rawKeyStart(k.split('|').pop()!);
      if (end <= from || start > to) continue;
      for (const s of (await this.kv.get<Sample[]>(k)) ?? []) if (s.t >= from && s.t <= to) pts.push({ t: s.t, v: s.v, min: s.v, max: s.v });
    }
    const d0 = Math.floor(from / DAY), d1 = Math.floor(to / DAY);
    for (const k of await this.kv.keys(`r5|${seriesKey}|`)) {
      const d = Number(k.split('|').pop());
      if (d < d0 || d > d1) continue;
      for (const b of (await this.kv.get<Bucket[]>(k)) ?? []) if (b.t >= from && b.t <= to) pts.push({ t: b.t, v: b.avg, min: b.min, max: b.max });
    }
    for (const k of await this.kv.keys(`r1h|${seriesKey}|`)) {
      const m = Number(k.split('|').pop());
      if (m < Math.floor(d0 / 31) || m > Math.floor(d1 / 31)) continue;
      for (const b of (await this.kv.get<Bucket[]>(k)) ?? []) if (b.t >= from && b.t <= to) pts.push({ t: b.t, v: b.avg, min: b.min, max: b.max });
    }
    pts.sort((a, b) => a.t - b.t);
    const since = await this.localSince(seriesKey);
    return { series: { t: pts.map((p) => p.t), v: pts.map((p) => p.v), min: pts.map((p) => p.min), max: pts.map((p) => p.max) }, since };
  }

  async localSince(seriesKey: string): Promise<number | undefined> {
    return this.kv.get<number>(`since|${seriesKey}`);
  }
  async markLocalStart(seriesKey: string, t: number): Promise<void> {
    if ((await this.kv.get<number>(`since|${seriesKey}`)) === undefined) await this.kv.set(`since|${seriesKey}`, t);
  }

  // ------------------------------------------------------------- Miniserver

  private async cached<T>(key: string, forever: boolean, ttlSec: number, load: () => Promise<T>): Promise<T> {
    const hit = await this.kv.get<{ at: number; v: T }>(`ms|${key}`);
    if (hit && (forever || this.now() - hit.at < ttlSec)) return hit.v;
    const v = await load();
    await this.kv.set(`ms|${key}`, { at: this.now(), v });
    return v;
  }

  /**
   * Requests are cut into chunks that end on LOCAL (Miniserver) midnights or month starts, so that a day
   * bucket is a local day (a 23 h / 25 h day around DST included) and a finished chunk never changes:
   * it is cached forever (keyed by chunk, not by the requested window, so the cache does not grow daily
   * - F37). The chunk that contains "now" is cached for 2 minutes only.
   */
  private async chunked(d: SeriesDescriptor, kind: 'day' | 'month', res: Resolution, from: number, to: number, load: (a: number, b: number) => Promise<Sample[]>): Promise<Sample[]> {
    const tz = this.tz, now = this.now();
    const startOf = (t: number) => (kind === 'day' ? startOfLocalDay(t, tz) : startOfLocalMonth(t, tz));
    const next = (t: number) => (kind === 'day' ? addLocalDays(t, 1, tz) : startOfLocalMonth(t, tz, 1));
    const out: Sample[] = [];
    for (let c = startOf(from); c <= to && out.length < 2_000_000; c = next(c)) {
      const end = next(c) - 1;
      const past = end < now;
      const key = `${d.key}|${res}|${kind}|${c}|${tz}`;
      const samples = await this.cached(past ? key : `${key}|cur|${Math.floor(now / 120)}`, past, 120, () => load(c, Math.min(end, Math.floor(now))));
      out.push(...samples);
    }
    return out;
  }

  private async fetchMiniserver(d: SeriesDescriptor, from: number, to: number): Promise<Sample[]> {
    if (d.version === 0) return []; // collected on this device only
    const client = this.clientRef;
    if (!client) throw new Error('offline');
    const now = this.now();
    const tz = this.tz;
    if (d.version === 1) {
      const all: Sample[] = [];
      for (const ym of monthsBetween(from, to, tz)) {
        const past = monthKeyIsPast(ym, new Date(now * 1000), tz);
        const samples = await this.cached(`${d.key}|${ym}|${tz}`, past, 120, async () => {
          const r = await client.fetchV1Month(d.controlUuid, ym, d.outputCount ?? 1);
          return toSamples(r, d.outputIndex ?? 0);
        });
        for (const s of samples) if (s.t >= from && s.t <= to) all.push(s);
      }
      return all;
    }
    const span = to - from;
    if (d.accumulated) {
      // consumption per bucket: `diff` sums the recorded differences. Day buckets must be LOCAL days.
      const res: Resolution = span <= 3 * DAY ? 'hour' : 'day';
      const rows = await this.chunked(d, res === 'hour' ? 'day' : 'month', res, from, to, (a, b) => client.fetchSamples(d, a, b, res));
      return rows.filter((s) => s.t >= (res === 'day' ? startOfLocalDay(from, tz) : from - HOUR) && s.t <= to);
    }
    // raw values: always request every recorded point ('all') and roll up locally; the semantics of raw+hour/day
    // (sum or average?) are not pinned down by the spec (F38).
    if (span <= 3 * DAY) {
      return this.cached(`${d.key}|all|win|${Math.floor(from / 300)}|${Math.floor(to / 300)}`, false, 120, () => client.fetchSamples(d, from, to, 'all'));
    }
    const rows = await this.chunked(d, 'month', 'all', from, to, (a, b) => client.fetchSamples(d, a, b, 'all'));
    return rows.filter((s) => s.t >= from && s.t <= to);
  }

  // ------------------------------------------------------------- public API

  /**
   * @param live the control's current value for this series (state store). Change-only recordings write nothing
   *   while a value is unchanged, so the line is extended to "now" with the live value (hold-last-value).
   */
  async getSeries(d: SeriesDescriptor, range: RangeKey, live?: number): Promise<SeriesResult> {
    const r = RANGES[range];
    const to = Math.floor(this.now());
    const from = to - r.sec;
    let ms: Series = { t: [], v: [] };
    let error: string | undefined;
    try {
      const samples = await this.fetchMiniserver(d, from, to);
      ms = samplesToSeries(samples, d.digital);
    } catch (e) { error = (e as Error).message; }
    if (d.accumulated) {
      // consumption per hour / LOCAL day: sum the per-interval differences (never average them)
      const hourly = range === '1H' || range === '24H';
      const bucketOf = (t: number) => (hourly ? Math.floor(t / HOUR) * HOUR : startOfLocalDay(t, this.tz));
      const sums = new Map<number, number>();
      ms.t.forEach((t, i) => { const b = bucketOf(t); sums.set(b, (sums.get(b) ?? 0) + (ms.v[i] ?? 0)); });
      const ts = [...sums.keys()].sort((a, b) => a - b);
      return { series: { t: ts, v: ts.map((t) => sums.get(t)!), bars: true }, source: ts.length ? 'miniserver' : 'none', error, from, to, sampleCount: ts.length };
    }
    const local = await this.getLocal(d.key, from, to);
    const gap = gapThresholdSec(d);
    let merged = mergeSeries(ms, { ...local.series, digital: d.digital }, gap);
    merged.digital = d.digital;
    const sampleCount = merged.t.length;
    // coarse ranges: roll up to hours (7D) or LOCAL days (30D, 1Y) so the band shows min/max. Change-only and step series
    // are weighted by how long each value stood (a value held for 10 h counts 10 h, not once). Lanes keep their changes.
    const bucket: 'hour' | 'day' | null = d.digital ? null : range === '1Y' || range === '30D' ? 'day' : range === '7D' ? 'hour' : null;
    if (bucket && merged.t.length) {
      const tz = this.tz;
      const win = bucket === 'hour'
        ? { startOf: (t: number) => Math.floor(t / HOUR) * HOUR, next: (b: number) => b + HOUR }
        : { startOf: (t: number) => startOfLocalDay(t, tz), next: (b: number) => addLocalDays(b, 1, tz) };
      const pts = merged.t.map((t, i) => ({ t, v: merged.v[i] ?? NaN }));
      const weighted = d.changeOnly || d.stepAfter;
      const bs = weighted ? rollupTimeWeighted(pts, { ...win, maxHoldSec: gap, endAt: to }) : rollupWith(pts, win);
      merged = { ...bucketsToSeries(bs, d.digital), bucketed: true, open: bs.length > 0 && win.next(bs[bs.length - 1].t) > to };
    }
    merged = extendToNow(merged, to, live, gap, d.changeOnly);
    merged = downsample(merged, r.maxPoints);
    merged = withGaps(merged, Math.max(gap, bucket === 'day' ? 2 * DAY : bucket === 'hour' ? 2 * HOUR : 0));
    // step-after only while points are the raw changes (not after rolling up to buckets)
    merged.step = d.stepAfter && !bucket;
    const hasMs = ms.t.length > 0, hasLocal = local.series.t.length > 0;
    return { series: merged, source: hasMs && hasLocal ? 'both' : hasMs ? 'miniserver' : hasLocal ? 'local' : 'none', localSince: local.since, error, from, to, sampleCount };
  }
}
