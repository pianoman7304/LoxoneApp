/** Search v2 (P1-6): ranked, grouped by room, human kind names, with Rooms and Scenes. Pure. */
import { displayRoomName } from '../house/names';
import { type FloorId, FLOOR_DEFS, resolveFloor } from './floors';
import { MOOD_ALL_OFF, MOOD_ALL_ON } from './commands';
import { kindLabel } from './kinds';
import { sensorKindOf } from './controls';
import type { LoxControl, LoxRoom, StructureModel } from './structure';

const SENSOR_KIND: Record<string, string> = { temperature: 'Temperature', humidity: 'Humidity', co2: 'CO₂', light: 'Brightness' };

/** What a person calls this control: "Light", "Blind", "Temperature" (never "LightControllerV2"). */
export function humanKind(c: LoxControl): string {
  if (c.type === 'InfoOnlyAnalog') return SENSOR_KIND[sensorKindOf(c)] ?? 'Sensor';
  if (c.type === 'Pushbutton' && c.details?.type === 511) return 'Scene';
  return kindLabel(c.type);
}

const fold = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ß/g, 'ss');
const words = (s: string) => fold(s).split(/[^a-z0-9]+/).filter(Boolean);

/** Score of one term against a name: prefix of the name 100, prefix of a word 80, anywhere 55; 0 = no match. */
export function termScore(term: string, text: string): number {
  const t = fold(text);
  if (!t) return 0;
  if (t.startsWith(term)) return 100;
  if (words(text).some((w) => w.startsWith(term))) return 80;
  return t.includes(term) ? 55 : 0;
}

export interface DeviceHit { control: LoxControl; score: number; kind: string }
export interface RoomGroup { roomUuid: string | null; label: string; floor: string; score: number; items: DeviceHit[] }
export interface SceneHit { id: string; label: string; room?: string; control: LoxControl; command: string; score: number }
export interface SearchResult { rooms: { room: LoxRoom; label: string; floor: string; score: number }[]; scenes: SceneHit[]; groups: RoomGroup[]; deviceCount: number }

/**
 * Ranking per control: name (prefix > word > contains) beats the room name, which beats the kind or category. Every term has to
 * match somewhere; the score is the sum of the best field per term.
 */
export function scoreControl(terms: string[], c: LoxControl, room: string, kind: string, category: string): number {
  let total = 0;
  for (const term of terms) {
    const s = Math.max(termScore(term, c.name), termScore(term, room) * 0.6, termScore(term, kind) * 0.35, termScore(term, category) * 0.3);
    if (s <= 0) return 0;
    total += s;
  }
  return total;
}

export function searchModel(model: StructureModel, query: string, o: { overrides?: Record<string, FloorId>; levels?: ReadonlyMap<string, 'UG' | 'EG' | 'OG'>; limit?: number; /** moods of a light controller (live state), for the Scenes section */ moods?: (c: LoxControl) => { id: number; name: string }[] } = {}): SearchResult {
  const terms = fold(query.trim()).split(/\s+/).filter(Boolean);
  if (!terms.length) return { rooms: [], scenes: [], groups: [], deviceCount: 0 };
  const floorOf = (r: LoxRoom) => { const id = resolveFloor(r, { overrides: o.overrides, levels: o.levels }).id; if (id === 'OTHER') return ''; return FLOOR_DEFS.find((f) => f.id === id)?.short ?? ''; };
  const rooms = model.rooms.map((r) => ({ room: r, label: displayRoomName(r.name), floor: floorOf(r), score: Math.max(...terms.map((t) => termScore(t, displayRoomName(r.name)))) }))
    .filter((r) => terms.every((t) => termScore(t, r.label) > 0)).sort((a, b) => b.score - a.score || a.label.localeCompare(b.label, 'de'));

  const hits: { c: LoxControl; hit: DeviceHit; roomUuid: string | null }[] = [];
  const scenes: SceneHit[] = [];
  for (const c of model.topLevelControls) {
    const room = model.roomLabel(c) ?? '';
    const kind = humanKind(c);
    const score = scoreControl(terms, c, room, kind, model.category(c)?.name ?? '');
    if (score > 0) hits.push({ c, hit: { control: c, score, kind }, roomUuid: c.room ?? null });
    if (c.type === 'Pushbutton' && c.details?.type === 511 && score > 0) scenes.push({ id: c.uuidAction, label: c.name, room: room || undefined, control: c, command: 'pulse', score });
  }
  // light moods are scenes too: "Wohnen · Gemütlich"
  for (const c of model.topLevelControls) {
    if (c.type !== 'LightControllerV2') continue;
    const room = model.roomLabel(c) ?? '';
    for (const m of (o.moods?.(c) ?? []).filter((x) => x.id !== MOOD_ALL_OFF && x.id !== MOOD_ALL_ON)) {
      const sc = terms.every((t) => Math.max(termScore(t, m.name), termScore(t, room) * 0.6) > 0) ? terms.reduce((a, t) => a + Math.max(termScore(t, m.name), termScore(t, room) * 0.6), 0) : 0;
      if (sc > 0) scenes.push({ id: `${c.uuidAction}:${m.id}`, label: m.name, room: room || undefined, control: c, command: `changeTo/${m.id}`, score: sc });
    }
  }
  const byRoom = new Map<string, RoomGroup>();
  for (const h of hits.sort((a, b) => b.hit.score - a.hit.score || a.c.name.localeCompare(b.c.name, 'de')).slice(0, o.limit ?? 80)) {
    const key = h.roomUuid ?? '_';
    const room = h.roomUuid ? model.roomMap.get(h.roomUuid) : undefined;
    const g = byRoom.get(key) ?? { roomUuid: h.roomUuid, label: room ? displayRoomName(room.name) : 'No room', floor: room ? floorOf(room) : '', score: 0, items: [] };
    g.items.push(h.hit);
    g.score = Math.max(g.score, h.hit.score);
    byRoom.set(key, g);
  }
  const groups = [...byRoom.values()].sort((a, b) => b.score - a.score || a.label.localeCompare(b.label, 'de'));
  return { rooms, scenes: scenes.sort((a, b) => b.score - a.score || a.label.localeCompare(b.label, 'de')).slice(0, 12), groups, deviceCount: groups.reduce((n, g) => n + g.items.length, 0) };
}

