import { normalise } from '../house/mapping';
import type { LoxRoom } from './structure';

export interface Floor { id: string; name: string; short: string; order: number; rooms: LoxRoom[] }

export const FLOOR_DEFS = [
  { id: 'OG', name: 'Upper floor', short: 'OG', order: 0 },
  { id: 'EG', name: 'Ground floor', short: 'EG', order: 1 },
  { id: 'UG', name: 'Basement', short: 'UG', order: 2 },
  { id: 'AUSSEN', name: 'Outside', short: 'Out', order: 3 },
  { id: 'OTHER', name: 'Not assigned', short: '·', order: 4 },
] as const;

export type FloorId = (typeof FLOOR_DEFS)[number]['id'];
export type FloorSource = 'override' | 'model' | 'hint' | 'none';

/** Whole-name hints (normalised text); checked before the word table. */
const WHOLE: Record<string, FloorId> = { wc: 'EG', 'du wc': 'OG', 'bad wc': 'OG', 'glas schieberanlage': 'EG' };

/** Word hints for the real house (Bramasole) and common German room names. First matching word wins. */
const WORDS: Record<string, FloorId> = {
  // UG
  keller: 'UG', waschkueche: 'UG', technik: 'UG', fitness: 'UG', hobbyraum: 'UG', werkstatt: 'UG', weinkeller: 'UG', hallenbad: 'UG', sauna: 'UG',
  dampfdusche: 'UG', pool: 'UG', velo: 'UG', lueftung: 'UG', garage: 'UG', heizung: 'UG',
  // EG
  wohnzimmer: 'EG', wohnen: 'EG', kueche: 'EG', esszimmer: 'EG', essen: 'EG', eingang: 'EG', entree: 'EG', buero: 'EG', geraete: 'EG', garderobe: 'EG',
  gaderobe: 'EG', reduit: 'EG', wintergarten: 'EG', gaeste: 'EG',
  // OG
  schlafzimmer: 'OG', eltern: 'OG', kinderzimmer: 'OG', zimmer: 'OG', bad: 'OG', waschen: 'OG', flur: 'OG', ankleide: 'OG', galerie: 'OG', gaestezimmer: 'OG', balkon: 'OG', dusche: 'OG',
  // outside
  terrasse: 'AUSSEN', garten: 'AUSSEN', aussen: 'AUSSEN', carport: 'AUSSEN', sitzplatz: 'AUSSEN', pergola: 'AUSSEN', vorplatz: 'AUSSEN',
};

/** Floor from the room name alone (explicit level prefix/suffix first, then known names), or null. */
export function hintFloor(roomName: string): FloorId | null {
  const n = normalise(roomName);
  if (n.level) return n.level;
  if (WHOLE[n.text]) return WHOLE[n.text];
  for (const w of n.text.split(' ')) if (WORDS[w]) return WORDS[w];
  return null;
}

/** Name-only guess; rooms without a hint land in OTHER ("Not assigned"). */
export function guessFloor(roomName: string): FloorId {
  return hintFloor(roomName) ?? 'OTHER';
}

export interface FloorInputs {
  /** user choices by room uuid (always win) */
  overrides?: Record<string, FloorId>;
  /** level of each Loxone room derived from the House mapping (rooms.json) */
  levels?: ReadonlyMap<string, 'UG' | 'EG' | 'OG'>;
}

/** Floor of one room: user override, then the mapped model room's level, then the name hint, else unassigned. */
export function resolveFloor(room: LoxRoom, { overrides = {}, levels }: FloorInputs = {}): { id: FloorId; source: FloorSource } {
  const o = overrides[room.uuid];
  if (o) return { id: o, source: 'override' };
  const l = levels?.get(room.uuid);
  if (l) return { id: l, source: 'model' };
  const h = hintFloor(room.name);
  if (h) return { id: h, source: 'hint' };
  return { id: 'OTHER', source: 'none' };
}

export function groupByFloor(rooms: LoxRoom[], overrides: Record<string, FloorId> = {}, levels?: ReadonlyMap<string, 'UG' | 'EG' | 'OG'>): Floor[] {
  const floors: Floor[] = FLOOR_DEFS.map((d) => ({ ...d, rooms: [] }));
  for (const r of rooms) {
    const id = resolveFloor(r, { overrides, levels }).id;
    (floors.find((f) => f.id === id) ?? floors[floors.length - 1]).rooms.push(r);
  }
  for (const f of floors) f.rooms.sort((a, b) => a.name.localeCompare(b.name, 'de'));
  return floors.filter((f) => f.rooms.length > 0);
}

/** Rooms that no source could place (they need the "Assign floors" sheet). */
export function unassignedRooms(rooms: LoxRoom[], inputs: FloorInputs = {}): LoxRoom[] {
  return rooms.filter((r) => resolveFloor(r, inputs).source === 'none');
}
