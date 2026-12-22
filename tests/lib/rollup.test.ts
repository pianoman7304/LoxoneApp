import { describe, expect, it } from 'vitest';
import { FIVE_MIN, HOUR, downsample, mergeSeries, rollup, rollupBuckets, samplesToSeries, withGaps, type Series } from '@bramasole/core/loxone/rollup';

describe('rollups', () => {
  const samples = [
    { t: 0, v: 10 }, { t: 60, v: 20 }, { t: 299, v: 30 }, // bucket 0
    { t: 300, v: 5 }, // bucket 300
    { t: 900, v: 1 }, { t: 1000, v: 3 }, // bucket 900
  ];
  it('computes min/max/avg/n/last per 5-minute bucket, sorted, skipping NaN', () => {
    const b = rollup([...samples, { t: 301, v: Number.NaN }].reverse(), FIVE_MIN);
    expect(b).toEqual([
      { t: 0, min: 10, max: 30, avg: 20, n: 3, last: 30 },
      { t: 300, min: 5, max: 5, avg: 5, n: 1, last: 5 },
      { t: 900, min: 1, max: 3, avg: 2, n: 2, last: 3 },
    ]);
  });
  it('rolls 5-minute buckets up to hourly exactly (n-weighted)', () => {
    const fine = rollup(samples, FIVE_MIN);
    const hourly = rollupBuckets(fine, HOUR);
    expect(hourly).toEqual(rollup(samples, HOUR));
    expect(hourly).toHaveLength(1);
    expect(hourly[0]).toMatchObject({ min: 1, max: 30, n: 6, last: 3 });
    expect(hourly[0].avg).toBeCloseTo((10 + 20 + 30 + 5 + 1 + 3) / 6);
  });
  it('handles empty input', () => {
    expect(rollup([], 300)).toEqual([]);
    expect(rollupBuckets([], 3600)).toEqual([]);
  });
});

describe('merging', () => {
  const ms = samplesToSeries([{ t: 0, v: 1 }, { t: 600, v: 2 }, { t: 1200, v: 3 }]);
  const local = samplesToSeries([{ t: 300, v: 99 }, { t: 1500, v: 4 }, { t: 1800, v: 5 }]);
  it('prefers primary within its range and appends later local samples', () => {
    const m = mergeSeries(ms, local, 100);
    expect(m.t).toEqual([0, 300, 600, 1200, 1500, 1800].filter((t) => t !== 300 || true));
    expect(m.v).toEqual([1, 99, 2, 3, 4, 5]); // 300 is > 100s away from any primary point so local fills the gap
    const strict = mergeSeries(ms, local, 1800);
    expect(strict.v).toEqual([1, 2, 3, 4, 5]);
  });
  it('returns the other series when one is empty', () => {
    expect(mergeSeries({ t: [], v: [] }, local)).toBe(local);
    expect(mergeSeries(ms, { t: [], v: [] })).toBe(ms);
  });
});

describe('gaps and downsampling', () => {
  it('inserts a null point after a gap wider than the threshold', () => {
    const s = withGaps(samplesToSeries([{ t: 0, v: 1 }, { t: 60, v: 2 }, { t: 10_000, v: 3 }]), 600);
    expect(s.t).toEqual([0, 60, 660, 10_000]);
    expect(s.v).toEqual([1, 2, null, 3]);
  });
  it('downsample keeps band extremes', () => {
    const n = 1000;
    const s: Series = { t: Array.from({ length: n }, (_, i) => i), v: Array.from({ length: n }, (_, i) => i % 10), };
    const d = downsample(s, 100);
    expect(d.t.length).toBeLessThanOrEqual(100);
    expect(Math.min(...d.min!.filter((x): x is number => x !== null))).toBe(0);
    expect(Math.max(...d.max!.filter((x): x is number => x !== null))).toBe(9);
  });
});
