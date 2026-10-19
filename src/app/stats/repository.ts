import {
  type Bucket, type Sample, type Series, FIVE_MIN, HOUR, bucketsToSeries, downsample, mergeSeries, rollup, rollupBuckets, samplesToSeries, withGaps,
} from '../../lib/loxone/rollup';
import { type MiniserverStatisticsClient, type Resolution, type SeriesDescriptor, monthKeyIsPast, monthsBetween, toSamples } from '../../lib/loxone/statistics';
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
  constructor(
    private readonly kv: KV,
    client: MiniserverStatisticsClient | null,
    private readonly now: () => number = () => Date.now() / 1000,
  ) { this.clientRef = client; }

  setClient(c: MiniserverStatisticsClient | null): void { this.clientRef = c; }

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

  private async fetchMiniserver(d: SeriesDescriptor, from: number, to: number): Promise<Sample[]> {
    const client = this.clientRef;
    if (!client) throw new Error('offline');
    const now = this.now();
    if (d.version === 1) {
      const all: Sample[] = [];
      for (const ym of monthsBetween(from, to)) {
        const past = monthKeyIsPast(ym, new Date(now * 1000));
        const samples = await this.cached(`${d.key}|${ym}`, past, 120, async () => {
          const r = await client.fetchV1Month(d.controlUuid, ym, d.outputCount ?? 1);
          return toSamples(r, d.outputIndex ?? 0);
        });
        for (const s of samples) if (s.t >= from && s.t <= to) all.push(s);
      }
      return all;
    }
    // V2: immutable past (day aligned, cached forever) + today
    const todayStart = Math.floor(now / DAY) * DAY;
    const span = to - from;
    const res: Resolution = span <= 3 * DAY ? 'all' : span <= 40 * DAY ? 'hour' : 'day';
    const out: Sample[] = [];
    const fromAligned = Math.floor(from / DAY) * DAY;
    if (fromAligned < todayStart) {
      const end = Math.min(todayStart - 1, to);
      out.push(...(await this.cached(`${d.key}|${res}|${fromAligned}|${end}`, true, 0, () => client.fetchSamples(d, fromAligned, end, res))));
    }
    if (to >= todayStart) {
      const f = Math.max(from, todayStart);
      out.push(...(await this.cached(`${d.key}|${res}|today|${Math.floor(f / 300)}`, false, 120, () => client.fetchSamples(d, f, to, res))));
    }
    return out.filter((s) => s.t >= from && s.t <= to);
  }

  // ------------------------------------------------------------- public API

  async getSeries(d: SeriesDescriptor, range: RangeKey): Promise<SeriesResult> {
    const r = RANGES[range];
    const to = Math.floor(this.now());
    const from = to - r.sec;
    let ms: Series = { t: [], v: [] };
    let error: string | undefined;
    try {
      const samples = await this.fetchMiniserver(d, from, to);
      ms = samplesToSeries(samples, d.digital);
    } catch (e) { error = (e as Error).message; }
    const local = d.accumulated ? { series: { t: [], v: [] } as Series, since: undefined } : await this.getLocal(d.key, from, to);
    if (d.accumulated) {
      // consumption per hour/day: sum the per-interval differences (never average them)
      const bucketSec = range === '1H' || range === '24H' ? HOUR : DAY;
      const sums = new Map<number, number>();
      ms.t.forEach((t, i) => { const b = Math.floor(t / bucketSec) * bucketSec; sums.set(b, (sums.get(b) ?? 0) + (ms.v[i] ?? 0)); });
      const ts = [...sums.keys()].sort((a, b) => a - b);
      return { series: { t: ts, v: ts.map((t) => sums.get(t)!), bars: true }, source: ts.length ? 'miniserver' : 'none', error };
    }
    let merged = mergeSeries(ms, { ...local.series, digital: d.digital }, d.intervalSec);
    merged.digital = d.digital;
    // coarse ranges: roll up to a sensible bucket so the band shows min/max
    const bucket = range === '1Y' ? DAY : range === '30D' || range === '7D' ? HOUR : 0;
    if (bucket && merged.t.length) {
      const bs = rollup(merged.t.map((t, i) => ({ t, v: merged.v[i] ?? NaN })), bucket);
      merged = bucketsToSeries(bs, d.digital);
    }
    merged = downsample(merged, r.maxPoints);
    merged = withGaps(merged, Math.max(d.intervalSec, bucket * 2));
    const hasMs = ms.t.length > 0, hasLocal = local.series.t.length > 0;
    return { series: merged, source: hasMs && hasLocal ? 'both' : hasMs ? 'miniserver' : hasLocal ? 'local' : 'none', localSince: local.since, error };
  }
}
