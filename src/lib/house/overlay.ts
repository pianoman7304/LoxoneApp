/**
 * Pure overlay model for the House tab: what colour, badge and spoken summary each model room gets in a
 * given mode, computed from the live state of the mapped Loxone room. Framework-free and unit-tested.
 * Spec: review/2026-10-19-review-01.md section 4.7 (colours are blue/orange, never red/green; every badge has text).
 */
import { isLightControl } from '../loxone/commands';
import { type StateReader, describeControl, isKnown, isLightOn } from '../loxone/controls';
import { formatValue } from '../loxone/format';
import { ircView } from '../loxone/irc';
import { openingsOf } from '../loxone/openings';
import { isContactSensor } from '../loxone/openings';
import type { LoxCategory, LoxControl, StructureModel } from '../loxone/structure';
import type { LoxRoomRef } from './mapping';
import { displayRoomName } from './names';

export type HouseMode = 'lights' | 'climate' | 'air' | 'shading' | 'security';
export const HOUSE_MODES: { id: HouseMode; label: string }[] = [
  { id: 'lights', label: 'Lights' }, { id: 'climate', label: 'Climate' }, { id: 'air', label: 'Air' }, { id: 'shading', label: 'Shading' }, { id: 'security', label: 'Security' },
];

/** Semantic tint tokens; the renderers map them to CSS variables (2D) or hex (3D). */
export type TintToken = 'good' | 'fine' | 'on' | 'cold' | 'warm' | 'neutral' | 'band-1' | 'band-2' | 'band-3' | 'band-4' | 'band-5' | 'shade' | 'warn' | 'alert';

export type BadgeIcon = 'bulb' | 'thermostat' | 'flame' | 'snow' | 'blinds' | 'window' | 'shield' | 'lock' | 'motion' | 'co2' | 'humidity';
export interface Badge { icon: BadgeIcon; text: string; tone: 'neutral' | 'on' | 'warn' | 'alert' | 'moving' | 'cold' | 'warm'; /** little "A" dot for automatic blinds */ auto?: boolean }

export interface RoomOverlay {
  tint: TintToken | null;
  /** 0..1, how strong the tint is */
  intensity: number;
  badge: Badge | null;
  /** spoken / aria text, always the full sentence ("Wohnen, 2 of 3 lights on") */
  aria: string;
  /** the model room is linked to a Loxone room */
  mapped: boolean;
  /** something is moving (blinds): the renderer may pulse unless reduced motion is on */
  pulse?: boolean;
  /** recent motion (security mode): a 3 s ring */
  ring?: boolean;
  /** the mode's number for this room (lights on, degrees, ppm, % closed, openings): feeds the per-level summaries */
  value?: number;
  /**
   * A coloured OUTLINE instead of a fill (P0-5): the room has humidity but no CO₂ reading. The fill ramp belongs to CO₂ alone, so a
   * room without a CO₂ sensor can never read as "fresh air"; the outline says "humidity" and the badge carries the number.
   */
  outline?: TintToken | null;
  /** another model room of the same Loxone room carries the badge: this one only shows a lighter tint (P1-5d) */
  linked?: boolean;
}

export interface OverlayInput {
  structure: StructureModel;
  read: StateReader;
  modelRooms: { id: string; displayName: string; areaM2?: number }[];
  /** model room id -> linked Loxone room */
  mapping: ReadonlyMap<string, LoxRoomRef>;
  mode: HouseMode;
}

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
const unmapped = (name: string): RoomOverlay => ({ tint: null, intensity: 0, badge: null, aria: `${name}, not linked to a Loxone room`, mapped: false });

/** P0-1: a room whose relevant controls have not all reported their own state yet says so, with no tint and no badge */
const waiting = (name: string): RoomOverlay => ({ tint: null, intensity: 0, badge: null, aria: `${name}, waiting for data`, mapped: true });
const anyUnknown = (ctrls: LoxControl[], r: StateReader): boolean => ctrls.some((c) => !isKnown(c, r));

const lightOn = (c: LoxControl, r: StateReader): boolean =>
  c.type === 'LightControllerV2' ? isLightOn(c, r) : (r.num(c, c.type === 'Dimmer' ? 'position' : 'active') ?? 0) > 0;

function lights(s: StructureModel, r: StateReader, ctrls: LoxControl[], name: string): RoomOverlay {
  const ls = ctrls.filter((c) => isLightControl(c, s.category(c)));
  const on = ls.filter((c) => lightOn(c, r)).length;
  const base = { mapped: true, pulse: false };
  if (anyUnknown(ls, r)) return waiting(name);
  if (ls.length === 0) return { ...base, tint: null, intensity: 0, badge: null, aria: `${name}, no lights` };
  if (on === 0) return { ...base, tint: null, intensity: 0, badge: null, aria: `${name}, all ${ls.length === 1 ? 'light' : 'lights'} off` };
  return { ...base, tint: 'on', intensity: 0.15 + 0.35 * (on / ls.length), badge: { icon: 'bulb', text: `${on} on`, tone: 'on' }, value: on, aria: `${name}, ${on} of ${ls.length} ${ls.length === 1 ? 'light' : 'lights'} on` };
}

/** absolute bands for rooms without a room controller: < 18 / 18-20 / 20-23 / 23-25 / > 25 degrees */
export function absoluteBand(t: number): TintToken {
  return t < 18 ? 'band-1' : t < 20 ? 'band-2' : t < 23 ? 'band-3' : t < 25 ? 'band-4' : 'band-5';
}

/** Relative to the target on the SAME ramp: <= -1.5 / -1.5..-0.5 / +-0.5 / +0.5..1.5 / >= +1.5 K. */
export function relativeBand(delta: number): TintToken {
  return delta <= -1.5 ? 'band-1' : delta < -0.5 ? 'band-2' : delta <= 0.5 ? 'band-3' : delta < 1.5 ? 'band-4' : 'band-5';
}

function climate(r: StateReader, ctrls: LoxControl[], name: string): RoomOverlay {
  const base = { mapped: true };
  const irc = ctrls.find((c) => c.type === 'IRoomControllerV2');
  if (irc) {
    const v = ircView(irc, r);
    const fmt = irc.details?.format ?? '%.1f°';
    if (v.actual !== undefined) {
      const delta = v.target === undefined ? 0 : v.actual - v.target;
      const tint: TintToken = v.target === undefined ? absoluteBand(v.actual) : relativeBand(delta);
      const dir = v.prepare;
      const state = dir === 'heating' ? 'heating' : dir === 'cooling' ? 'cooling' : v.openWindow ? 'window open' : '';
      const text = formatValue(v.actual, fmt).text;
      return {
        ...base, tint, intensity: 0.5, value: v.actual,
        badge: { icon: dir === 'heating' ? 'flame' : dir === 'cooling' ? 'snow' : 'thermostat', text, tone: delta < -0.25 ? 'cold' : delta > 0.25 ? 'warm' : 'neutral' },
        aria: `${name}, ${text.replace('°', ' degrees')}${v.target !== undefined ? `, target ${formatValue(v.target, fmt).text.replace('°', '')}` : ''}${state ? `, ${state}` : ''}`,
      };
    }
  }
  const temps = ctrls.filter((c) => c.type === 'InfoOnlyAnalog').map((c) => ({ c, d: describeControl(c, r) })).filter((x) => x.d.sensor === 'temperature' && x.d.value !== undefined);
  if (temps.length) {
    const avg = temps.reduce((a, x) => a + x.d.value!, 0) / temps.length;
    const text = formatValue(avg, temps[0].c.details?.format ?? '%.1f°').text;
    return { ...base, tint: absoluteBand(avg), intensity: 0.5, value: avg, badge: { icon: 'thermostat', text, tone: 'neutral' }, aria: `${name}, ${text.replace('°', ' degrees')}` };
  }
  return { ...base, tint: null, intensity: 0, badge: null, aria: `${name}, no temperature` };
}

/** CO2 bands (ppm): < 800 fresh, 800-1000 fine, 1000-1400 stuffy, > 1400 poor */
export function co2Band(ppm: number): { tint: TintToken; word: string; tone: Badge['tone'] } {
  return ppm < 800 ? { tint: 'good', word: 'fresh', tone: 'neutral' } : ppm < 1000 ? { tint: 'fine', word: 'fine', tone: 'neutral' } : ppm < 1400 ? { tint: 'warn', word: 'stuffy', tone: 'warn' } : { tint: 'alert', word: 'poor', tone: 'alert' };
}

/** humidity: 40-60 % comfortable, 30-40 / 60-70 acceptable, otherwise too dry or too humid */
export function humidityBand(pct: number): { tint: TintToken; word: string; tone: Badge['tone'] } {
  return pct >= 40 && pct <= 60 ? { tint: 'good', word: 'comfortable', tone: 'neutral' } : pct >= 30 && pct <= 70 ? { tint: 'band-4', word: pct < 40 ? 'a bit dry' : 'a bit humid', tone: 'neutral' } : { tint: 'warn', word: pct < 30 ? 'too dry' : 'too humid', tone: 'warn' };
}

function air(r: StateReader, ctrls: LoxControl[], name: string): RoomOverlay {
  const base = { mapped: true };
  let co2: number | undefined, hum: number | undefined;
  for (const c of ctrls) {
    if (c.type === 'InfoOnlyAnalog') {
      const d = describeControl(c, r);
      if (d.sensor === 'co2' && d.value !== undefined) co2 = Math.max(co2 ?? 0, d.value);
      else if (d.sensor === 'humidity' && d.value !== undefined) hum = d.value;
    } else if (c.type === 'IRoomControllerV2') {
      const v = ircView(c, r);
      if (v.co2 !== undefined) co2 = Math.max(co2 ?? 0, v.co2);
      if (v.humidity !== undefined && hum === undefined) hum = v.humidity;
    }
  }
  if (co2 === undefined && hum === undefined) return { ...base, tint: null, intensity: 0, badge: null, aria: `${name}, no air sensor` };
  // units on every number: "1153 ppm · 52 %"
  const parts: string[] = [];
  if (co2 !== undefined) parts.push(`${Math.round(co2)} ppm`);
  if (hum !== undefined) parts.push(`${Math.round(hum)} %`);
  const c = co2 !== undefined ? co2Band(co2) : null, h = hum !== undefined ? humidityBand(hum) : null;
  const said = [co2 !== undefined ? `${Math.round(co2)} ppm CO2, ${c!.word}` : '', hum !== undefined ? `${Math.round(hum)} percent humidity, ${h!.word}${co2 === undefined ? ', no CO2 sensor' : ''}` : ''].filter(Boolean).join('; ');
  // the FILL is CO2 only. Humidity is an outline (and part of the badge), never a fill colour.
  const outline: TintToken | null = h ? (h.tone === 'warn' ? 'warn' : h.tint === 'good' ? 'good' : 'neutral') : null;
  const badge: Badge = { icon: co2 !== undefined ? 'co2' : 'humidity', text: parts.join(' · '), tone: c ? c.tone : h!.tone };
  if (!c) return { ...base, tint: null, intensity: 0, outline, value: hum, badge, aria: `${name}, ${said}` };
  return { ...base, tint: c.tint, intensity: c.tint === 'good' ? 0.45 : 0.55, outline, value: co2, badge, aria: `${name}, ${said}` };
}

function shading(r: StateReader, ctrls: LoxControl[], name: string): RoomOverlay {
  const bs = ctrls.filter((c) => c.type === 'Jalousie');
  const base = { mapped: true };
  if (!bs.length) return { ...base, tint: null, intensity: 0, badge: null, aria: `${name}, no blinds` };
  if (anyUnknown(bs, r)) return waiting(name);
  const closed = bs.reduce((a, c) => a + (r.num(c, 'position') ?? 0), 0) / bs.length * 100;
  const moving = bs.some((c) => (r.num(c, 'up') ?? 0) > 0 || (r.num(c, 'down') ?? 0) > 0);
  const auto = bs.some((c) => (r.num(c, 'autoActive') ?? 0) > 0);
  const pct = Math.round(closed);
  return {
    ...base, tint: pct > 2 ? 'shade' : null, intensity: pct > 2 ? clamp01(pct / 100) * 0.8 : 0, pulse: moving,
    value: pct, badge: { icon: 'blinds', text: `${pct}%`, tone: moving ? 'moving' : 'neutral', auto },
    aria: `${name}, blinds ${pct} % closed${moving ? ', moving' : ''}${auto ? ', automatic' : ''}`,
  };
}

/** True when any alarm system of the house is armed. */
export function alarmArmed(s: StructureModel, r: StateReader): boolean {
  return s.topLevelControls.some((c) => c.type === 'Alarm' && (r.num(c, 'armed') ?? 0) > 0);
}

function security(r: StateReader, ctrls: LoxControl[], name: string, armed: boolean, catOf: (c: LoxControl) => LoxCategory | undefined): RoomOverlay {
  const base = { mapped: true };
  if (anyUnknown(ctrls.filter((c) => c.type === 'Window' || c.type === 'Gate' || c.type === 'Alarm' || isContactSensor(c, catOf(c))), r)) return waiting(name);
  const o = openingsOf(ctrls, r, catOf);
  const windows = o.windows + o.contacts, gates = o.gates, open = o.total;
  const motion = ctrls.some((c) => c.type === 'InfoOnlyDigital' && /bewegung|motion/i.test(c.name) && (r.num(c, 'active') ?? 0) > 0);
  const alarmHere = ctrls.some((c) => c.type === 'Alarm');
  const noun = gates && !windows ? (gates === 1 ? 'gate' : 'gates') : windows && !gates ? (windows === 1 ? 'window' : 'windows') : (open === 1 ? 'opening' : 'openings');
  if (open > 0) {
    const tone = armed ? 'alert' : 'warn';
    return { ...base, tint: tone, intensity: armed ? 0.6 : 0.45, ring: motion, value: open, badge: { icon: 'window', text: `${open} open`, tone }, aria: `${name}, ${open} ${noun} open${armed ? ', alarm armed' : ''}${motion ? ', motion detected' : ''}` };
  }
  if (alarmHere) return { ...base, tint: null, intensity: 0, ring: motion, value: 0, badge: { icon: 'lock', text: armed ? 'Armed' : 'Off', tone: armed ? 'on' : 'neutral' }, aria: `${name}, alarm ${armed ? 'armed' : 'disarmed'}${motion ? ', motion detected' : ''}` };
  const hasOpenable = ctrls.some((c) => c.type === 'Window' || c.type === 'Gate' || c.type === 'WindowMonitor' || isContactSensor(c, catOf(c)));
  return { ...base, tint: null, intensity: 0, ring: motion, value: 0, badge: motion ? { icon: 'motion', text: 'Motion', tone: 'warn' } : null, aria: `${name}, ${hasOpenable ? `all ${windows === 0 && !ctrls.some((c) => c.type === 'Gate') ? 'windows' : 'openings'} closed` : 'nothing to monitor'}${motion ? ', motion detected' : ''}` };
}

export function computeOverlay({ structure, read, modelRooms, mapping, mode }: OverlayInput): Record<string, RoomOverlay> {
  const out: Record<string, RoomOverlay> = {};
  const armed = mode === 'security' ? alarmArmed(structure, read) : false;
  const catOf = (c: LoxControl) => structure.category(c);
  for (const m of modelRooms) {
    const lox = mapping.get(m.id);
    if (!lox) { out[m.id] = unmapped(m.displayName); continue; }
    const ctrls = structure.controlsInRoom(lox.uuid);
    const name = displayRoomName(lox.name);
    out[m.id] = mode === 'lights' ? lights(structure, read, ctrls, name) : mode === 'climate' ? climate(read, ctrls, name) : mode === 'air' ? air(read, ctrls, name)
      : mode === 'shading' ? shading(read, ctrls, name) : security(read, ctrls, name, armed, catOf);
  }
  // several model rooms linked to one Loxone room (Büro + Geräte): the badge appears once, on the largest; the others get a lighter tint
  const byLox = new Map<string, { id: string; area: number }[]>();
  for (const m of modelRooms) { const l = mapping.get(m.id); if (l) (byLox.get(l.uuid) ?? byLox.set(l.uuid, []).get(l.uuid)!).push({ id: m.id, area: m.areaM2 ?? 0 }); }
  for (const group of byLox.values()) {
    if (group.length < 2) continue;
    const primary = [...group].sort((a, b) => b.area - a.area || a.id.localeCompare(b.id))[0];
    for (const g of group) if (g.id !== primary.id) out[g.id] = { ...out[primary.id], badge: null, linked: true, intensity: out[primary.id].intensity * 0.6, pulse: false, ring: false, aria: `${modelRooms.find((m) => m.id === g.id)!.displayName}, same room as ${displayRoomName(mapping.get(g.id)!.name)}: ${out[primary.id].aria}` };
  }
  return out;
}

/** `kind: 'outline'` swatches are hollow; `heading` items are group titles inside the legend row */
export interface LegendItem { token: TintToken | 'none'; label: string; kind?: 'fill' | 'outline' | 'heading' }

export function legendFor(mode: HouseMode): { title: string; note?: string; items: LegendItem[] } {
  switch (mode) {
    case 'lights': return { title: 'Lights', items: [{ token: 'on', label: 'On (stronger = more)' }, { token: 'none', label: 'All off' }] };
    case 'climate': return { title: 'Temperature', note: 'Relative to the target where a controller exists, otherwise absolute (18 / 20 / 23 / 25°)', items: [{ token: 'band-1', label: 'Very cold' }, { token: 'band-2', label: 'Cool' }, { token: 'band-3', label: 'On target' }, { token: 'band-4', label: 'Warm' }, { token: 'band-5', label: 'Very warm' }] };
    case 'air': return {
      title: 'Air', note: 'Fill = CO₂ in ppm. Outline = humidity in % (rooms without a CO₂ sensor have no fill).',
      items: [
        { token: 'none', kind: 'heading', label: 'CO₂ fill' },
        { token: 'good', label: '< 800 fresh' }, { token: 'fine', label: '800–1000 fine' }, { token: 'warn', label: '1000–1400 stuffy' }, { token: 'alert', label: '> 1400 poor' },
        { token: 'none', kind: 'heading', label: 'Humidity outline' },
        { token: 'good', kind: 'outline', label: '40–60 % comfortable' }, { token: 'warn', kind: 'outline', label: 'too dry / humid' },
      ],
    };
    case 'shading': return { title: 'Blinds', items: [{ token: 'shade', label: 'Closed (darker = more)' }, { token: 'none', label: 'Open' }] };
    case 'security': return { title: 'Openings', items: [{ token: 'warn', label: 'Window, door or gate open' }, { token: 'alert', label: 'Open while armed' }, { token: 'none', label: 'All closed' }] };
  }
}

/** The per-level chip of the "All" overview ("OG · 2 on", "EG · 21.3°"), from the numbers of the level's rooms. */
export function levelSummary(mode: HouseMode, overlays: Record<string, RoomOverlay>, roomIds: string[]): string {
  const list = roomIds.map((id) => overlays[id]).filter((o): o is RoomOverlay => !!o && o.mapped && !o.linked);
  const vals = list.flatMap((o) => (o.value !== undefined ? [o.value] : []));
  const sum = vals.reduce((a, b) => a + b, 0);
  switch (mode) {
    case 'lights': return sum ? `${sum} ${sum === 1 ? 'light' : 'lights'} on` : 'lights off';
    case 'climate': return vals.length ? `${(sum / vals.length).toFixed(1)}° avg` : 'no data';
    case 'air': { const max = Math.max(...vals, 0); return vals.length ? (max > 100 ? `${Math.round(max)} ppm max` : `${Math.round(max)} % humidity`) : 'no data'; }
    case 'shading': return vals.length ? `${Math.round(sum / vals.length)}% closed` : 'no blinds';
    case 'security': return sum ? `${sum} open` : 'all closed';
  }
}

/** One-line summary announced by aria-live when the mode or level changes. */
export function summaryLine(mode: HouseMode, overlays: Record<string, RoomOverlay>, roomIds?: string[]): string {
  const list = (roomIds ?? Object.keys(overlays)).map((id) => overlays[id]).filter((o): o is RoomOverlay => !!o && o.mapped);
  const n = (k: number, what: string) => `${k} ${k === 1 ? 'room' : 'rooms'} ${what}`;
  switch (mode) {
    case 'lights': return `Lights: ${n(list.filter((o) => o.tint === 'on').length, 'with lights on')}`;
    case 'climate': return `Climate: ${n(list.filter((o) => o.badge).length, 'with a temperature')}`;
    case 'air': return `Air: ${n(list.filter((o) => o.badge).length, 'with an air sensor')}`;
    case 'shading': return `Shading: ${n(list.filter((o) => o.tint === 'shade').length, 'with closed blinds')}`;
    case 'security': return `Security: ${n(list.filter((o) => o.tint === 'warn' || o.tint === 'alert').length, 'with something open')}`;
  }
}

/** Fewer than half of the Loxone rooms that contain controls are mapped: show the onboarding card. */
export function needsMappingOnboarding(structure: StructureModel, mapped: ReadonlyMap<string, LoxRoomRef>): boolean {
  const withControls = structure.rooms.filter((r) => structure.controlsInRoom(r.uuid).length > 0);
  if (withControls.length === 0) return false;
  const linked = new Set([...mapped.values()].map((l) => l.uuid));
  return withControls.filter((r) => linked.has(r.uuid)).length < withControls.length * 0.5;
}
