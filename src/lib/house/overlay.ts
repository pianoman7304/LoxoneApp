/**
 * Pure overlay model for the House tab: what colour, badge and spoken summary each model room gets in a
 * given mode, computed from the live state of the mapped Loxone room. Framework-free and unit-tested.
 * Spec: review/2026-10-19-review-01.md section 4.7 (colours are blue/orange, never red/green; every badge has text).
 */
import { isLightControl } from '../loxone/commands';
import { type StateReader, describeControl, isLightOn } from '../loxone/controls';
import { formatValue } from '../loxone/format';
import { ircView } from '../loxone/irc';
import type { LoxControl, StructureModel } from '../loxone/structure';
import type { LoxRoomRef } from './mapping';

export type HouseMode = 'lights' | 'climate' | 'shading' | 'security';
export const HOUSE_MODES: { id: HouseMode; label: string }[] = [
  { id: 'lights', label: 'Lights' }, { id: 'climate', label: 'Climate' }, { id: 'shading', label: 'Shading' }, { id: 'security', label: 'Security' },
];

/** Semantic tint tokens; the renderers map them to CSS variables (2D) or hex (3D). */
export type TintToken = 'on' | 'cold' | 'warm' | 'neutral' | 'band-1' | 'band-2' | 'band-3' | 'band-4' | 'band-5' | 'shade' | 'warn' | 'alert';

export type BadgeIcon = 'bulb' | 'thermostat' | 'flame' | 'snow' | 'blinds' | 'window' | 'shield' | 'lock' | 'motion';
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
}

export interface OverlayInput {
  structure: StructureModel;
  read: StateReader;
  modelRooms: { id: string; displayName: string }[];
  /** model room id -> linked Loxone room */
  mapping: ReadonlyMap<string, LoxRoomRef>;
  mode: HouseMode;
}

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
const unmapped = (name: string): RoomOverlay => ({ tint: null, intensity: 0, badge: null, aria: `${name}, not linked to a Loxone room`, mapped: false });

const lightOn = (c: LoxControl, r: StateReader): boolean =>
  c.type === 'LightControllerV2' ? isLightOn(c, r) : (r.num(c, c.type === 'Dimmer' ? 'position' : 'active') ?? 0) > 0;

function lights(s: StructureModel, r: StateReader, ctrls: LoxControl[], name: string): RoomOverlay {
  const ls = ctrls.filter((c) => isLightControl(c, s.category(c)));
  const on = ls.filter((c) => lightOn(c, r)).length;
  const base = { mapped: true, pulse: false };
  if (ls.length === 0) return { ...base, tint: null, intensity: 0, badge: null, aria: `${name}, no lights` };
  if (on === 0) return { ...base, tint: null, intensity: 0, badge: null, aria: `${name}, all ${ls.length === 1 ? 'light' : 'lights'} off` };
  return { ...base, tint: 'on', intensity: 0.15 + 0.35 * (on / ls.length), badge: { icon: 'bulb', text: String(on), tone: 'on' }, aria: `${name}, ${on} of ${ls.length} ${ls.length === 1 ? 'light' : 'lights'} on` };
}

/** absolute bands for rooms without a room controller: < 18 / 18-20 / 20-23 / 23-25 / > 25 degrees */
export function absoluteBand(t: number): TintToken {
  return t < 18 ? 'band-1' : t < 20 ? 'band-2' : t < 23 ? 'band-3' : t < 25 ? 'band-4' : 'band-5';
}

function climate(r: StateReader, ctrls: LoxControl[], name: string): RoomOverlay {
  const base = { mapped: true };
  const irc = ctrls.find((c) => c.type === 'IRoomControllerV2');
  if (irc) {
    const v = ircView(irc, r);
    const fmt = irc.details?.format ?? '%.1f°';
    if (v.actual !== undefined) {
      const delta = v.target === undefined ? 0 : v.actual - v.target;
      const tint: TintToken = Math.abs(delta) < 0.25 ? 'neutral' : delta < 0 ? 'cold' : 'warm';
      const dir = v.prepare;
      const state = dir === 'heating' ? 'heating' : dir === 'cooling' ? 'cooling' : v.openWindow ? 'window open' : '';
      const text = formatValue(v.actual, fmt).text;
      return {
        ...base, tint, intensity: tint === 'neutral' ? 0.25 : clamp01(0.2 + Math.abs(delta) / 3),
        badge: { icon: dir === 'heating' ? 'flame' : dir === 'cooling' ? 'snow' : 'thermostat', text, tone: tint === 'cold' ? 'cold' : tint === 'warm' ? 'warm' : 'neutral' },
        aria: `${name}, ${text.replace('°', ' degrees')}${v.target !== undefined ? `, target ${formatValue(v.target, fmt).text.replace('°', '')}` : ''}${state ? `, ${state}` : ''}`,
      };
    }
  }
  const temps = ctrls.filter((c) => c.type === 'InfoOnlyAnalog').map((c) => ({ c, d: describeControl(c, r) })).filter((x) => x.d.sensor === 'temperature' && x.d.value !== undefined);
  if (temps.length) {
    const avg = temps.reduce((a, x) => a + x.d.value!, 0) / temps.length;
    const text = formatValue(avg, temps[0].c.details?.format ?? '%.1f°').text;
    return { ...base, tint: absoluteBand(avg), intensity: 0.45, badge: { icon: 'thermostat', text, tone: 'neutral' }, aria: `${name}, ${text.replace('°', ' degrees')}` };
  }
  return { ...base, tint: null, intensity: 0, badge: null, aria: `${name}, no temperature` };
}

function shading(r: StateReader, ctrls: LoxControl[], name: string): RoomOverlay {
  const bs = ctrls.filter((c) => c.type === 'Jalousie');
  const base = { mapped: true };
  if (!bs.length) return { ...base, tint: null, intensity: 0, badge: null, aria: `${name}, no blinds` };
  const closed = bs.reduce((a, c) => a + (r.num(c, 'position') ?? 0), 0) / bs.length * 100;
  const moving = bs.some((c) => (r.num(c, 'up') ?? 0) > 0 || (r.num(c, 'down') ?? 0) > 0);
  const auto = bs.some((c) => (r.num(c, 'autoActive') ?? 0) > 0);
  const pct = Math.round(closed);
  return {
    ...base, tint: pct > 2 ? 'shade' : null, intensity: pct > 2 ? clamp01(pct / 100) * 0.8 : 0, pulse: moving,
    badge: { icon: 'blinds', text: `${pct}%`, tone: moving ? 'moving' : 'neutral', auto },
    aria: `${name}, blinds ${pct} % closed${moving ? ', moving' : ''}${auto ? ', automatic' : ''}`,
  };
}

/** True when any alarm system of the house is armed. */
export function alarmArmed(s: StructureModel, r: StateReader): boolean {
  return s.topLevelControls.some((c) => c.type === 'Alarm' && (r.num(c, 'armed') ?? 0) > 0);
}

function security(r: StateReader, ctrls: LoxControl[], name: string, armed: boolean): RoomOverlay {
  const base = { mapped: true };
  const windows = ctrls.filter((c) => c.type === 'Window' && (r.num(c, 'position') ?? 0) > 0.01).length;
  const gates = ctrls.filter((c) => c.type === 'Gate' && (r.num(c, 'position') ?? 0) > 0.01).length;
  const open = windows + gates;
  const motion = ctrls.some((c) => c.type === 'InfoOnlyDigital' && /bewegung|motion/i.test(c.name) && (r.num(c, 'active') ?? 0) > 0);
  const alarmHere = ctrls.some((c) => c.type === 'Alarm');
  const noun = gates && !windows ? (gates === 1 ? 'gate' : 'gates') : windows && !gates ? (windows === 1 ? 'window' : 'windows') : (open === 1 ? 'opening' : 'openings');
  if (open > 0) {
    const tone = armed ? 'alert' : 'warn';
    return { ...base, tint: tone, intensity: armed ? 0.6 : 0.45, ring: motion, badge: { icon: 'window', text: `${open} open`, tone }, aria: `${name}, ${open} ${noun} open${armed ? ', alarm armed' : ''}${motion ? ', motion detected' : ''}` };
  }
  if (alarmHere) return { ...base, tint: null, intensity: 0, ring: motion, badge: { icon: 'lock', text: armed ? 'Armed' : 'Off', tone: armed ? 'on' : 'neutral' }, aria: `${name}, alarm ${armed ? 'armed' : 'disarmed'}${motion ? ', motion detected' : ''}` };
  const hasOpenable = ctrls.some((c) => c.type === 'Window' || c.type === 'Gate');
  return { ...base, tint: null, intensity: 0, ring: motion, badge: motion ? { icon: 'motion', text: 'Motion', tone: 'warn' } : null, aria: `${name}, ${hasOpenable ? `all ${windows === 0 && !ctrls.some((c) => c.type === 'Gate') ? 'windows' : 'openings'} closed` : 'nothing to monitor'}${motion ? ', motion detected' : ''}` };
}

export function computeOverlay({ structure, read, modelRooms, mapping, mode }: OverlayInput): Record<string, RoomOverlay> {
  const out: Record<string, RoomOverlay> = {};
  const armed = mode === 'security' ? alarmArmed(structure, read) : false;
  for (const m of modelRooms) {
    const lox = mapping.get(m.id);
    if (!lox) { out[m.id] = unmapped(m.displayName); continue; }
    const ctrls = structure.controlsInRoom(lox.uuid);
    const name = lox.name.trim();
    out[m.id] = mode === 'lights' ? lights(structure, read, ctrls, name) : mode === 'climate' ? climate(read, ctrls, name) : mode === 'shading' ? shading(read, ctrls, name) : security(read, ctrls, name, armed);
  }
  return out;
}

export interface LegendItem { token: TintToken | 'none'; label: string }

export function legendFor(mode: HouseMode): { title: string; items: LegendItem[] } {
  switch (mode) {
    case 'lights': return { title: 'Lights', items: [{ token: 'on', label: 'Lights on (stronger = more)' }, { token: 'none', label: 'All off' }] };
    case 'climate': return { title: 'Temperature vs. target', items: [{ token: 'cold', label: 'Colder than target' }, { token: 'neutral', label: 'On target' }, { token: 'warm', label: 'Warmer than target' }, { token: 'band-1', label: 'No controller: < 18°' }, { token: 'band-3', label: '20 – 23°' }, { token: 'band-5', label: '> 25°' }] };
    case 'shading': return { title: 'Blinds', items: [{ token: 'shade', label: 'Closed (darker = more)' }, { token: 'none', label: 'Open' }] };
    case 'security': return { title: 'Openings', items: [{ token: 'warn', label: 'Open window or gate' }, { token: 'alert', label: 'Open while the alarm is armed' }, { token: 'none', label: 'All closed' }] };
  }
}

/** One-line summary announced by aria-live when the mode or level changes. */
export function summaryLine(mode: HouseMode, overlays: Record<string, RoomOverlay>, roomIds?: string[]): string {
  const list = (roomIds ?? Object.keys(overlays)).map((id) => overlays[id]).filter((o): o is RoomOverlay => !!o && o.mapped);
  const n = (k: number, what: string) => `${k} ${k === 1 ? 'room' : 'rooms'} ${what}`;
  switch (mode) {
    case 'lights': return `Lights: ${n(list.filter((o) => o.tint === 'on').length, 'with lights on')}`;
    case 'climate': return `Climate: ${n(list.filter((o) => o.badge).length, 'with a temperature')}`;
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
