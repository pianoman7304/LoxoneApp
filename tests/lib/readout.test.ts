import { describe, expect, it } from 'vitest';
import { MemoryKV } from '../../src/app/kv';
import { StatsRepository } from '../../src/app/stats/repository';
import { chartSummary } from '../../src/lib/chart/chartData';
import { digitalWords, fmtSpan, formatReading, nowView, onTime, timeWeightedMean } from '../../src/lib/chart/readout';
import { extendToNow, type Series } from '@bramasole/core/loxone/rollup';
import { describeLocalSeries } from '@bramasole/core/loxone/statistics';
import type { LoxControl } from '@bramasole/core/loxone/structure';

const clock = (t: number) => `@${t}`;
const series: Series = { t: [100, 200, 300], v: [20, 21, 22] };

describe('one "now" per card (P0-2)', () => {
  it('a live value is "now" and the point time is not used', () => {
    const nv = nowView({ series, live: 21.4, isLive: true, format: '%.1f°', clock })!;
    expect(nv).toMatchObject({ value: '21.4°', stamp: 'now', live: true });
  });
  it('not live: the last point with ITS OWN time, never "now", never the live value', () => {
    const nv = nowView({ series, live: 21.4, isLive: false, format: '%.1f°', clock })!;
    expect(nv).toMatchObject({ value: '22.0°', stamp: '@300', live: false });
    expect(nowView({ series, isLive: true, format: '%.1f°', clock })!.stamp).toBe('@300'); // live but no value: also a point time
  });
  it('the summary sentence prints the same text as the header', () => {
    for (const isLive of [true, false]) {
      const nv = nowView({ series, live: 21.4, isLive, format: '%.1f°', clock })!;
      const text = chartSummary(series, 'Büro', '24H', '%.1f°', { now: nv }).text;
      expect(text).toContain(isLive ? `now ${nv.value}` : `latest ${nv.value} at ${nv.stamp}`);
    }
  });
  it('digital values read On/Off or Armed/Disarmed, never 1 or 0', () => {
    expect(formatReading(1, { digital: true })).toBe('On');
    expect(formatReading(0, { digital: true, words: digitalWords('Armed') })).toBe('Disarmed');
    const d: Series = { t: [0, 3600, 7200], v: [0, 1, 1], digital: true };
    const nv = nowView({ series: d, live: 1, isLive: true, digital: true, clock })!;
    expect(nv.value).toBe('On');
    expect(chartSummary(d, 'Licht', '24H', '%d', { now: nv }).text).toMatch(/now On, on for 60 min in 24H/);
    expect(chartSummary(d, 'Licht', '24H', '%d', { now: nv }).text).not.toMatch(/\b1 of\b|points on|\bnow 1\b/);
  });
});

describe('chart honesty part 3 (P1-1)', () => {
  it('while collecting there is no min, max or average', () => {
    const s: Series = { t: [100, 140], v: [18.6, 18.6] };
    const t = chartSummary(s, 'DU/WC', '24H', '%.1f°', { collecting: { since: '19:48' } }).text;
    expect(t).toBe('DU/WC: collecting since 19:48 · now 18.6°.');
    expect(t).not.toMatch(/min|max|average/);
  });
  it('the average is time-weighted: a value held for 9 of 10 hours counts 9 hours', () => {
    const s: Series = { t: [0, 100, 1000], v: [10, 20, 20] };
    // linear: (10+20)/2*100 + 20*900 over 1000 s
    expect(timeWeightedMean(s)).toBeCloseTo((1500 + 18000) / 1000, 6);
    const step: Series = { t: [0, 100, 1000], v: [10, 20, 20], step: true };
    expect(timeWeightedMean(step)).toBeCloseTo((1000 + 18000) / 1000, 6);
    // plain mean would be 16.67
    expect(timeWeightedMean(s)).not.toBeCloseTo(50 / 3, 1);
  });
  it('on-time and spans', () => {
    expect(onTime({ t: [0, 100, 300, 400], v: [1, 0, 1, 1], digital: true })).toEqual({ on: 100 + 100, covered: 400 });
    expect(fmtSpan(40)).toBe('40 s');
    expect(fmtSpan(3 * 3600 + 10 * 60)).toBe('3 h 10 min');
  });
  it('a bucketed series is never extended with the instantaneous live value (R4-04)', () => {
    const daily: Series = { t: [0, 86400], v: [20.4, 20.5], bucketed: true };
    expect(extendToNow(daily, 90_000, 21.2, 10, false)).toBe(daily);
    expect(extendToNow(daily, 90_000, 21.2, 10, true)).toBe(daily);
  });
  it('7D and 30D end with the running bucket, marked open, and the line never jumps to the live value', async () => {
    const NOW = 1_800_000_000 + 1800; // mid-hour and mid-day, so the running bucket has samples
    const c: LoxControl = { uuidAction: 'i1', name: 'Bad', type: 'IRoomControllerV2', states: { tempActual: 'a', tempTarget: 't' } };
    const [actual] = describeLocalSeries(c);
    const repo = new StatsRepository(new MemoryKV(), null, () => NOW);
    const samples = [];
    for (let t = NOW - 10 * 86400; t <= NOW - 600; t += 300) samples.push({ t, v: 20.4 });
    await repo.addRaw(actual.key, samples);
    for (const range of ['7D', '30D'] as const) {
      const r = await repo.getSeries(actual, range, 25.0);
      const last = r.series.v[r.series.v.length - 1];
      expect(last, range).toBeCloseTo(20.4, 5);
      expect(r.series.open, range).toBe(true);
      expect(r.series.v.filter((v) => v !== null && v > 21).length, range).toBe(0);
    }
  });
});
