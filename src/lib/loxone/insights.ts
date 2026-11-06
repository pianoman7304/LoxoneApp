/** Information architecture of the Insights page (P1-1, R2-02): one card per room per quantity. Pure. */
import { displayRoomName } from '../house/names';
import { type SeriesDescriptor, type SeriesGroup, describeSeries, withTargets } from './statistics';
import type { LoxControl, StructureModel } from './structure';

export interface InsightItem {
  /** stable id: room uuid + group, or the control uuid for rooms-less series */
  id: string;
  roomUuid?: string;
  /** card title: the trimmed room name, else the control's name */
  title: string;
  desc: SeriesDescriptor;
  /** the setpoint of this measurement: drawn as a dashed step on the same chart, never a card of its own */
  target?: SeriesDescriptor;
}

/** a measurement quantity that has one card per room */
export const ROOM_GROUPS: SeriesGroup[] = ['temperature', 'humidity', 'co2', 'light'];

const prio = (c: LoxControl) => (c.type === 'InfoOnlyAnalog' ? 0 : c.type === 'IRoomControllerV2' ? 1 : 2);

/**
 * For each room and quantity ONE series: the room's own sensor (InfoOnlyAnalog) when there is one, otherwise the
 * room controller's actual value. The controller's setpoint becomes the dashed overlay of that card. Series without a
 * room stay one card per control. Sorted by room name.
 */
export function roomItems(model: StructureModel, group: SeriesGroup): InsightItem[] {
  type Cand = { c: LoxControl; d: SeriesDescriptor };
  const byRoom = new Map<string, Cand[]>();
  const targets = new Map<string, SeriesDescriptor>(); // room -> setpoint of its controller
  const loose: InsightItem[] = [];
  for (const c of model.topLevelControls) {
    for (const d of describeSeries(c)) {
      if (d.role === 'target') { if (d.group === group && c.room) targets.set(c.room, d); continue; }
      if ((d.group ?? 'activity') !== group) continue;
      if (!c.room) { loose.push({ id: d.key, title: c.name, desc: d }); continue; }
      (byRoom.get(c.room) ?? byRoom.set(c.room, []).get(c.room)!).push({ c, d });
    }
  }
  const out: InsightItem[] = [...loose];
  for (const [room, cands] of byRoom) {
    cands.sort((a, b) => prio(a.c) - prio(b.c) || a.c.name.localeCompare(b.c.name, 'de') || a.d.label.localeCompare(b.d.label, 'de'));
    const { d } = cands[0];
    out.push({ id: `${room}:${group}`, roomUuid: room, title: displayRoomName(model.roomMap.get(room)?.name) || cands[0].c.name, desc: d, target: targets.get(room) });
  }
  return out.sort((a, b) => a.title.localeCompare(b.title, 'de'));
}

/** energy: every series is its own card (meters have no room quantity) */
export function energyItems(model: StructureModel): InsightItem[] {
  const out: InsightItem[] = [];
  for (const c of model.topLevelControls) for (const d of describeSeries(c)) if (d.group === 'energy') out.push({ id: d.key, title: c.name, desc: d });
  return out.sort((a, b) => a.title.localeCompare(b.title, 'de') || a.desc.label.localeCompare(b.desc.label));
}

export interface ActivityLane { desc: SeriesDescriptor; label: string }
export interface ActivityRoom { id: string; title: string; lanes: ActivityLane[] }

/** Activity (lights, windows, blinds, motion, alarm) as one timeline per room with a lane per series. */
export function activityRooms(model: StructureModel): ActivityRoom[] {
  const rooms = new Map<string, ActivityRoom>();
  for (const c of model.topLevelControls) {
    for (const d of describeSeries(c)) {
      if ((d.group ?? 'activity') !== 'activity') continue;
      const key = c.room ?? '_none';
      const r = rooms.get(key) ?? { id: key, title: c.room ? displayRoomName(model.roomMap.get(c.room)?.name) || 'Room' : 'No room', lanes: [] };
      r.lanes.push({ desc: d, label: laneLabel(c, d) });
      rooms.set(key, r);
    }
  }
  return [...rooms.values()].map((r) => ({ ...r, lanes: r.lanes.sort((a, b) => a.label.localeCompare(b.label, 'de')) })).sort((a, b) => a.title.localeCompare(b.title, 'de'));
}

const laneLabel = (c: LoxControl, d: SeriesDescriptor) => (d.label === c.name || d.label.length === 0 ? c.name : `${c.name} · ${d.label}`);

/** Union of the value extents of the cards of one quantity: the shared Y axis (P1-1c). */
export function sharedExtent(extents: Iterable<[number, number]>): [number, number] | null {
  let lo = Infinity, hi = -Infinity;
  for (const [a, b] of extents) { if (Number.isFinite(a)) lo = Math.min(lo, a); if (Number.isFinite(b)) hi = Math.max(hi, b); }
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return null;
  const pad = (hi - lo || Math.abs(hi) || 1) * 0.1;
  return [lo - pad, hi + pad];
}

/** Value extent (including the min/max band) of a plotted series; null when there is no value. */
export function seriesExtent(s: { v: (number | null)[]; min?: (number | null)[]; max?: (number | null)[] }): [number, number] | null {
  let lo = Infinity, hi = -Infinity;
  const take = (arr: (number | null)[] | undefined) => { for (const v of arr ?? []) if (v !== null && Number.isFinite(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); } };
  take(s.v); take(s.min); take(s.max);
  return Number.isFinite(lo) ? [lo, hi] : null;
}

export const COMPARE_MAX = 4;

/** `true` when a range has nothing to show (no recorded value at all). */
export function isEmptySeries(s: { v: (number | null)[] }): boolean {
  return !s.v.some((v) => v !== null && Number.isFinite(v));
}

/**
 * Charts of one device page. A thermostat has no Miniserver statistics of its own, so (P0-4d) it shows the statistics-backed
 * sensors of its ROOM (temperature, humidity, CO2) with the controller's target as the dashed step; everything else shows its own series.
 */
export function deviceCharts(model: StructureModel, control: LoxControl): { desc: SeriesDescriptor; target?: SeriesDescriptor }[] {
  if (control.type === 'IRoomControllerV2' && control.room) {
    const out: { desc: SeriesDescriptor; target?: SeriesDescriptor }[] = [];
    for (const g of ['temperature', 'humidity', 'co2'] as const) {
      const it = roomItems(model, g).find((i) => i.roomUuid === control.room);
      if (it) out.push({ desc: it.desc, target: it.target });
    }
    if (out.length) return out;
  }
  return withTargets(describeSeries(control));
}

const QUANTITY: Partial<Record<SeriesGroup, string>> = { temperature: 'Temperature', humidity: 'Humidity', co2: 'CO₂', light: 'Brightness' };
/** One language for chart titles (P1-3d): the displayed quantity, never the Loxone state name ("Temperatur"). */
export function quantityLabel(d: Pick<SeriesDescriptor, 'group' | 'label'>): string { return (d.group && QUANTITY[d.group]) || ENGLISH[d.label.toLowerCase()] || d.label; }
/** the Miniserver's German state names for energy series, in the UI's language (R4-14) */
const ENGLISH: Record<string, string> = { leistung: 'Power', produktion: 'Production', erzeugung: 'Production', verbrauch: 'Consumption', bezug: 'Grid import', einspeisung: 'Feed-in' };
