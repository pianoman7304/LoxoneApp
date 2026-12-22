/**
 * Deterministic LoxAPP3.json fixture for the "Bramasole" house (floors UG / EG / OG + outside).
 * Contains the common control types: LightControllerV2 (moods), Dimmer, Jalousie, IRoomControllerV2,
 * InfoOnlyAnalog (temperature / humidity / CO2), Meter (statisticV2), Window, Gate, Alarm,
 * Pushbutton, TextState.
 */
import type { LoxControl, LoxStructure } from '@bramasole/core/loxone/structure';

let counter = 0;
export function uid(): string {
  counter++;
  const a = (0x0f000000 + counter * 0x101).toString(16).padStart(8, '0');
  const c = (0x4000 + counter).toString(16).padStart(4, '0');
  const d = ('ffff' + (0xa1b2c3d40000 + counter * 7).toString(16).padStart(12, '0'));
  return `${a}-${(0x0100 + counter).toString(16).padStart(4, '0')}-${c}-${d}`;
}

export type StateKind = 'num' | 'text';
export interface StateDef { uuid: string; kind: StateKind; initial: number | string }

export interface Fixture {
  structure: LoxStructure;
  /** every state uuid -> definition */
  states: Map<string, StateDef>;
  /** control uuid -> helper accessors */
  byType: Map<string, LoxControl[]>;
  stateOf(controlUuid: string, name: string): string;
}

export const MOODS = [
  { id: 1, name: 'Hell', shortName: 'Hell', t5: true, static: false, used: 0 },
  { id: 2, name: 'Gemütlich', shortName: 'Gemüt.', t5: true, static: false, used: 0 },
  { id: 3, name: 'Lesen', shortName: 'Lesen', t5: false, static: false, used: 0 },
  { id: 4, name: 'Nacht', shortName: 'Nacht', t5: false, static: false, used: 1 },
];

export function buildFixture(): Fixture {
  counter = 0;
  const states = new Map<string, StateDef>();
  const controls: Record<string, LoxControl> = {};
  const rooms: LoxStructure['rooms'] = {};
  const cats: LoxStructure['cats'] = {};
  const roomIds: Record<string, string> = {};
  const catIds: Record<string, string> = {};
  const byType = new Map<string, LoxControl[]>();

  /** Loxone names as they appear in the real house; two are deliberately "dirty" to exercise the fuzzy matcher (level prefix + trailing space, slash-joined). */
  const DISPLAY: Record<string, string> = { Wohnen: 'EG Wohnen ', Büro: 'Büro/Geräte' };
  // 'Abstellraum' has no name hint and no 3D geometry: it exercises the first-run "Assign floors" sheet
  const addRoom = (name: string) => { const u = uid(); rooms[u] = { uuid: u, name: DISPLAY[name] ?? name, image: `${u}.svg`, defaultRating: 0, isFavorite: false, type: 0 }; roomIds[name] = u; };
  for (const n of ['Hallenbad', 'Waschen', 'Technik', 'Sauna', 'Wohnen', 'Küche', 'Essen', 'Entrée', 'Büro', 'Eltern', 'Zimmer 1', 'Zimmer 2', 'Bad', 'DU/WC', 'Hobbyraum 1', 'Terrasse', 'Garage', 'Abstellraum']) addRoom(n);

  const addCat = (name: string, type: string, color: string) => { const u = uid(); cats[u] = { uuid: u, name, image: `${u}.svg`, type, color, defaultRating: 0, isFavorite: false }; catIds[name] = u; };
  addCat('Beleuchtung', 'lights', '#FFCF00');
  addCat('Beschattung', 'shading', '#6D9FDA');
  addCat('Klima', 'indoortemperature', '#E5694B');
  addCat('Sensoren', 'sensors', '#7ABF4C');
  addCat('Sicherheit', 'safety', '#E04E3C');
  addCat('Energie', 'energy', '#4BB3A0');
  addCat('Zugang', 'doorsandwindows', '#9575CD');

  function state(kind: StateKind, initial: number | string): string {
    const uuid = uid();
    states.set(uuid, { uuid, kind, initial });
    return uuid;
  }

  function add(c: Omit<LoxControl, 'uuidAction'> & { uuidAction?: string }): LoxControl {
    const uuidAction = c.uuidAction ?? uid();
    const ctl = { isFavorite: false, isSecured: false, defaultRating: 0, ...c, uuidAction } as LoxControl;
    controls[uuidAction] = ctl;
    const list = byType.get(ctl.type) ?? [];
    list.push(ctl);
    byType.set(ctl.type, list);
    return ctl;
  }

  const lightRooms = ['Hallenbad', 'Waschen', 'Technik', 'Sauna', 'Wohnen', 'Küche', 'Essen', 'Entrée', 'Büro', 'Eltern', 'Zimmer 1', 'Zimmer 2', 'Bad', 'DU/WC', 'Hobbyraum 1', 'Terrasse', 'Garage', 'Abstellraum'];
  const circuits = (key: string, list: [string, 'Dimmer' | 'Switch', number][]): Record<string, LoxControl> => Object.fromEntries(list.map(([name, type, init], i) => {
    const uuidAction = `${key}/AI${i + 1}`;
    return [uuidAction, { uuidAction, name, type, states: type === 'Dimmer' ? { position: state('num', init), min: state('num', 0), max: state('num', 100), step: state('num', 1) } : { active: state('num', init) }, details: type === 'Dimmer' ? { format: '%.0f%%' } : {} } as LoxControl];
  }));
  for (const r of lightRooms) {
    const uuidAction = uid();
    add({
      uuidAction,
      name: `Licht ${r}`, type: 'LightControllerV2', room: roomIds[r], cat: catIds['Beleuchtung'],
      subControls: r === 'Wohnen' ? circuits(uuidAction, [['Decke', 'Dimmer', 0], ['Spots', 'Dimmer', 0], ['Wandleuchte', 'Switch', 0]]) : r === 'Küche' ? circuits(uuidAction, [['Arbeitslicht', 'Dimmer', 0], ['Decke', 'Switch', 0]]) : undefined,
      details: { masterValue: uid(), hasHistory: true },
      states: {
        activeMoods: state('text', '[778]'),
        moodList: state('text', JSON.stringify(MOODS)),
        favoriteMoods: state('text', '[1,2,3]'),
        additionalMoods: state('text', '[4]'),
        circuitNames: state('text', '{}'),
      },
    });
  }
  add({ name: 'Stehlampe', type: 'Dimmer', room: roomIds['Wohnen'], cat: catIds['Beleuchtung'], details: { format: '%.0f%%' }, states: { position: state('num', 0), min: state('num', 0), max: state('num', 100), step: state('num', 1) } });
  add({ name: 'Leselicht', type: 'Dimmer', room: roomIds['Eltern'], cat: catIds['Beleuchtung'], details: { format: '%.0f%%' }, states: { position: state('num', 0), min: state('num', 0), max: state('num', 100), step: state('num', 1) } });
  add({ name: 'Gartenlicht', type: 'Switch', room: roomIds['Terrasse'], cat: catIds['Beleuchtung'], states: { active: state('num', 0) } });
  add({ name: 'Steckdose Büro', type: 'Switch', room: roomIds['Büro'], cat: catIds['Energie'], states: { active: state('num', 1) } });

  const blindRooms: [string, string][] = [['Wohnen', 'Beschattung Süd'], ['Wohnen', 'Beschattung Terrasse'], ['Küche', 'Beschattung Küche'], ['Büro', 'Beschattung Büro'], ['Eltern', 'Beschattung Eltern'], ['Zimmer 1', 'Beschattung Zimmer 1'], ['Zimmer 2', 'Beschattung Zimmer 2']];
  for (const [r, n] of blindRooms) {
    add({ name: n, type: 'Jalousie', room: roomIds[r], cat: catIds['Beschattung'], details: { isAutomatic: true, animation: 0, hasHistory: true }, states: { up: state('num', 0), down: state('num', 0), position: state('num', 0.15), shadePosition: state('num', 0), targetPosition: state('num', 0.15), targetPositionLamelle: state('num', 0), autoActive: state('num', 1), autoAllowed: state('num', 1), locked: state('num', 0), safetyActive: state('num', 0) } });
  }

  const climateRooms: [string, number][] = [['Wohnen', 21.5], ['Küche', 21.0], ['Essen', 21.0], ['Büro', 22.0], ['Eltern', 18.5], ['Zimmer 1', 20.5], ['Zimmer 2', 20.5], ['Bad', 23.0], ['Entrée', 19.5], ['DU/WC', 19.0]];
  for (const [r, t] of climateRooms) {
    add({ name: `Raumregler ${r}`, type: 'IRoomControllerV2', room: roomIds[r], cat: catIds['Klima'], details: { format: '%.1f°', timeBase: 0, timerModes: [{ name: 'Comfort', id: 1 }, { name: 'Eco', id: 0 }, { name: 'Building protection', id: 2 }] }, states: { tempActual: state('num', t - 0.4), tempTarget: state('num', t), comfortTemperature: state('num', t), comfortTemperatureOffset: state('num', 0), humidityActual: state('num', 47), activeMode: state('num', 1), operatingMode: state('num', 0), openWindow: state('num', 0), overrideReason: state('num', 0), overrideEntries: state('text', '[]'), prepareState: state('num', 0) } });
  }

  const sensorRooms = ['Hallenbad', 'Technik', 'Wohnen', 'Küche', 'Büro', 'Eltern', 'Zimmer 1', 'Zimmer 2', 'Bad', 'Terrasse'];
  sensorRooms.forEach((r, i) => {
    const base = r === 'Terrasse' ? 12.5 : r === 'Hallenbad' ? 16 : 20.5 + (i % 3) * 0.4;
    add({
      name: `Temperatur ${r}`, type: 'InfoOnlyAnalog', room: roomIds[r], cat: catIds['Sensoren'], details: { format: '%.1f°' },
      states: { value: state('num', base) },
      statistic: { frequency: 3, outputs: [{ id: 0, name: 'Temperatur', format: '%.1f°', uuid: uid(), visuType: 0 }] },
    });
    add({
      name: `Luftfeuchte ${r}`, type: 'InfoOnlyAnalog', room: roomIds[r], cat: catIds['Sensoren'], details: { format: '%.0f%%' },
      states: { value: state('num', r === 'Terrasse' ? 78 : 45 + i) },
      statistic: { frequency: 3, outputs: [{ id: 0, name: 'Luftfeuchte', format: '%.0f%%', uuid: uid(), visuType: 0 }] },
    });
  });
  for (const r of ['Wohnen', 'Büro', 'Eltern', 'Zimmer 1']) {
    add({
      name: `CO₂ ${r}`, type: 'InfoOnlyAnalog', room: roomIds[r], cat: catIds['Sensoren'], details: { format: '%.0f ppm' },
      states: { value: state('num', 620) },
      statistic: { frequency: 3, outputs: [{ id: 0, name: 'CO₂', format: '%.0f ppm', uuid: uid(), visuType: 0 }] },
    });
  }
  add({ name: 'Helligkeit Terrasse', type: 'InfoOnlyAnalog', room: roomIds['Terrasse'], cat: catIds['Sensoren'], details: { format: '%.0f lx' }, states: { value: state('num', 18400) } });
  add({ name: 'Bewegung Entrée', type: 'InfoOnlyDigital', room: roomIds['Entrée'], cat: catIds['Sicherheit'], details: { text: { on: 'Bewegung', off: 'Ruhig' } }, states: { active: state('num', 0) } });

  // Meters with statisticV2
  add({
    name: 'Stromzähler Haus', type: 'Meter', room: roomIds['Technik'], cat: catIds['Energie'],
    details: { actualFormat: '%.2f kW', totalFormat: '%.1f kWh', type: 'unidirectional' },
    states: { actual: state('num', 1.2), total: state('num', 18234.5), totalDay: state('num', 7.4), totalMonth: state('num', 212) },
    statisticV2: { groups: [
      { id: '1', mode: 8, activeSince: 1700000000, dataPoints: [{ title: 'Leistung', format: '%.2f kW', output: 'actual' }] },
      { id: '2', mode: 11, accumulated: true, activeSince: 1700000000, dataPoints: [{ title: 'Verbrauch', format: '%.1f kWh', output: 'total' }] },
    ] },
  });
  add({
    name: 'Photovoltaik', type: 'Meter', room: roomIds['Technik'], cat: catIds['Energie'],
    details: { actualFormat: '%.2f kW', totalFormat: '%.0f kWh', type: 'unidirectional' },
    states: { actual: state('num', 2.8), total: state('num', 9120), totalDay: state('num', 12.6) },
    statisticV2: { groups: [
      { id: '1', mode: 8, activeSince: 1700000000, dataPoints: [{ title: 'Produktion', format: '%.2f kW', output: 'actual' }] },
      { id: '2', mode: 11, accumulated: true, activeSince: 1700000000, dataPoints: [{ title: 'Ertrag', format: '%.0f kWh', output: 'total' }] },
    ] },
  });

  for (const [r, n] of [['Wohnen', 'Fenster Wohnen'], ['Küche', 'Fenster Küche'], ['Eltern', 'Fenster Eltern'], ['Büro', 'Fenster Büro'], ['Bad', 'Dachfenster Bad']] as const) {
    add({ name: n, type: 'Window', room: roomIds[r], cat: catIds['Zugang'], details: { type: 0 }, states: { position: state('num', 0), direction: state('num', 0), targetPosition: state('num', 0), lockedReason: state('text', '') } });
  }
  add({ isSecured: true, name: 'Garagentor', type: 'Gate', room: roomIds['Garage'], cat: catIds['Zugang'], details: { animation: 0 }, states: { position: state('num', 0), active: state('num', 0), preventOpen: state('num', 0), preventClose: state('num', 0) } });
  add({ isSecured: true, name: 'Alarmanlage', type: 'Alarm', room: roomIds['Entrée'], cat: catIds['Sicherheit'], details: { presenceConnected: true }, states: { armed: state('num', 0), level: state('num', 0), nextLevel: state('num', 0), armedAt: state('num', 0), startTime: state('num', 0) } });
  add({ name: 'Türklingel Gong', type: 'Pushbutton', room: roomIds['Entrée'], cat: catIds['Zugang'], states: { active: state('num', 0) } });
  add({ name: 'Garagentor Taster', type: 'Pushbutton', room: roomIds['Garage'], cat: catIds['Zugang'], states: { active: state('num', 0) } });
  // a Switch whose name contains "Garage": NOT an opener (R4-08), it must switch without a confirmation
  add({ name: 'Steckdose Garage', type: 'Switch', room: roomIds['Garage'], cat: catIds['Energie'], states: { active: state('num', 0) } });
  add({ name: 'Heizungsstatus', type: 'TextState', room: roomIds['Technik'], cat: catIds['Sensoren'], details: {}, states: { textAndIcon: state('text', 'Wärmepumpe: Heizbetrieb 35 °C') } });
  add({ name: 'Wetter', type: 'TextState', room: roomIds['Terrasse'], cat: catIds['Sensoren'], details: {}, states: { textAndIcon: state('text', 'Leicht bewölkt, 13 °C') } });

  const lightCtl = (byType.get('LightControllerV2') ?? []).slice(0, 6);
  const blindCtl = byType.get('Jalousie') ?? [];
  add({ name: 'Zentral Beleuchtung', type: 'CentralLightController', cat: catIds['Beleuchtung'], details: { controls: lightCtl.map((c, i) => ({ uuid: c.uuidAction, id: i + 1 })) }, states: {} });
  add({ name: 'Zentral Beschattung', type: 'CentralJalousie', cat: catIds['Beschattung'], details: { controls: blindCtl.map((c, i) => ({ uuid: c.uuidAction, id: i + 1 })) }, states: {} });

  const structure: LoxStructure = {
    lastModified: '2026-10-01 09:30:00',
    msInfo: { serialNr: '504F94AABBCC', msName: 'Bramasole', projectName: 'Bramasole Maienfeld', location: 'Maienfeld', currency: 'CHF', tempUnit: 0, swVersion: '15.0.1.1' },
    globalStates: { operatingMode: state('text', 'Normal'), sunrise: state('num', 28800), sunset: state('num', 66000) },
    rooms, cats, controls,
  };

  return {
    structure, states, byType,
    stateOf: (cu, name) => {
      const v = controls[cu].states?.[name];
      if (!v) throw new Error(`no state ${name} on ${cu}`);
      return Array.isArray(v) ? v[0] : v;
    },
  };
}
