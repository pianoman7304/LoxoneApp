/**
 * Sanitised "type coverage" of a real Miniserver structure (P0-1b) and a mock house built from it.
 *
 * `sanitiseStructure` keeps only what is needed to see which control types, state names, details keys and statistics a house
 * really has: no names, no UUIDs, no serial numbers, no IPs, no URLs. `fixtureFromRealTypes` turns that summary back into a
 * mock house (`MOCK_HOUSE=real-types npm run mock`) so that every real type can be rendered and tested without the device.
 */
import { formatDigits, unitOf } from '@bramasole/core/loxone/format';
import type { LoxControl, LoxStructure } from '@bramasole/core/loxone/structure';
import type { Fixture, StateDef } from './fixture';
import { uid } from './fixture';

export interface RealTypeInfo {
  type: string;
  count: number;
  secured: number;
  /** state names seen on controls of this type (the union) */
  states: string[];
  /** keys of `details` seen on controls of this type (the union), values are never kept */
  detailsKeys: string[];
  /** unit suffixes of the format strings, e.g. "°", "ppm", "kWh" (never the full string) */
  units: string[];
  digits: number[];
  withStatistic: number;
  withStatisticV2: number;
  /** most statistic outputs (V1) or data points (V2) one control of this type has */
  maxStatisticOutputs: number;
  subControlTypes: Record<string, number>;
}

export interface RealTypes {
  schema: 1;
  /** the date only, no time */
  generated: string;
  firmware: string;
  tempUnit?: number;
  rooms: number;
  categoryTypes: Record<string, number>;
  controls: { top: number; sub: number; secured: number; withStatistic: number; withStatisticV2: number };
  types: RealTypeInfo[];
  /** anonymous per-room counts, largest first */
  perRoom: { controls: number; withStatistic: number; withStatisticV2: number }[];
}

/** control types are identifiers of the firmware; anything else (a user-made name in a type field) is not copied */
const safeType = (t: unknown): string => (/^[A-Za-z][A-Za-z0-9]{0,39}$/.test(String(t)) ? String(t) : 'Unknown');
const SAFE_KEY = /^[A-Za-z][A-Za-z0-9_]{0,40}$/;
const SAFE_UNIT = /^[^\dA-Za-zÄÖÜäöüß]{0,3}$|^[A-Za-zµ°%³²/·.\-^ ]{1,8}$/;

export function sanitiseStructure(s: LoxStructure, today = new Date()): RealTypes {
  const byType = new Map<string, RealTypeInfo & { _states: Set<string>; _keys: Set<string>; _units: Set<string>; _digits: Set<number> }>();
  const roomStats = new Map<string, { controls: number; withStatistic: number; withStatisticV2: number }>();
  for (const u of Object.keys(s.rooms ?? {})) roomStats.set(u, { controls: 0, withStatistic: 0, withStatisticV2: 0 });
  const totals = { top: 0, sub: 0, secured: 0, withStatistic: 0, withStatisticV2: 0 };

  const entry = (type: string) => {
    let e = byType.get(type);
    if (!e) {
      e = { type, count: 0, secured: 0, states: [], detailsKeys: [], units: [], digits: [], withStatistic: 0, withStatisticV2: 0, maxStatisticOutputs: 0, subControlTypes: {}, _states: new Set(), _keys: new Set(), _units: new Set(), _digits: new Set() };
      byType.set(type, e);
    }
    return e;
  };
  const visit = (c: LoxControl, parent?: LoxControl) => {
    const e = entry(safeType(c.type));
    e.count++;
    if (c.isSecured) { e.secured++; totals.secured++; }
    for (const k of Object.keys(c.states ?? {})) if (SAFE_KEY.test(k)) e._states.add(k);
    for (const k of Object.keys(c.details ?? {})) if (SAFE_KEY.test(k)) e._keys.add(k);
    for (const k of ['format', 'actualFormat', 'totalFormat'] as const) {
      const f = (c.details as Record<string, unknown> | undefined)?.[k];
      if (typeof f === 'string' && f) {
        const u = unitOf(f);
        if (SAFE_UNIT.test(u)) e._units.add(u);
        e._digits.add(formatDigits(f));
      }
    }
    const v1 = c.statistic?.outputs?.length ?? 0;
    const v2 = c.statisticV2?.groups?.reduce((n, g) => n + (g.dataPoints?.length ?? 0), 0) ?? 0;
    if (c.statistic) { e.withStatistic++; totals.withStatistic++; }
    if (c.statisticV2) { e.withStatisticV2++; totals.withStatisticV2++; }
    e.maxStatisticOutputs = Math.max(e.maxStatisticOutputs, v1, v2);
    if (parent) {
      totals.sub++;
      const p = entry(safeType(parent.type));
      const t = e.type;
      p.subControlTypes[t] = (p.subControlTypes[t] ?? 0) + 1;
    } else {
      totals.top++;
      const rs = c.room ? roomStats.get(c.room) : undefined;
      if (rs) { rs.controls++; if (c.statistic) rs.withStatistic++; if (c.statisticV2) rs.withStatisticV2++; }
    }
    for (const sc of Object.values(c.subControls ?? {})) visit(sc, c);
  };
  for (const c of Object.values(s.controls ?? {})) visit(c);

  const categoryTypes: Record<string, number> = {};
  for (const c of Object.values(s.cats ?? {})) { const t = String(c.type ?? 'unknown').replace(/[^A-Za-z0-9_]/g, '').slice(0, 30) || 'unknown'; categoryTypes[t] = (categoryTypes[t] ?? 0) + 1; }

  const types: RealTypeInfo[] = [...byType.values()].map(({ _states, _keys, _units, _digits, ...e }) => ({
    ...e, states: [..._states].sort(), detailsKeys: [..._keys].sort(), units: [..._units].sort(), digits: [..._digits].sort((a, b) => a - b),
  })).sort((a, b) => b.count - a.count || a.type.localeCompare(b.type));

  const sw = String(s.msInfo?.swVersion ?? '');
  return {
    schema: 1,
    generated: today.toISOString().slice(0, 10),
    firmware: /^\d+(\.\d+){1,4}$/.test(sw) ? sw : 'unknown',
    tempUnit: typeof s.msInfo?.tempUnit === 'number' ? s.msInfo.tempUnit : undefined,
    rooms: Object.keys(s.rooms ?? {}).length,
    categoryTypes,
    controls: totals,
    types,
    perRoom: [...roomStats.values()].sort((a, b) => b.controls - a.controls),
  };
}

/** state names that carry text in the structure file (everything else is numeric) */
const TEXT_STATES = new Set(['moodList', 'activeMoods', 'favoriteMoods', 'additionalMoods', 'circuitNames', 'overrideEntries', 'textAndIcon', 'text', 'lockedReason', 'jLockable', 'name', 'infoText', 'connectedInputs', 'actualTemp', 'zoneName']);

const DEMO_FORMAT: Record<string, string> = { '°': '%.1f°', '%': '%.0f%%', ppm: '%.0f ppm', lx: '%.0f lx', kWh: '%.1f kWh', kW: '%.2f kW', W: '%.0f W', V: '%.1f V', A: '%.2f A' };

/** A mock house with `perType` controls for every type of the summary (default 2), spread over the summary's rooms. */
export function fixtureFromRealTypes(t: RealTypes, perType = 2): Fixture {
  const states = new Map<string, StateDef>();
  const controls: Record<string, LoxControl> = {};
  const rooms: LoxStructure['rooms'] = {};
  const cats: LoxStructure['cats'] = {};
  const byType = new Map<string, LoxControl[]>();
  const roomIds: string[] = [];
  for (let i = 0; i < Math.max(1, t.rooms); i++) { const u = uid(); rooms[u] = { uuid: u, name: `Room ${i + 1}`, image: '', defaultRating: 0, isFavorite: false, type: 0 }; roomIds.push(u); }
  const catIds: string[] = [];
  for (const [type, n] of Object.entries(t.categoryTypes)) for (let i = 0; i < Math.min(n, 1); i++) { const u = uid(); cats[u] = { uuid: u, name: `Category ${type}`, image: '', type, color: '#888888', defaultRating: 0, isFavorite: false }; catIds.push(u); }
  if (!catIds.length) { const u = uid(); cats[u] = { uuid: u, name: 'Category', image: '', type: 'other', color: '#888888', defaultRating: 0, isFavorite: false }; catIds.push(u); }

  const mkState = (name: string): string => {
    const uuid = uid();
    const kind = TEXT_STATES.has(name) ? 'text' : 'num';
    states.set(uuid, { uuid, kind, initial: kind === 'text' ? (name === 'moodList' ? '[]' : name === 'overrideEntries' ? '[]' : name === 'activeMoods' ? '[]' : '') : 0 });
    return uuid;
  };
  let n = 0;
  for (const ty of t.types) {
    const count = Math.min(ty.count, perType);
    for (let i = 0; i < count; i++) {
      const uuidAction = uid();
      const unit = ty.units[0] ?? '';
      const format = DEMO_FORMAT[unit] ?? (unit ? `%.${ty.digits[0] ?? 1} ${unit}` : undefined);
      const details: Record<string, unknown> = Object.fromEntries(ty.detailsKeys.map((k) => [k, /format/i.test(k) ? format ?? '%.1f' : false]));
      if (format && !details.format && ty.detailsKeys.includes('format')) details.format = format;
      const c: LoxControl = {
        uuidAction, name: `${ty.type} ${i + 1}`, type: ty.type, room: roomIds[n % roomIds.length], cat: catIds[n % catIds.length],
        isFavorite: false, isSecured: i < ty.secured, defaultRating: 0,
        states: Object.fromEntries(ty.states.map((s) => [s, mkState(s)])), details,
      };
      if (i < ty.withStatistic) c.statistic = { frequency: 3, outputs: [{ id: 0, name: 'Value', format: format ?? '%.1f', uuid: uid(), visuType: 0 }] };
      controls[uuidAction] = c;
      byType.set(ty.type, [...(byType.get(ty.type) ?? []), c]);
      n++;
    }
  }
  const structure: LoxStructure = {
    lastModified: '2026-01-01 00:00:00',
    msInfo: { serialNr: '504F94000000', msName: 'Real types', projectName: 'Real types', location: '', currency: 'CHF', tempUnit: t.tempUnit ?? 0, swVersion: t.firmware },
    globalStates: {}, rooms, cats, controls,
  };
  return { structure, states, byType, stateOf: (cu, name) => { const v = controls[cu].states?.[name]; if (!v) throw new Error(`no state ${name}`); return Array.isArray(v) ? v[0] : v; } };
}
