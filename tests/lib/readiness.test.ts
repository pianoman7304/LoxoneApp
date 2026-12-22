import { describe, expect, it } from 'vitest';
import { describeControl, isKnown, type StateReader } from '@bramasole/core/loxone/controls';
import { computeOverlay } from '@bramasole/core/house/overlay';
import { roomSummary } from '@bramasole/core/loxone/summary';
import { StructureModel, type LoxStructure } from '@bramasole/core/loxone/structure';
import type { LoxControl } from '@bramasole/core/loxone/structure';

/** a reader over a plain map; states that are not in the map have no value yet (P0-1) */
function reader(values: Record<string, number | string>): StateReader {
  const get = (c: LoxControl, n: string) => values[`${c.uuidAction}.${n}`];
  return {
    has: (c, n) => get(c, n) !== undefined,
    num: (c, n) => { const v = get(c, n); return v === undefined || v === '' ? undefined : Number(v); },
    text: (c, n) => { const v = get(c, n); return v === undefined ? undefined : String(v); },
  };
}
const light: LoxControl = { uuidAction: 'L1', name: 'Licht Wohnen', type: 'LightControllerV2', room: 'R1', states: { activeMoods: 'a', moodList: 'm' } };
const blind: LoxControl = { uuidAction: 'B1', name: 'Jalousie', type: 'Jalousie', room: 'R1', states: { position: 'p', up: 'u', down: 'd' } };
const win: LoxControl = { uuidAction: 'W1', name: 'Fenster', type: 'Window', room: 'R1', states: { position: 'p' } };
const alarm: LoxControl = { uuidAction: 'A1', name: 'Alarm', type: 'Alarm', states: { armed: 'a', level: 'l' } };
const tstat: LoxControl = { uuidAction: 'T1', name: 'Raumregler', type: 'IRoomControllerV2', states: { tempActual: 'a', tempTarget: 't' } };

describe('per-control readiness (P0-1)', () => {
  it('a control without its primary state shows "–" and claims nothing', () => {
    const none = reader({});
    for (const c of [light, blind, win, alarm, tstat]) {
      const s = describeControl(c, none);
      expect(s.known, c.type).toBe(false);
      expect(s.primary, c.type).toBe('–');
      expect(s.tap, c.type).toBeNull();
      expect(s.active, c.type).toBe(false);
      expect(s.secondary, c.type).toBeUndefined();
    }
  });
  it('the primary state decides, not another state of the control', () => {
    // moodList has arrived but activeMoods has not: still unknown
    const r = reader({ 'L1.moodList': '[{"id":1,"name":"Hell"}]' });
    expect(isKnown(light, r)).toBe(false);
    expect(describeControl(light, r).primary).toBe('–');
    // activeMoods = "[]" is a real value: "Off"
    const r2 = reader({ 'L1.activeMoods': '[]' });
    expect(isKnown(light, r2)).toBe(true);
    expect(describeControl(light, r2).primary).toBe('Off');
    // a blind is known by `position`, not by `up`/`down`
    expect(isKnown(blind, reader({ 'B1.up': 0 }))).toBe(false);
    expect(describeControl(blind, reader({ 'B1.position': 0 })).primary).toBe('Open');
    expect(describeControl(alarm, reader({ 'A1.armed': 0 })).primary).toBe('Disarmed');
    expect(describeControl(win, reader({ 'W1.position': 0 })).primary).toBe('Closed');
  });
  it('a reader without `has`, or a type with no primary state, counts as known', () => {
    expect(isKnown(light, { num: () => undefined, text: () => undefined })).toBe(true);
    expect(isKnown({ uuidAction: 'X', name: 'x', type: 'Intercom', states: {} }, reader({}))).toBe(true);
  });

  const structure = {
    msInfo: { projectName: 'T' }, rooms: { R1: { uuid: 'R1', name: 'Wohnen' } }, cats: {},
    controls: { L1: light, B1: blind, W1: win },
  } as unknown as LoxStructure;
  const model = new StructureModel(structure);
  const base = { structure: model, modelRooms: [{ id: 'm1', displayName: 'Wohnen' }], mapping: new Map([['m1', { uuid: 'R1', name: 'Wohnen' }]]) };

  it('the house overlay says "waiting for data" per room instead of "all lights off" / "blinds 0 %" / "all windows closed"', () => {
    for (const mode of ['lights', 'shading', 'security'] as const) {
      const o = computeOverlay({ ...base, read: reader({}), mode }).m1;
      expect(o.aria, mode).toMatch(/waiting for data/);
      expect(o.badge, mode).toBeNull();
      expect(o.tint, mode).toBeNull();
    }
    const known = computeOverlay({ ...base, read: reader({ 'L1.activeMoods': '[1]', 'B1.position': 0.5, 'W1.position': 0 }), mode: 'lights' }).m1;
    expect(known.aria).toMatch(/1 of 1 light on/);
  });
  it('the room summary does not count lights whose state is unknown', () => {
    const s = roomSummary(model, 'R1', reader({}));
    expect(s.lightsKnown).toBe(false);
    expect(s.lightsOn).toBe(0);
    expect(roomSummary(model, 'R1', reader({ 'L1.activeMoods': '[1]' })).lightsKnown).toBe(true);
  });
});
