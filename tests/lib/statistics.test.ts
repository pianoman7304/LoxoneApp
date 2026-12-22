import { describe, expect, it } from 'vitest';
import { LOX_EPOCH } from '@bramasole/core/loxone/auth';
import { MiniserverStatisticsClient, decodeV1, decodeV2, describeStatistics, encodeV1, encodeV2, monthsBetween, pickResolution, toSamples, v1LocalToUnix } from '@bramasole/core/loxone/statistics';
import type { LoxControl } from '@bramasole/core/loxone/structure';

function rawV1(records: { ts: number; vals: number[] }[]): Uint8Array {
  const n = records[0].vals.length;
  const b = new Uint8Array(records.length * (4 + 8 * n));
  const v = new DataView(b.buffer);
  records.forEach((r, i) => { v.setUint32(i * (4 + 8 * n), r.ts, true); r.vals.forEach((x, k) => v.setFloat64(i * (4 + 8 * n) + 4 + 8 * k, x, true)); });
  return b;
}

describe('statistics V1 decoding (seconds since 2009, Miniserver local time)', () => {
  it('decodes records with several outputs', () => {
    const d = decodeV1(rawV1([{ ts: 100, vals: [1.5, 2.5] }, { ts: 400, vals: [3.5, 4.5] }]), 2, 0);
    expect(d.t).toEqual([100 + LOX_EPOCH, 400 + LOX_EPOCH]);
    expect(d.values).toEqual([[1.5, 3.5], [2.5, 4.5]]);
  });
  it('applies the Miniserver UTC offset (local time -> real unix)', () => {
    // 2026-07-01 12:00 local in UTC+2 is 10:00 UTC
    const localSecs = Date.UTC(2026, 6, 1, 12, 0, 0) / 1000;
    expect(v1LocalToUnix(localSecs - LOX_EPOCH, 120)).toBe(Date.UTC(2026, 6, 1, 10, 0, 0) / 1000);
    expect(v1LocalToUnix(localSecs - LOX_EPOCH, -300)).toBe(Date.UTC(2026, 6, 1, 17, 0, 0) / 1000);
  });
  it('without an explicit offset uses the client zone for the wall-clock time', () => {
    const localSecs = Date.UTC(2026, 0, 15, 8, 30, 0) / 1000; // 08:30 wall clock
    const unix = v1LocalToUnix(localSecs - LOX_EPOCH);
    expect(new Date(unix * 1000).getHours()).toBe(8);
    expect(new Date(unix * 1000).getMinutes()).toBe(30);
  });
  it('ignores a truncated trailing record', () => {
    const raw = rawV1([{ ts: 1, vals: [1] }, { ts: 2, vals: [2] }]);
    expect(decodeV1(raw.subarray(0, raw.length - 3), 1, 0).t).toHaveLength(1);
  });
  it('encode/decode round-trip', () => {
    const recs = [{ t: 1_760_000_000, values: [20.1, 55] }, { t: 1_760_000_300, values: [20.2, 54] }];
    const d = decodeV1(encodeV1(recs, 2, 120), 2, 120);
    expect(d.t).toEqual(recs.map((r) => r.t));
    expect(d.values[1]).toEqual([55, 54]);
  });
});

describe('statistics V2 decoding (Unix UTC)', () => {
  it('decodes uint32 unix + float64', () => {
    const recs = [{ t: 1_661_983_200, values: [0] }, { t: 1_661_986_800, values: [6.5] }];
    const d = decodeV2(encodeV2(recs, 1), 1);
    expect(d.t).toEqual([1_661_983_200, 1_661_986_800]);
    expect(toSamples(d)).toEqual([{ t: 1_661_983_200, v: 0 }, { t: 1_661_986_800, v: 6.5 }]);
  });
  it('V1 and V2 epochs differ by exactly LOX_EPOCH (+ zone)', () => {
    const t = 1_760_000_000;
    const v1 = decodeV1(encodeV1([{ t, values: [1] }], 1, 0), 1, 0);
    const v2 = decodeV2(encodeV2([{ t, values: [1] }], 1), 1);
    expect(v1.t[0]).toBe(v2.t[0]);
  });
});

describe('helpers', () => {
  it('lists the months in a range', () => {
    const f = (y: number, m: number, d = 1) => Math.floor(new Date(y, m - 1, d).getTime() / 1000);
    expect(monthsBetween(f(2026, 11, 20), f(2027, 2, 3))).toEqual(['202611', '202612', '202701', '202702']);
    expect(monthsBetween(f(2026, 5, 1), f(2026, 5, 31))).toEqual(['202605']);
  });
  it('picks a resolution by span', () => {
    expect(pickResolution(86400)).toBe('all');
    expect(pickResolution(30 * 86400)).toBe('hour');
    expect(pickResolution(365 * 86400)).toBe('day');
  });
  it('describes V1 and V2 statistics of a control', () => {
    const v1: LoxControl = { uuidAction: 'a', name: 'Temp', type: 'InfoOnlyAnalog', statistic: { frequency: 3, outputs: [{ id: 0, name: 'T', format: '%.1f°', visuType: 0 }] } };
    const v2: LoxControl = { uuidAction: 'b', name: 'M', type: 'Meter', statisticV2: { groups: [{ id: '1', mode: 8, dataPoints: [{ title: 'P', output: 'actual' }] }, { id: '2', mode: 11, accumulated: true, dataPoints: [{ title: 'E', output: 'total' }] }] } };
    expect(describeStatistics(v1)).toMatchObject([{ version: 1, outputIndex: 0, outputCount: 1, intervalSec: 900 }]);
    const d2 = describeStatistics(v2);
    expect(d2).toMatchObject([{ version: 2, groupId: '1', output: 'actual', accumulated: false }, { version: 2, groupId: '2', output: 'total', accumulated: true }]);
  });
  it('downloads strictly one request at a time', async () => {
    let inFlight = 0, maxInFlight = 0;
    const io = {
      async requestFile(): Promise<Uint8Array> {
        inFlight++; maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((r) => setTimeout(r, 10));
        inFlight--;
        return encodeV2([{ t: 1, values: [1] }], 1);
      },
    };
    const c = new MiniserverStatisticsClient(io);
    await Promise.all([c.fetchV2('u', 'raw', 0, 1, 'all', '1'), c.fetchV2('u', 'raw', 0, 1, 'all', '1'), c.fetchV2('u', 'diff', 0, 1, 'day', '2', 'total')]);
    expect(maxInFlight).toBe(1);
  });
});
