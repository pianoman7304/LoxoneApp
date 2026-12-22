import { afterEach, describe, expect, it } from 'vitest';
import { MemoryKV } from '../src/app/kv';
import { StateStore } from '../src/app/stateStore';
import { SampleCollector } from '../src/app/stats/collector';
import { StatsRepository } from '../src/app/stats/repository';
import { StructureModel, describeLocalSeries, describeSeries } from '@bramasole/core/loxone';
import { buildFixture } from '../tools/mock-miniserver/fixture';

const fixture = buildFixture();
const model = new StructureModel(fixture.structure);

function setup(now = { t: 1_800_000_000 }) {
  const store = new StateStore();
  const repo = new StatsRepository(new MemoryKV(), null, () => now.t);
  const collector = new SampleCollector(repo, store, () => now.t);
  const push = (uuid: string, v: number | string) => { if (typeof v === 'number') store.pushValues([{ uuid, value: v }]); else store.pushTexts([{ uuid, iconUuid: '', text: v }]); store.flush(); };
  return { store, repo, collector, push, now };
}
let active: SampleCollector | null = null;
afterEach(() => { active?.stop(); active = null; });

describe('collector coverage: every chartable state of every control type (P0-8, F02)', () => {
  const byType = (t: string) => model.topLevelControls.filter((c) => c.type === t);
  const keysOf = (t: string) => byType(t).flatMap((c) => describeSeries(c).map((d) => d.localState));

  it('covers room controllers: actual, target and humidity', () => {
    expect(byType('IRoomControllerV2').length).toBeGreaterThan(5);
    for (const c of byType('IRoomControllerV2')) {
      const states = describeSeries(c).map((d) => d.localState);
      expect(states).toEqual(expect.arrayContaining(['tempActual', 'tempTarget', 'humidityActual']));
    }
  });
  it('covers window, blind, gate, dimmer, switch, light, motion and alarm lanes', () => {
    for (const [type, state] of [['Window', 'position'], ['Jalousie', 'position'], ['Gate', 'position'], ['Dimmer', 'position'], ['Switch', 'active'], ['LightControllerV2', 'activeMoods'], ['InfoOnlyDigital', 'active'], ['Alarm', 'armed']] as const) {
      expect(byType(type).length, type).toBeGreaterThan(0);
      for (const c of byType(type)) expect(describeSeries(c).map((d) => d.localState), `${type} ${c.name}`).toContain(state);
    }
    expect(keysOf('Pushbutton').filter(Boolean)).toEqual([]); // a pulse has no history
    expect(keysOf('TextState').filter(Boolean)).toEqual([]);
  });
  it('sensors with and without Miniserver statistics are both covered, without duplicating a state', () => {
    const lux = model.topLevelControls.find((c) => c.name === 'Helligkeit Terrasse')!;
    const withStats = model.topLevelControls.find((c) => c.name === 'Temperatur Küche')!;
    expect(describeStatistics_(lux)).toEqual([]); // no Miniserver statistic
    expect(describeSeries(lux)).toMatchObject([{ version: 0, localState: 'value', group: 'light' }]);
    const d = describeSeries(withStats);
    expect(d).toHaveLength(1);
    expect(d[0]).toMatchObject({ version: 1, localState: 'value' }); // one series, Miniserver + local merge under the same key
  });
  it('meters: power is sampled locally, the cumulative total is not', () => {
    const m = byType('Meter')[0];
    const d = describeSeries(m);
    expect(d.find((x) => x.output === 'actual')!.localState).toBe('actual');
    expect(d.find((x) => x.accumulated)!.localState).toBeUndefined();
  });
  it('local descriptors never repeat a covered state', () => {
    const m = byType('Meter')[0];
    expect(describeLocalSeries(m, new Set(['actual']))).toEqual([]);
  });
});

describe('SampleCollector records every watched series', () => {
  it('writes samples for all watched states after the initial table arrives', async () => {
    const { store, repo, collector, push } = setup();
    active = collector;
    collector.start(model);
    const watched = collector.watched();
    expect(watched.length).toBeGreaterThan(80);
    for (const s of fixture.states.values()) push(s.uuid, s.initial);
    await collector.flush();
    const missing: string[] = [];
    for (const w of watched) {
      const r = await repo.getLocal(w.key, 0, 2_000_000_000);
      if (r.series.t.length === 0) missing.push(w.key);
    }
    expect(missing).toEqual([]);
    expect(store.size).toBeGreaterThan(100);
  });

  it('records lane changes (digital) every time, deduplicated, and derives the light on/off lane from the moods', async () => {
    const { repo, collector, push, now } = setup();
    active = collector;
    collector.start(model);
    const light = model.topLevelControls.find((c) => c.name === 'Licht Küche')!;
    const moods = model.stateUuid(light, 'activeMoods')!;
    const key = `${light.uuidAction}:local:activeMoods`;
    push(moods, '[778]'); now.t += 5;
    push(moods, '[2]'); now.t += 5;
    push(moods, '[2]'); now.t += 5; // same value again: no new point
    push(moods, '[778]');
    await collector.flush();
    const r = await repo.getLocal(key, 0, 2_000_000_000);
    expect(r.series.v).toEqual([0, 1, 0]);
  });

  it('records the thermostat target (step) on every change and the actual temperature at most once a minute', async () => {
    const { repo, collector, push, now } = setup();
    active = collector;
    collector.start(model);
    const irc = model.topLevelControls.find((c) => c.name === 'Raumregler Küche')!;
    const act = model.stateUuid(irc, 'tempActual')!, tgt = model.stateUuid(irc, 'tempTarget')!;
    push(act, 20.0); push(tgt, 21); now.t += 10;
    push(act, 20.1); push(tgt, 21.5); now.t += 10; // actual throttled (<60 s), target recorded
    now.t += 60; push(act, 20.2);
    await collector.flush();
    const a = await repo.getLocal(`${irc.uuidAction}:local:tempActual`, 0, 2_000_000_000);
    const t = await repo.getLocal(`${irc.uuidAction}:local:tempTarget`, 0, 2_000_000_000);
    expect(a.series.v).toEqual([20.0, 20.2]);
    expect(t.series.v).toEqual([21, 21.5]);
  });

  it('scales fractional positions to percent', async () => {
    const { repo, collector, push } = setup();
    active = collector;
    collector.start(model);
    const w = model.topLevelControls.find((c) => c.type === 'Window')!;
    push(model.stateUuid(w, 'position')!, 0.25);
    await collector.flush();
    expect((await repo.getLocal(`${w.uuidAction}:local:position`, 0, 2_000_000_000)).series.v).toEqual([25]);
  });
});

function describeStatistics_(c: Parameters<typeof describeSeries>[0]) { return describeSeries(c).filter((d) => d.version !== 0); }
