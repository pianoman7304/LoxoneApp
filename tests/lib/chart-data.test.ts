import { describe, expect, it } from 'vitest';
import { MemoryKV } from '../../src/app/kv';
import { StatsRepository } from '../../src/app/stats/repository';
import { buildChartData, chartSummary, isolatedPoints, lastPointLabel, xRangeOf, yIncrs, yRangeOf, yTickLabels } from '../../src/lib/chart/chartData';
import { describeLocalSeries } from '@bramasole/core/loxone/statistics';
import type { LoxControl } from '@bramasole/core/loxone/structure';

const NOW = 1_800_000_000;
const irc: LoxControl = { uuidAction: 'i1', name: 'Raumregler Bad', type: 'IRoomControllerV2', states: { tempActual: 'a', tempTarget: 't', humidityActual: 'h' } };
const [actual] = describeLocalSeries(irc);

describe('chart x range (P0-1, R2-01)', () => {
  it('getSeries returns the requested window even for a single sample', async () => {
    const repo = new StatsRepository(new MemoryKV(), null, () => NOW);
    await repo.addRaw(actual.key, [{ t: NOW - 100, v: 21 }]);
    for (const [range, sec] of [['1H', 3600], ['24H', 86400], ['7D', 7 * 86400], ['30D', 30 * 86400], ['1Y', 365 * 86400]] as const) {
      const r = await repo.getSeries(actual, range, 21.5);
      expect(r.to - r.from, range).toBe(sec);
      expect(r.to).toBe(NOW);
    }
    const r = await repo.getSeries(actual, '24H', 21.5);
    expect(r.sampleCount).toBe(1);
    expect(r.source).toBe('local');
  });
  it('the chart x scale is exactly [from, to], never derived from the data', () => {
    expect(xRangeOf({ from: NOW - 86400, to: NOW })).toEqual([NOW - 86400, NOW]);
    expect(xRangeOf({ from: 0, to: 100 }, true, 20)).toEqual([-10, 110]);
  });
  it('lone samples get a dot', () => {
    expect(isolatedPoints([null, 5, null, 1, 2, null, 7])).toEqual([1, 6]);
    expect(isolatedPoints([5])).toEqual([0]);
    expect(isolatedPoints([1, 2, 3])).toEqual([]);
  });
});

describe('chart y axis (P1-2a)', () => {
  it('a constant series gets a span of two display steps', () => {
    const [lo, hi] = yRangeOf(0, 0, 0);
    expect(hi - lo).toBeGreaterThanOrEqual(2);
    const [l1, h1] = yRangeOf(21, 21, 1);
    expect(h1 - l1).toBeGreaterThanOrEqual(0.2);
  });
  it('fixed ranges for lanes and percent', () => {
    expect(yRangeOf(3, 7, 0, { fixed: [0, 100] })).toEqual([0, 100]);
    expect(yRangeOf(0, 1, 0, { digital: true })[0]).toBeLessThan(0);
  });
  it('ticks never go finer than the display precision and never print -0 or repeat', () => {
    expect(Math.min(...yIncrs(0))).toBe(1);
    expect(Math.min(...yIncrs(1))).toBeCloseTo(0.1);
    expect(yTickLabels([-0.0001, 0, 0.2, 0.2, 1], 0)).toEqual(['0', '', '', '', '1']);
    expect(yTickLabels([-0.04, 0.5], 1)).toEqual(['0.0', '0.5']);
    expect(yTickLabels([0, 0.5, 1], 0, true)).toEqual(['Off', '', 'On']);
  });
});

describe('overlay alignment and labels', () => {
  it('a setpoint overlay is held on the measurement time stamps and the primary keeps its gaps', () => {
    const primary = { t: [0, 60, 120, 180], v: [20, 20.5, null, 21] as (number | null)[] };
    const target = { t: [0], v: [21] as (number | null)[] };
    const m = buildChartData([
      { series: primary, label: 'a', color: 'chart-1', gapSec: 900 },
      { series: target, label: 't', color: 'chart-2', dashed: true, hold: true, gapSec: 900 },
    ]);
    expect(m.data[0]).toEqual([0, 60, 120, 180]);
    expect(m.data[1]).toEqual([20, 20.5, null, 21]);
    expect(m.data[2]).toEqual([21, 21, 21, 21]);
  });
  it('"now" instead of "latest"', () => {
    expect(lastPointLabel(NOW - 30, NOW, () => '10:00')).toBe('now');
    expect(lastPointLabel(NOW - 7200, NOW, () => '10:00')).toBe('10:00');
  });
  it('summary names now, min, max and average', () => {
    const s = chartSummary({ t: [1, 2, 3], v: [20, 22, 21] }, 'Küche', '24H', '%.1f°');
    expect(s.text).toContain('now 21.0°');
    expect(s.text).toContain('min 20.0°');
    expect(s.text).toContain('max 22.0°');
  });
});

import { collectingThresholdSec, coverageSec, isCollecting, lastValueIndex, markedPoints } from '../../src/lib/chart/chartData';
describe('collecting is judged by time covered (P0-4a)', () => {
  const day = { from: 0, to: 86400 };
  it('two samples 40 s apart are still "collecting"; hours of data are not', () => {
    expect(isCollecting('local', { t: [1000, 1040], v: [20, 20.1] }, day)).toBe(true);
    expect(isCollecting('local', { t: [1000], v: [20] }, day)).toBe(true);
    expect(isCollecting('local', { t: [1000, 1000 + 3 * 3600], v: [20, 21] }, day)).toBe(false);
    expect(isCollecting('miniserver', { t: [1000, 1040], v: [20, 20.1] }, day)).toBe(false); // Miniserver statistics are never "collecting"
    expect(isCollecting('both', { t: [1000], v: [20] }, day)).toBe(false);
  });
  it('threshold is 2 % of the window, at least 10 minutes', () => {
    expect(collectingThresholdSec(day)).toBe(1728);
    expect(collectingThresholdSec({ from: 0, to: 3600 })).toBe(600);
    expect(collectingThresholdSec({ from: 0, to: 365 * 86400 })).toBeCloseTo(0.02 * 365 * 86400);
  });
  it('coverage ignores leading and trailing gaps', () => {
    expect(coverageSec({ t: [1, 2, 3, 4], v: [null, 5, 6, null] })).toBe(1);
    expect(coverageSec({ t: [], v: [] })).toBe(0);
  });
  it('the last point always gets a dot, plus lone samples', () => {
    expect(markedPoints([1, 2, 3])).toEqual([2]);
    expect(markedPoints([1, null, 3, null, 5, 6])).toEqual([0, 2, 5]);
    expect(markedPoints([null, null])).toEqual([]);
    expect(lastValueIndex([1, null, 3, null])).toBe(2);
  });
});
