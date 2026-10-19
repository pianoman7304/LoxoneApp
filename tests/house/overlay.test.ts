import { describe, expect, it } from 'vitest';
import { absoluteBand, computeOverlay, legendFor, needsMappingOnboarding, summaryLine, type HouseMode } from '../../src/lib/house/overlay';
import type { StateReader } from '../../src/lib/loxone/controls';
import { StructureModel, type LoxControl } from '../../src/lib/loxone/structure';

const room = (uuid: string, name: string) => ({ uuid, name });
const ctl = (uuid: string, name: string, type: string, roomId: string, states: Record<string, string> = {}, extra: Partial<LoxControl> = {}): LoxControl =>
  ({ uuidAction: uuid, name, type, room: roomId, cat: type === 'LightControllerV2' ? 'cl' : undefined, states, ...extra });

const structure = new StructureModel({
  lastModified: 'x',
  rooms: { w: room('w', 'Wohnen'), k: room('k', 'Küche'), e: room('e', 'Eltern'), t: room('t', 'Terrasse'), b: room('b', 'Bad') },
  cats: { cl: { uuid: 'cl', name: 'Licht', type: 'lights' } },
  controls: Object.fromEntries([
    ctl('l1', 'Licht Wohnen', 'LightControllerV2', 'w', { activeMoods: 'l1.m' }),
    ctl('l2', 'Stehlampe', 'Dimmer', 'w', { position: 'l2.p' }, { cat: 'cl' }),
    ctl('l3', 'Leselicht', 'Dimmer', 'w', { position: 'l3.p' }, { cat: 'cl' }),
    ctl('l4', 'Licht Küche', 'LightControllerV2', 'k', { activeMoods: 'l4.m' }),
    ctl('i1', 'Raumregler Eltern', 'IRoomControllerV2', 'e', { tempActual: 'i1.a', tempTarget: 'i1.t', prepareState: 'i1.p', openWindow: 'i1.w', comfortTemperature: 'i1.c' }, { details: { format: '%.1f°' } }),
    ctl('s1', 'Temperatur Küche', 'InfoOnlyAnalog', 'k', { value: 's1.v' }, { details: { format: '%.1f°' } }),
    ctl('b1', 'Beschattung Wohnen', 'Jalousie', 'w', { position: 'b1.p', up: 'b1.u', down: 'b1.d', autoActive: 'b1.a' }),
    ctl('b2', 'Beschattung Wohnen 2', 'Jalousie', 'w', { position: 'b2.p', up: 'b2.u', down: 'b2.d', autoActive: 'b2.a' }),
    ctl('f1', 'Fenster Küche', 'Window', 'k', { position: 'f1.p' }),
    ctl('f2', 'Fenster Eltern', 'Window', 'e', { position: 'f2.p' }),
    ctl('a1', 'Alarmanlage', 'Alarm', 'b', { armed: 'a1.armed', level: 'a1.l' }),
    ctl('g1', 'Gartentor', 'Gate', 't', { position: 'g1.p' }),
    ctl('m1', 'Bewegung Bad', 'InfoOnlyDigital', 'b', { active: 'm1.a' }),
  ].map((c) => [c.uuidAction, c])),
});

const modelRooms = ['wohnen', 'kueche', 'eltern', 'terrasse', 'bad', 'keller'].map((s) => ({ id: `Room_X_${s}`, displayName: s[0].toUpperCase() + s.slice(1) }));
const mapping = new Map([['Room_X_wohnen', { uuid: 'w', name: 'Wohnen' }], ['Room_X_kueche', { uuid: 'k', name: 'Küche' }], ['Room_X_eltern', { uuid: 'e', name: 'Eltern' }], ['Room_X_terrasse', { uuid: 't', name: 'Terrasse' }], ['Room_X_bad', { uuid: 'b', name: 'Bad' }]]);

function overlays(mode: HouseMode, values: Record<string, number | string>) {
  const read: StateReader = { num: (c, n) => { const u = structure.stateUuid(c, n); const v = u === undefined ? undefined : values[u]; return v === undefined ? undefined : Number(v); }, text: (c, n) => { const u = structure.stateUuid(c, n); const v = u === undefined ? undefined : values[u]; return v === undefined ? undefined : String(v); } };
  return computeOverlay({ structure, read, modelRooms, mapping, mode });
}
const W = 'Room_X_wohnen', K = 'Room_X_kueche', E = 'Room_X_eltern', T = 'Room_X_terrasse', B = 'Room_X_bad', U = 'Room_X_keller';

describe('overlay: lights', () => {
  it('counts lights on, mixed', () => {
    const o = overlays('lights', { 'l1.m': '[2]', 'l2.p': 0, 'l3.p': 40 });
    expect(o[W]).toMatchObject({ tint: 'on', mapped: true, badge: { icon: 'bulb', text: '2' }, aria: 'Wohnen, 2 of 3 lights on' });
    expect(o[W].intensity).toBeCloseTo(0.15 + 0.35 * (2 / 3));
  });
  it('shows nothing when all are off and says so', () => {
    const o = overlays('lights', { 'l4.m': '[778]' });
    expect(o[K]).toMatchObject({ tint: null, badge: null, aria: 'Küche, all light off' });
  });
  it('a room without lights, and an unmapped room', () => {
    const o = overlays('lights', {});
    expect(o[E].aria).toBe('Eltern, no lights');
    expect(o[U]).toMatchObject({ mapped: false, tint: null, badge: null, aria: 'Keller, not linked to a Loxone room' });
  });
  it('full intensity grows with the share of lights on', () => {
    const all = overlays('lights', { 'l1.m': '[1]', 'l2.p': 10, 'l3.p': 10 });
    expect(all[W].intensity).toBeCloseTo(0.5);
    expect(all[W].aria).toBe('Wohnen, 3 of 3 lights on');
  });
});

describe('overlay: climate', () => {
  it('IRC colder than target is blue-ish "cold", with the flame while heating up', () => {
    const o = overlays('climate', { 'i1.a': 20.2, 'i1.t': 21.5, 'i1.p': 1 });
    expect(o[E].tint).toBe('cold');
    expect(o[E].badge).toMatchObject({ icon: 'flame', text: '20.2°', tone: 'cold' });
    expect(o[E].aria).toBe('Eltern, 20.2 degrees, target 21.5, heating');
    expect(o[E].intensity).toBeGreaterThan(0.5);
  });
  it('warmer than target is orange, on target is neutral, cooling shows the snowflake', () => {
    expect(overlays('climate', { 'i1.a': 23, 'i1.t': 21.5 })[E].tint).toBe('warm');
    expect(overlays('climate', { 'i1.a': 21.6, 'i1.t': 21.5 })[E].tint).toBe('neutral');
    expect(overlays('climate', { 'i1.a': 23, 'i1.t': 21.5, 'i1.p': -1 })[E].badge?.icon).toBe('snow');
  });
  it('open window is spoken', () => {
    expect(overlays('climate', { 'i1.a': 20, 'i1.t': 20, 'i1.w': 1 })[E].aria).toContain('window open');
  });
  it('without a controller the absolute bands of the sensor apply, never red/green', () => {
    const o = overlays('climate', { 's1.v': 21.4 });
    expect(o[K]).toMatchObject({ tint: 'band-3', badge: { text: '21.4°' }, aria: 'Küche, 21.4 degrees' });
    expect([17, 19, 21, 24, 26].map(absoluteBand)).toEqual(['band-1', 'band-2', 'band-3', 'band-4', 'band-5']);
    expect(overlays('climate', {})[W].aria).toBe('Wohnen, no temperature');
  });
});

describe('overlay: shading', () => {
  it('averages the closed percentage, marks automatic and a moving blind', () => {
    const o = overlays('shading', { 'b1.p': 0.8, 'b2.p': 0.4, 'b1.a': 1, 'b2.a': 0, 'b1.u': 0, 'b1.d': 1 });
    expect(o[W]).toMatchObject({ tint: 'shade', pulse: true, badge: { icon: 'blinds', text: '60%', tone: 'moving', auto: true } });
    expect(o[W].aria).toBe('Wohnen, blinds 60 % closed, moving, automatic');
    expect(o[W].intensity).toBeCloseTo(0.48);
  });
  it('open blinds have no tint', () => {
    const o = overlays('shading', { 'b1.p': 0, 'b2.p': 0 });
    expect(o[W]).toMatchObject({ tint: null, pulse: false });
    expect(o[W].badge?.text).toBe('0%');
  });
});

describe('overlay: security', () => {
  it('amber for an open window, red when the alarm is armed and something is open', () => {
    const calm = overlays('security', { 'f1.p': 0.3, 'a1.armed': 0 });
    expect(calm[K]).toMatchObject({ tint: 'warn', badge: { icon: 'window', text: '1 open', tone: 'warn' }, aria: 'Küche, 1 window open' });
    const armed = overlays('security', { 'f1.p': 0.3, 'a1.armed': 1 });
    expect(armed[K]).toMatchObject({ tint: 'alert', badge: { tone: 'alert' } });
    expect(armed[K].aria).toBe('Küche, 1 window open, alarm armed');
  });
  it('all closed; the room with the alarm gets the lock badge; motion raises a ring', () => {
    const o = overlays('security', { 'f1.p': 0, 'a1.armed': 1, 'm1.a': 1 });
    expect(o[K].aria).toBe('Küche, all windows closed');
    expect(o[B]).toMatchObject({ tint: null, ring: true, badge: { icon: 'lock', text: 'Armed' } });
    expect(o[B].aria).toBe('Bad, alarm armed, motion detected');
    expect(overlays('security', { 'a1.armed': 0 })[B].badge?.text).toBe('Off');
  });
  it('an open gate counts', () => {
    expect(overlays('security', { 'g1.p': 1 })[T].aria).toBe('Terrasse, 1 gate open');
  });
});

describe('legend, summary line, onboarding', () => {
  it('every mode has a legend with text for each swatch', () => {
    for (const m of ['lights', 'climate', 'shading', 'security'] as HouseMode[]) {
      const l = legendFor(m);
      expect(l.items.length).toBeGreaterThanOrEqual(2);
      expect(l.items.every((i) => i.label.length > 3)).toBe(true);
    }
    expect(legendFor('climate').items.map((i) => i.token)).not.toContain('alert'); // no red/green scale
  });
  it('summarises a mode in one line', () => {
    const o = overlays('lights', { 'l1.m': '[2]', 'l4.m': '[1]' });
    expect(summaryLine('lights', o)).toBe('Lights: 2 rooms with lights on');
    expect(summaryLine('lights', o, [W])).toBe('Lights: 1 room with lights on');
  });
  it('asks to link rooms when fewer than half of the rooms that contain controls are mapped', () => {
    expect(needsMappingOnboarding(structure, new Map())).toBe(true);
    expect(needsMappingOnboarding(structure, mapping)).toBe(false);
    expect(needsMappingOnboarding(structure, new Map([['Room_X_wohnen', { uuid: 'w', name: 'Wohnen' }]]))).toBe(true);
  });
});
