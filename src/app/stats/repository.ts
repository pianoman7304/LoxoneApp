import {
  type Bucket, type Sample, type Series, FIVE_MIN, HOUR, bucketsToSeries, downsample, extendToNow, mergeSeries, rollup, rollupBuckets, samplesToSeries, withGaps,
} from '../../lib/loxone/rollup';
import { type MiniserverStatisticsClient, type Resolution, type SeriesDescriptor, gapThresholdSec, monthKeyIsPast, monthsBetween, toSamples } from '../../lib/loxone/statistics';
import { DEFAULT_MINISERVER_TZ, addLocalDays, startOfLocalDay, startOfLocalMonth } from '../../lib/loxone/tz';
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

export type Source = 'miniserver' | 'local' | 'both' | 'none';
export interface SeriesResult { series: Series; source: Source; localSince?: number; error?: string }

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
  ) { this.clientRef = client; this.tz = tz; }

  setClient(c: MiniserverStatisticsClient | null): void { this.clientRef = c; }
  setTz(tz: string): void { this.tz = tz; }

  // ------------------------------------------------------------- local samples

  /** Append samples (any order); stored raw per UTC day. */
  async addRaw(seriesKey: string, samples: Sample[]): Promise<void> {
    const byDay = new Map<number, Sample[]>();
    for (const s of samples) { const d = Math.floor(s.t / DAY); (byDay.get(d) ?? byDay.set(d, []).get(d)!).push(s); }
    for (const [d, list] of byDay) {
      const k = `raw|${seriesKey}|${d}`;
      const cur = (await this.kv.get<Sample[]>(k)) ?? [];
      await this.kv.set(k, [...cur, ...list].sort((a, b) => a.t - b.t));
    }
  }

  /** Raw -> 5 min (older than 72 h), 5 min -> hourly (older than a year). */
  async compact(seriesKey: string): Promise<void> {
    const now = this.now();
    for (const k of await this.kv.keys(`raw|${seriesKey}|`)) {
      const day = Number(k.split('|').pop());
      if ((day + 1) * DAY > now - RAW_KEEP_SEC) continue;
      const samples = (await this.kv.get<Sample[]>(k)) ?? [];
      const rk = `r5|${seriesKey}|${day}`;
      const existing = (await this.kv.get<Bucket[]>(rk)) ?? [];
      await this.kv.set(rk, rollupBuckets([...existing, ...rollup(samples, FIVE_MIN)], FIVE_MIN));
      await this.kv.del(k);
    }
    for (const k of await this.kv.keys(`r5|${seriesKey}|`)) {
      const day = Number(k.split('|').pop());
      if ((day + 1) * DAY > now - FIVE_MIN_KEEP_SEC) continue;
      const b = (await this.kv.get<Bucket[]>(k)) ?? [];
      const hk = `r1h|${seriesKey}|${Math.floor(day / 31)}`;
      const existing = (await this.kv.get<Bucket[]>(hk)) ?? [];
      await this.kv.set(hk, rollupBuckets([...existing, ...rollupBuckets(b, HOUR)], HOUR));
      await this.kv.del(k);
    }
  }

  /** Local series between from..to assembled from raw, 5 min and hourly tiers. */
  async getLocal(seriesKey: string, from: number, to: number): Promise<{ series: Series; since?: number }> {
    const pts: { t: number; v: number; min: number; max: number }[] = [];
    const d0 = Math.floor(from / DAY), d1 = Math.floor(to / DAY);
    for (let d = d0; d <= d1; d++) {
      const raw = await this.kv.get<Sample[]>(`raw|${seriesKey}|${d}`);
      if (raw) for (const s of raw) if (s.t >= from && s.t <= to) pts.push({ t: s.t, v: s.v, min: s.v, max: s.v });
      const b5 = await this.kv.get<Bucket[]>(`r5|${seriesKey}|${d}`);
      if (b5) for (const b of b5) if (b.t >= from && b.t <= to) pts.push({ t: b.t, v: b.avg, min: b.min, max: b.max });
    }
    for (let m = Math.floor(d0 / 31); m <= Math.floor(d1 / 31); m++) {
      const bh = await this.kv.get<Bucket[]>(`r1h|${seriesKey}|${m}`);
      if (bh) for (const b of bh) if (b.t >= from && b.t <= to) pts.push({ t: b.t, v: b.avg, min: b.min, max: b.max });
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
      return { series: { t: ts, v: ts.map((t) => sums.get(t)!), bars: true }, source: ts.length ? 'miniserver' : 'none', error };
    }
    const local = await this.getLocal(d.key, from, to);
    let merged = mergeSeries(ms, { ...local.series, digital: d.digital }, gapThresholdSec(d));
    merged.digital = d.digital;
    // coarse ranges: roll up to a sensible bucket so the band shows min/max
    const bucket = range === '1Y' ? DAY : range === '30D' || range === '7D' ? HOUR : 0;
    if (bucket && merged.t.length) {
      const bs = rollup(merged.t.map((t, i) => ({ t, v: merged.v[i] ?? NaN })), bucket);
      merged = bucketsToSeries(bs, d.digital);
    }
    merged = extendToNow(merged, to, live, gapThresholdSec(d), d.changeOnly);
    merged = downsample(merged, r.maxPoints);
    merged = withGaps(merged, Math.max(gapThresholdSec(d), bucket * 2));
    // step-after only while points are the raw changes (not after rolling up to buckets)
    merged.step = d.stepAfter && !bucket;
    const hasMs = ms.t.length > 0, hasLocal = local.series.t.length > 0;
    return { series: merged, source: hasMs && hasLocal ? 'both' : hasMs ? 'miniserver' : hasLocal ? 'local' : 'none', localSince: local.since, error };
  }
}
