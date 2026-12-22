import { describe, expect, it } from 'vitest';
import { MemoryKV } from '../../src/app/kv';
import { StatsRepository } from '../../src/app/stats/repository';
import { extendToNow, withGaps, type Sample, type Series } from '@bramasole/core/loxone/rollup';
import { decodeV1, describeStatistics, encodeV1, encodeV2, decodeV2, gapThresholdSec, monthKeyIsPast, monthsBetween, type SeriesDescriptor, type MiniserverStatisticsClient } from '@bramasole/core/loxone/statistics';
import { addLocalDays, startOfLocalDay, startOfLocalMonth } from '@bramasole/core/loxone/tz';
import type { LoxControl } from '@bramasole/core/loxone/structure';

const ZRH = 'Europe/Zurich';
const utc = (y: number, m: number, d: number, h = 0, mi = 0) => Date.UTC(y, m - 1, d, h, mi) / 1000;

describe('V1 decoding with the Miniserver zone (DST per record, P0-9a)', () => {
  const every = (from: number, to: number, step: number) => { const out: number[] = []; for (let t = from; t <= to; t += step) out.push(t); return out; };
  for (const [name, from, to] of [['autumn (clocks go back 25 Oct)', utc(2026, 10, 24, 0), utc(2026, 10, 26, 12)], ['spring (clocks go forward 29 Mar)', utc(2026, 3, 28, 0), utc(2026, 3, 30, 12)]] as const) {
    it(`round-trips a DST week: ${name}`, () => {
      const ts = every(from, to, 1800);
      const bytes = encodeV1(ts.map((t) => ({ t, values: [t % 97] })), 1, ZRH);
      const d = decodeV1(bytes, 1, ZRH);
      expect(d.t).toEqual(ts); // incl. the repeated hour: strictly increasing, no duplicates
      expect(d.t.every((t, i) => i === 0 || t > d.t[i - 1])).toBe(true);
    });
  }
  it('a fixed UTC offset would be wrong across the change (why the zone matters)', () => {
    const ts = every(utc(2026, 10, 24, 0), utc(2026, 10, 26, 12), 1800);
    const bytes = encodeV1(ts.map((t) => ({ t, values: [1] })), 1, ZRH);
    const wrong = decodeV1(bytes, 1, 120); // summer offset for the whole week
    expect(wrong.t.some((t, i) => t !== ts[i])).toBe(true);
  });
  it('summer record: 12:00 local is 10:00 UTC', () => {
    const d = decodeV1(encodeV1([{ t: utc(2026, 7, 1, 10), values: [1] }], 1, ZRH), 1, ZRH);
    expect(d.t[0]).toBe(utc(2026, 7, 1, 10));
  });
  it('month files are named by the local month', () => {
    expect(monthsBetween(utc(2026, 6, 30, 23), utc(2026, 7, 1, 0, 30), ZRH)).toEqual(['202607']);
    expect(monthKeyIsPast('202606', new Date(utc(2026, 6, 30, 23) * 1000), ZRH)).toBe(true); // it is already July in Zurich
    expect(monthKeyIsPast('202606', new Date(utc(2026, 6, 30, 23) * 1000), 'UTC')).toBe(false);
  });
});

// ---------------------------------------------------------------- repository boundaries

const meter: LoxControl = { uuidAction: 'm1', name: 'Strom', type: 'Meter', states: { actual: 'a', total: 't' },
  statisticV2: { groups: [{ id: '1', mode: 8, dataPoints: [{ title: 'P', output: 'actual' }] }, { id: '2', mode: 11, accumulated: true, dataPoints: [{ title: 'E', output: 'total' }] }] } };
const [powerDesc, energyDesc] = describeStatistics(meter);

interface Call { a: number; b: number; res: string; id: string }
function fakeClient(rows: (a: number, b: number, res: string) => Sample[], calls: Call[]): MiniserverStatisticsClient {
  return { fetchSamples: async (d: SeriesDescriptor, a: number, b: number, res: string) => { calls.push({ a, b, res, id: d.key }); return rows(a, b, res); }, fetchV1Month: async () => ({ t: [], values: [[]] }) } as unknown as MiniserverStatisticsClient;
}
const dailyRows = (a: number, b: number): Sample[] => { const o: Sample[] = []; for (let t = startOfLocalDay(a, ZRH); t <= b; t = addLocalDays(t, 1, ZRH)) o.push({ t, v: 24 }); return o; };

describe('V2 boundaries are local midnights (P0-9a, F04)', () => {
  const NOW = utc(2026, 7, 15, 10); // 12:00 local
  it('daily energy for 30D is requested in LOCAL month chunks and bucketed by local day', async () => {
    const calls: Call[] = [];
    const repo = new StatsRepository(new MemoryKV(), fakeClient(dailyRows, calls), () => NOW, ZRH);
    const r = await repo.getSeries(energyDesc, '30D');
    expect(calls.length).toBeGreaterThan(0);
    for (const c of calls) {
      expect(c.res).toBe('day');
      expect(startOfLocalMonth(c.a, ZRH)).toBe(c.a); // from = local midnight of the 1st
    }
    expect(r.series.bars).toBe(true);
    expect(r.series.t.length).toBeGreaterThanOrEqual(29);
    expect(r.series.t.every((t) => startOfLocalDay(t, ZRH) === t)).toBe(true); // a UTC floor would give 00:00Z
    expect(r.series.v.every((v) => v === 24)).toBe(true);
  });
  it('24H energy is requested hourly in local day chunks', async () => {
    const calls: Call[] = [];
    const repo = new StatsRepository(new MemoryKV(), fakeClient((a, b) => { const o: Sample[] = []; for (let t = Math.ceil(a / 3600) * 3600; t <= b; t += 3600) o.push({ t, v: 1 }); return o; }, calls), () => NOW, ZRH);
    const r = await repo.getSeries(energyDesc, '24H');
    for (const c of calls) { expect(c.res).toBe('hour'); expect(startOfLocalDay(c.a, ZRH)).toBe(c.a); }
    expect(r.series.v.reduce((a, v) => a + (v ?? 0), 0)).toBeGreaterThan(20);
  });
  it('finished chunks are cached forever (keyed by chunk, not by window); the current one is re-fetched', async () => {
    const calls: Call[] = [];
    let now = NOW;
    const repo = new StatsRepository(new MemoryKV(), fakeClient(dailyRows, calls), () => now, ZRH);
    await repo.getSeries(energyDesc, '1Y');
    const first = calls.length;
    expect(first).toBeGreaterThanOrEqual(12);
    await repo.getSeries(energyDesc, '1Y');
    expect(calls.length).toBe(first); // everything cached, even the current month within 2 minutes
    now += 600;
    await repo.getSeries(energyDesc, '1Y');
    expect(calls.length).toBe(first + 1); // only the current month again
    // a window that starts a day later reuses the finished months: no per-day cache growth (F37)
    now += 86400;
    const before = calls.length;
    await repo.getSeries(energyDesc, '1Y');
    expect(calls.length - before).toBeLessThanOrEqual(2);
  });
  it('raw V2 series always ask for every recorded point and never for hour/day aggregates (F38)', async () => {
    const calls: Call[] = [];
    const repo = new StatsRepository(new MemoryKV(), fakeClient(() => [], calls), () => NOW, ZRH);
    for (const range of ['24H', '7D', '30D', '1Y'] as const) await repo.getSeries(powerDesc, range);
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.every((c) => c.res === 'all')).toBe(true);
  });
  it('a V2 response is decoded as unix UTC (no zone applied)', () => {
    const d = decodeV2(encodeV2([{ t: utc(2026, 7, 14, 22), values: [24] }], 1), 1);
    expect(d.t[0]).toBe(startOfLocalDay(utc(2026, 7, 15, 5), ZRH));
  });
});

// ---------------------------------------------------------------- change-only model

describe('change-only recordings (P0-9b, F05)', () => {
  const v1 = (frequency: number): LoxControl => ({ uuidAction: 'u', name: 'T', type: 'InfoOnlyAnalog', statistic: { frequency, outputs: [{ id: 0, name: 'T', visuType: 0 }] } });
  it('classifies V1 frequencies and V2 modes', () => {
    const f1 = describeStatistics(v1(1))[0], f3 = describeStatistics(v1(3))[0], f10 = describeStatistics(v1(10))[0];
    expect([f1.changeOnly, f1.stepAfter]).toEqual([true, true]);
    expect([f3.changeOnly, f3.stepAfter]).toEqual([false, false]); // average per 5 minutes: continuous
    expect([f10.changeOnly, f10.stepAfter]).toEqual([true, false]); // interval: unchanged values are not written
    const mk = (mode: number) => describeStatistics({ ...meter, statisticV2: { groups: [{ id: '1', mode, dataPoints: [{ title: 'x', output: 'actual' }] }] } })[0];
    expect([mk(1).changeOnly, mk(1).stepAfter, mk(7).stepAfter, mk(8).stepAfter, mk(8).changeOnly]).toEqual([true, true, true, false, true]);
  });
  it('the gap threshold is at least 6 h for change-only series, interval x 3 otherwise', () => {
    expect(gapThresholdSec(describeStatistics(v1(1))[0])).toBe(6 * 3600);
    expect(gapThresholdSec(describeStatistics(v1(10))[0])).toBe(6 * 3600);
    expect(gapThresholdSec(describeStatistics(v1(3))[0])).toBe(900);
  });
  it('a stable temperature is one connected line, a real outage is a gap', () => {
    const s = (t: number[]): Series => ({ t, v: t.map(() => 21), step: true });
    expect(withGaps(s([0, 5 * 3600]), 6 * 3600).t).toEqual([0, 5 * 3600]);
    expect(withGaps(s([0, 7 * 3600]), 6 * 3600).v).toEqual([21, null, 21]);
  });
  it('holds the last value to now: with the live value, or the recorded one while it is recent', () => {
    const s: Series = { t: [0, 100], v: [20, 21] };
    expect(extendToNow(s, 4000, 22.5, 21600, true)).toMatchObject({ t: [0, 100, 4000], v: [20, 21, 22.5] });
    expect(extendToNow(s, 4000, undefined, 21600, true).v).toEqual([20, 21, 21]);
    expect(extendToNow(s, 90_000, undefined, 21600, true).t).toEqual([0, 100]); // too old: stays a gap
    expect(extendToNow(s, 4000, undefined, 21600, false).t).toEqual([0, 100]); // not change-only: no invention
    expect(extendToNow(s, 150, 30, 21600, true).t).toEqual([0, 100]); // the last point is less than a minute old
    expect(extendToNow(s, 200, 30, 21600, true).t).toEqual([0, 100, 200]);
    expect(extendToNow({ t: [], v: [] }, 10, 5, 100, true).t).toEqual([]);
  });
  it('getSeries marks change-driven series as step and extends them to the live value', async () => {
    const NOW = utc(2026, 7, 15, 10);
    const control: LoxControl = { uuidAction: 'c', name: 'T', type: 'InfoOnlyAnalog', states: { value: 'v' }, statistic: { frequency: 1, outputs: [{ id: 0, name: 'T', visuType: 0 }] } };
    const d = describeStatistics(control)[0];
    const kv = new MemoryKV();
    const repo = new StatsRepository(kv, { fetchV1Month: async () => ({ t: [NOW - 3 * 3600, NOW - 2 * 3600], values: [[20, 21]] }), fetchSamples: async () => [] } as unknown as MiniserverStatisticsClient, () => NOW, ZRH);
    const r = await repo.getSeries(d, '24H', 21.4);
    expect(r.series.step).toBe(true);
    expect(r.series.t[r.series.t.length - 1]).toBe(NOW);
    expect(r.series.v[r.series.v.length - 1]).toBe(21.4);
    expect(r.series.v).not.toContain(null); // 2 h gap < 6 h: connected
  });
});
