import { describe, expect, it } from 'vitest';
import { MemoryKV } from '../../src/app/kv';
import { STORAGE_BUDGET_BYTES, StatsRepository, hourKeyOf } from '../../src/app/stats/repository';
import { rollupTimeWeighted, rollupWith } from '@bramasole/core/loxone/rollup';
import { describeLocalSeries, gapThresholdSec } from '@bramasole/core/loxone/statistics';
import { addLocalDays, startOfLocalDay } from '@bramasole/core/loxone/tz';
import type { LoxControl } from '@bramasole/core/loxone/structure';

const ZRH = 'Europe/Zurich';
const utc = (y: number, m: number, d: number, h = 0, mi = 0) => Date.UTC(y, m - 1, d, h, mi) / 1000;
const irc: LoxControl = { uuidAction: 'i1', name: 'Raumregler Bad', type: 'IRoomControllerV2', states: { tempActual: 'a', tempTarget: 't' } };
const [actual, target] = describeLocalSeries(irc);

describe('collector storage (P0-5, R2-03)', () => {
  it('raw samples go to append-only per-hour keys', async () => {
    const kv = new MemoryKV();
    const t0 = utc(2026, 7, 1, 10, 5);
    const repo = new StatsRepository(kv, null, () => t0 + 7200);
    await repo.addRaw('k', [{ t: t0, v: 1 }, { t: t0 + 60, v: 2 }, { t: t0 + 3600, v: 3 }]);
    expect(await kv.keys('raw|k|')).toEqual(['raw|k|2026070110', 'raw|k|2026070111']);
    expect(hourKeyOf(t0)).toBe('2026070110');
    await repo.addRaw('k', [{ t: t0 + 120, v: 9 }]);
    expect((await kv.get<{ v: number }[]>('raw|k|2026070110'))!.map((s) => s.v)).toEqual([1, 2, 9]);
    const r = await repo.getLocal('k', t0 - 1, t0 + 7200);
    expect(r.series.v).toEqual([1, 2, 9, 3]);
  });

  it('a flush rewrites a bounded amount: one hour key, not the whole history', async () => {
    const kv = new MemoryKV();
    let writes = 0, bytes = 0;
    const origSet = kv.set.bind(kv);
    kv.set = async (k, v) => { writes++; bytes = Math.max(bytes, JSON.stringify(v).length); return origSet(k, v); };
    const now = utc(2026, 7, 1, 10);
    const repo = new StatsRepository(kv, null, () => now);
    for (let i = 0; i < 100; i++) await repo.addRaw('k', [{ t: now - 3600 * 5 + i * 60, v: i }]);
    expect(bytes).toBeLessThan(2000);
    expect(writes).toBe(100);
  });

  it('compaction is deterministic: old hours fold into 5-minute buckets, legacy day keys are migrated', async () => {
    const kv = new MemoryKV();
    const now = utc(2026, 7, 10, 12);
    const repo = new StatsRepository(kv, null, () => now);
    const old = utc(2026, 7, 1, 10);
    await repo.addRaw('k', [{ t: old, v: 10 }, { t: old + 60, v: 20 }, { t: now - 60, v: 5 }]);
    await kv.set(`raw|k|${Math.floor(utc(2026, 6, 30) / 86400)}`, [{ t: utc(2026, 6, 30, 3), v: 7 }]); // legacy per-day key
    await repo.compact('k');
    await repo.compact('k'); // idempotent
    expect(await kv.keys('raw|k|')).toEqual([`raw|k|${hourKeyOf(now - 60)}`]);
    const all = await repo.getLocal('k', 0, now);
    expect(all.series.t.length).toBe(3);
    expect(all.series.v).toEqual([7, 15, 5]);
  });

  it('prunes series of removed controls and keeps the rest', async () => {
    const kv = new MemoryKV();
    const repo = new StatsRepository(kv, null, () => utc(2026, 7, 1, 10));
    await repo.addRaw('keep', [{ t: utc(2026, 7, 1, 9), v: 1 }]);
    await repo.addRaw('gone', [{ t: utc(2026, 7, 1, 9), v: 1 }]);
    await repo.markLocalStart('gone', utc(2026, 7, 1, 9));
    const removed = await repo.prune(new Set(['keep']));
    expect(removed).toEqual(['gone']);
    expect(await repo.seriesKeys()).toEqual(['keep']);
    expect(await kv.get('since|gone')).toBeUndefined();
  });

  it('above the storage budget, 5-minute buckets older than 90 days are folded into hourly ones', async () => {
    const kv = new MemoryKV();
    const now = utc(2026, 10, 1, 12);
    let usage = 1000;
    const repo = new StatsRepository(kv, null, () => now, ZRH, async () => usage);
    const d120 = Math.floor((now - 120 * 86400) / 86400), d30 = Math.floor((now - 30 * 86400) / 86400);
    await kv.set(`r5|k|${d120}`, [{ t: d120 * 86400 + 300, min: 1, max: 3, avg: 2, n: 1, last: 2 }, { t: d120 * 86400 + 600, min: 2, max: 4, avg: 3, n: 1, last: 3 }]);
    await kv.set(`r5|k|${d30}`, [{ t: d30 * 86400 + 300, min: 1, max: 1, avg: 1, n: 1, last: 1 }]);
    expect((await repo.maintain()).thinned).toBe(false);
    expect(await kv.keys('r1h|k|')).toEqual([]);
    usage = STORAGE_BUDGET_BYTES + 1;
    expect((await repo.maintain()).thinned).toBe(true);
    expect(await kv.keys('r5|k|')).toEqual([`r5|k|${d30}`]);
    expect((await kv.keys('r1h|k|')).length).toBe(1);
  });
});

describe('gaps for app pauses (P0-5e, R2-05)', () => {
  it('local analog series are not change-only; the gap is 3 x the heartbeat (15 min)', () => {
    expect(actual.changeOnly).toBe(false);
    expect(gapThresholdSec(actual)).toBe(900);
    expect(target.changeOnly).toBe(true);
    expect(gapThresholdSec(target)).toBe(3 * 1800);
  });
  it('a 5 h pause is a gap, not a held line', async () => {
    const now = utc(2026, 7, 1, 20);
    const repo = new StatsRepository(new MemoryKV(), null, () => now);
    await repo.addRaw(actual.key, [{ t: now - 7 * 3600, v: 20 }, { t: now - 7 * 3600 + 300, v: 20.1 }, { t: now - 600, v: 22 }, { t: now - 300, v: 22.2 }]);
    const r = await repo.getSeries(actual, '24H', 22.3);
    expect(r.series.v.includes(null)).toBe(true);
    const gapAt = r.series.v.indexOf(null);
    expect(r.series.t[gapAt]).toBeLessThan(now - 6 * 3600);
  });
});

describe('time-weighted rollups and local-midnight buckets (P0-5f)', () => {
  it('a value that stood for 10 h outweighs one that stood for 1 h', () => {
    const t0 = utc(2026, 7, 1, 0);
    const win = { startOf: (t: number) => Math.floor(t / 86400) * 86400, next: (b: number) => b + 86400, maxHoldSec: 12 * 3600, endAt: t0 + 86400 };
    const b = rollupTimeWeighted([{ t: t0, v: 10 }, { t: t0 + 10 * 3600, v: 20 }], win);
    // 10 h of 10, then 20 held for the 12 h cap (hold limited to maxHold): (10*10 + 20*12) / 22
    expect(b[0].avg).toBeCloseTo((10 * 10 + 20 * 12) / 22, 5);
    expect(b[0].min).toBe(10);
    expect(b[0].max).toBe(20);
    // the plain mean would have been 15
    expect(rollupWith([{ t: t0, v: 10 }, { t: t0 + 10 * 3600, v: 20 }], win)[0].avg).toBe(15);
  });
  it('a value is carried into the next bucket until it changes', () => {
    const t0 = utc(2026, 7, 1, 0);
    const win = { startOf: (t: number) => Math.floor(t / 86400) * 86400, next: (b: number) => b + 86400, maxHoldSec: 3 * 86400, endAt: t0 + 3 * 86400 };
    const b = rollupTimeWeighted([{ t: t0 + 20 * 3600, v: 5 }, { t: t0 + 86400 + 6 * 3600, v: 9 }], win);
    expect(b.map((x) => x.t)).toEqual([t0, t0 + 86400, t0 + 2 * 86400]);
    expect(b[1].avg).toBeCloseTo((5 * 6 + 9 * 18) / 24, 5);
    expect(b[1].min).toBe(5);
  });
  it('1Y daily buckets start at LOCAL midnight (Zurich, incl. a 25 h day)', async () => {
    const now = utc(2026, 11, 10, 12);
    const repo = new StatsRepository(new MemoryKV(), null, () => now, ZRH);
    const samples = [];
    for (let t = utc(2026, 10, 20, 0); t < now; t += 3600) samples.push({ t, v: 20 });
    await repo.addRaw(actual.key, samples);
    const r = await repo.getSeries(actual, '1Y', 20);
    const days = r.series.t.filter((_, i) => r.series.v[i] !== null);
    for (const t of days.slice(0, -1)) expect(t, new Date(t * 1000).toISOString()).toBe(startOfLocalDay(t, ZRH));
    const oct25 = startOfLocalDay(utc(2026, 10, 25, 12), ZRH);
    expect(days).toContain(oct25);
    expect(addLocalDays(oct25, 1, ZRH) - oct25).toBe(25 * 3600);
  });
});
