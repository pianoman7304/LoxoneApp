import { describe, expect, it } from 'vitest';
import { isProductionMeter, kwhFormat, lastBucketOpen, selfSufficiency, sumSeries, sumSince } from '@bramasole/core/loxone/energy';

describe('energy (P1-4)', () => {
  it('classifies meters', () => {
    expect(isProductionMeter({ name: 'Photovoltaik' })).toBe(true);
    expect(isProductionMeter({ name: 'PV Süd' })).toBe(true);
    expect(isProductionMeter({ name: 'Stromzähler Haus' })).toBe(false);
  });
  it('partial periods: the open bucket counts and is "so far"', () => {
    expect(sumSince({ t: [0, 3600, 7200], v: [1, 2, null] }, 3600)).toBe(2);
    expect(sumSince({ t: [0, 3600, 7200], v: [1.25, 2.5, 0.5] }, 0)).toBe(4.25);
    expect(lastBucketOpen([0, 3600, 7200], 7200 + 1800)).toBe(true);
    expect(lastBucketOpen([0, 3600, 7200], 7200 + 3600)).toBe(false);
    expect(lastBucketOpen([0], 10)).toBe(false);
  });
  it('self-sufficiency is bucket-wise min(production, consumption) over consumption', () => {
    const c = { t: [0, 1, 2, 3], v: [2, 2, 2, 2] };
    const p = { t: [0, 1, 2, 3], v: [0, 1, 2, 10] };
    expect(selfSufficiency(c, p)).toBeCloseTo((0 + 1 + 2 + 2) / 8);
    expect(selfSufficiency({ t: [], v: [] }, p)).toBeNull();
    expect(selfSufficiency(c, { t: [], v: [] })).toBe(0);
    expect(sumSeries([{ t: [0, 1], v: [1, 2] }, { t: [1, 2], v: [3, null] }])).toEqual({ t: [0, 1], v: [1, 5] });
  });
  it('kWh keeps decimals', () => {
    expect(kwhFormat(1.7)).toBe('%.2f kWh');
    expect(kwhFormat(42)).toBe('%.1f kWh');
    expect(kwhFormat(18234)).toBe('%.0f kWh');
  });
});
