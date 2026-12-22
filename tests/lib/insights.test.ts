import { describe, expect, it } from 'vitest';
import { COMPARE_MAX, activityRooms, energyItems, isEmptySeries, roomItems, seriesExtent, sharedExtent } from '@bramasole/core/loxone/insights';
import { StructureModel } from '@bramasole/core/loxone';
import { buildFixture } from '../../tools/mock-miniserver/fixture';

const model = new StructureModel(buildFixture().structure);

describe('Insights IA v2 (P1-1, R2-02)', () => {
  it('one card per room per quantity: the room sensor, never the controller as well, never a setpoint card', () => {
    const t = roomItems(model, 'temperature');
    const rooms = t.map((i) => i.title);
    expect(new Set(rooms).size).toBe(rooms.length); // no room twice
    expect(t.every((i) => i.desc.role !== 'target')).toBe(true);
    const bad = t.find((i) => i.title === 'Bad');
    expect(bad).toBeTruthy();
    // the sensor (InfoOnlyAnalog) is preferred over the controller's actual value; the controller's setpoint is the overlay
    expect(bad!.desc.key).toContain(':v1:');
    expect(bad!.target?.localState).toBe('tempTarget');
    expect(t.length).toBeLessThan(model.rooms.length + 1);
  });
  it('rooms with only a controller use its actual value and its own setpoint', () => {
    const t = roomItems(model, 'temperature');
    const onlyIrc = t.filter((i) => i.desc.localState === 'tempActual');
    for (const i of onlyIrc) expect(i.target?.localState).toBe('tempTarget');
  });
  it('humidity, CO2 and light follow the same rule', () => {
    for (const g of ['humidity', 'co2', 'light'] as const) {
      const items = roomItems(model, g);
      const rooms = items.map((i) => i.roomUuid ?? i.id);
      expect(new Set(rooms).size).toBe(rooms.length);
      expect(items.length, g).toBeGreaterThan(0);
    }
  });
  it('titles are trimmed room names without level prefixes', () => {
    const titles = roomItems(model, 'temperature').map((i) => i.title);
    expect(titles).toContain('Wohnen');
    expect(titles.some((t) => /^(EG|OG|UG)\s/.test(t) || t !== t.trim())).toBe(false);
  });
  it('activity is one timeline per room with a lane per series', () => {
    const a = activityRooms(model);
    expect(a.length).toBeGreaterThan(3);
    expect(a.length).toBeLessThan(model.rooms.length + 2);
    expect(a.every((r) => r.lanes.length > 0)).toBe(true);
    const k = a.find((r) => r.title === 'Küche')!;
    expect(k.lanes.map((l) => l.label).join('|')).toMatch(/Licht Küche/);
  });
  it('energy keeps one card per series', () => { expect(energyItems(model).length).toBeGreaterThan(1); });
});

describe('shared Y axis and compare helpers', () => {
  it('the shared extent is the union of the cards with a margin', () => {
    const e = sharedExtent([[18, 22], [20, 25], [Number.NaN, Number.NaN]])!;
    expect(e[0]).toBeLessThan(18);
    expect(e[1]).toBeGreaterThan(25);
    expect(sharedExtent([])).toBeNull();
  });
  it('series extent includes the min/max band; empty series are detected', () => {
    expect(seriesExtent({ v: [20, 21], min: [19, 20], max: [22, 23] })).toEqual([19, 23]);
    expect(seriesExtent({ v: [null] })).toBeNull();
    expect(isEmptySeries({ v: [null, null] })).toBe(true);
    expect(isEmptySeries({ v: [null, 3] })).toBe(false);
    expect(COMPARE_MAX).toBe(4);
  });
});
