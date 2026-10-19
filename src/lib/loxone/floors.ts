import type { LoxRoom } from './structure';

export interface Floor { id: string; name: string; short: string; order: number; rooms: LoxRoom[] }

export const FLOOR_DEFS = [
  { id: 'OG', name: 'Upper floor', short: 'OG', order: 0 },
  { id: 'EG', name: 'Ground floor', short: 'EG', order: 1 },
  { id: 'UG', name: 'Basement', short: 'UG', order: 2 },
  { id: 'AUSSEN', name: 'Outside', short: 'Out', order: 3 },
  { id: 'OTHER', name: 'Other', short: '·', order: 4 },
] as const;

export type FloorId = (typeof FLOOR_DEFS)[number]['id'];

/** Known room names for the house; the user can override per room (stored by room uuid). */
const KNOWN: Record<string, FloorId> = {
  keller: 'UG', waschküche: 'UG', waschkueche: 'UG', technik: 'UG', fitness: 'UG', hobbyraum: 'UG', werkstatt: 'UG', weinkeller: 'UG',
  wohnzimmer: 'EG', küche: 'EG', kueche: 'EG', esszimmer: 'EG', eingang: 'EG', büro: 'EG', buero: 'EG', gäste: 'EG', garderobe: 'EG', 'wc eg': 'EG', gaderobe: 'EG',
  schlafzimmer: 'OG', 'kinderzimmer 1': 'OG', 'kinderzimmer 2': 'OG', 'bad og': 'OG', ankleide: 'OG', galerie: 'OG', 'gästezimmer': 'OG',
  garage: 'AUSSEN', terrasse: 'AUSSEN', garten: 'AUSSEN', aussen: 'AUSSEN', außen: 'AUSSEN', balkon: 'AUSSEN', carport: 'AUSSEN',
};

export function guessFloor(roomName: string): FloorId {
  const n = roomName.trim().toLowerCase();
  const prefix = /^(ug|eg|og)\b[\s.:_-]*/.exec(n) ?? /\b(ug|eg|og)$/.exec(n);
  if (prefix) return prefix[1].toUpperCase() as FloorId;
  if (KNOWN[n]) return KNOWN[n];
  for (const [k, f] of Object.entries(KNOWN)) if (n.includes(k)) return f;
  return 'OTHER';
}

export function groupByFloor(rooms: LoxRoom[], overrides: Record<string, FloorId> = {}): Floor[] {
  const floors: Floor[] = FLOOR_DEFS.map((d) => ({ ...d, rooms: [] }));
  for (const r of rooms) {
    const id = overrides[r.uuid] ?? guessFloor(r.name);
    (floors.find((f) => f.id === id) ?? floors[floors.length - 1]).rooms.push(r);
  }
  for (const f of floors) f.rooms.sort((a, b) => a.name.localeCompare(b.name, 'de'));
  return floors.filter((f) => f.rooms.length > 0);
}
