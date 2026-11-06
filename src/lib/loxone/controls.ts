/**
 * Per-control-type presentation + tap logic. Pure: takes a state reader, returns a summary.
 * Commands follow the Loxone docs: LightControllerV2 778 = off / 777 = all on, Pushbutton = pulse, etc.
 */
import { Commands } from './commands';
import { formatValue } from './format';
import { kindLabel } from './kinds';
import type { LoxControl } from './structure';

export type IconName =
  | 'bulb' | 'blinds' | 'thermostat' | 'temp' | 'humidity' | 'co2' | 'light' | 'bolt' | 'sun' | 'window' | 'gate' | 'shield'
  | 'button' | 'text' | 'plug' | 'motion' | 'info' | 'dimmer' | 'home' | 'speaker';

export type SensorKind = 'temperature' | 'humidity' | 'co2' | 'light' | 'power' | 'energy' | 'other';

export interface StateReader {
  num(c: LoxControl, name: string): number | undefined;
  text(c: LoxControl, name: string): string | undefined;
  /** true when the state has a value in the store (P0-1). A reader without it counts every state as known. */
  has?(c: LoxControl, name: string): boolean;
}

export interface Mood { id: number; name: string; shortName?: string }

export interface ControlSummary {
  kind: string;
  icon: IconName;
  /** headline value ("21.5°", "Off", "60%") */
  primary: string;
  secondary?: string;
  active: boolean;
  /** semantic tone for the card accent */
  tone: 'neutral' | 'on' | 'warn' | 'alert' | 'moving';
  /** what a tap on the card does; null = opens the detail instead. Only lights, switches, dimmers and pushbuttons have one (P0-3). */
  tap: { command: string; label: string } | null;
  sensor?: SensorKind;
  value?: number;
  unit?: string;
  /** the control's own primary state has a value. When false, `primary` is "–" and nothing else is claimed (P0-1). */
  known: boolean;
}

/** The state whose value decides what a control's headline says. A type that is not listed has nothing to wait for. */
const PRIMARY_STATE: Record<string, string> = {
  LightControllerV2: 'activeMoods', LightController: 'active', Switch: 'active', TimedSwitch: 'active', Pushbutton: 'active', Dimmer: 'position',
  Jalousie: 'position', Window: 'position', Gate: 'position', Alarm: 'armed', IRoomControllerV2: 'tempActual', Meter: 'actual',
  InfoOnlyAnalog: 'value', InfoOnlyDigital: 'active', TextState: 'textAndIcon',
};
export const primaryStateName = (c: LoxControl): string | undefined => (c.states && PRIMARY_STATE[c.type] && c.states[PRIMARY_STATE[c.type]] ? PRIMARY_STATE[c.type] : undefined);

/** P0-1: true once the control's own primary state has a value. Before that "Off", "Open" or "Closed" would be a made-up fact. */
export function isKnown(c: LoxControl, r: StateReader): boolean {
  const n = primaryStateName(c);
  return !n || !r.has || r.has(c, n);
}

export interface ConfirmSpec { title: string; body: string; confirmLabel: string; danger?: boolean }

/** Names of controls that open a way in (door, gate, garage). A doorbell is not one. */
const OPENER_NAME = /tor\b|tore\b|tür|tuer|garage|door|gate|einfahrt|eingang|entrance|öffner|oeffner|opener/i;
const NOT_OPENER = /klingel|bell|gong|status|kontakt|contact|sensor|melder/i;
export const isOpenerName = (name: string): boolean => OPENER_NAME.test(name) && !NOT_OPENER.test(name);

/**
 * P0-3: commands that open a way in or switch the alarm off need an explicit confirmation, unless the control is secured:
 * then the visualization password is the confirmation. Returns null for every other command (closing a gate, arming, lights ...).
 */
export function confirmationFor(c: LoxControl, command: string): ConfirmSpec | null {
  if (c.isSecured) return null;
  const cmd = command.toLowerCase();
  const name = c.name.trim();
  switch (c.type) {
    case 'Gate':
    case 'CentralGate':
      if (/^(open|forceopen|partiallyopen)(\/|$)/.test(cmd)) return { title: `Open ${name}?`, body: 'The gate starts moving immediately. Make sure the way is clear.', confirmLabel: 'Open' };
      return null;
    case 'Pushbutton':
    case 'Switch':
    case 'TimedSwitch':
      if (isOpenerName(name) && /^(pulse|on)$/.test(cmd)) return { title: `Open ${name}?`, body: 'This sends the door or gate opener signal immediately.', confirmLabel: 'Open' };
      return null;
    case 'Alarm':
    case 'CentralAlarm':
      if (cmd === 'off') return { title: `Disarm ${name}?`, body: 'The alarm system is switched off immediately.', confirmLabel: 'Disarm', danger: true };
      return null;
    default: return null;
  }
}

export function parseJsonArray<T = unknown>(s: string | undefined): T[] {
  if (!s) return [];
  try { const v = JSON.parse(s); return Array.isArray(v) ? v : []; } catch { return []; }
}

export function moodsOf(c: LoxControl, r: StateReader): Mood[] {
  return parseJsonArray<Mood>(r.text(c, 'moodList')).filter((m) => m && typeof m.id === 'number');
}

export function activeMoodIds(c: LoxControl, r: StateReader): number[] {
  return parseJsonArray<number>(r.text(c, 'activeMoods')).map(Number);
}

export function isLightOn(c: LoxControl, r: StateReader): boolean {
  const ids = activeMoodIds(c, r);
  return ids.length > 0 && !ids.includes(778);
}

export function sensorKindOf(c: LoxControl): SensorKind {
  const f = c.details?.format ?? '';
  const n = c.name.toLowerCase();
  if (/°/.test(f) || /temp/.test(n)) return 'temperature';
  if (/ppm/i.test(f) || /co2|co₂/.test(n)) return 'co2';
  if (/%/.test(f) && /feucht|humid/.test(n)) return 'humidity';
  if (/lx/i.test(f) || /helligkeit|lux/.test(n)) return 'light';
  if (/%/.test(f)) return 'humidity';
  return 'other';
}

const sensorIcon: Record<SensorKind, IconName> = { temperature: 'temp', humidity: 'humidity', co2: 'co2', light: 'light', power: 'bolt', energy: 'bolt', other: 'info' };

export function describeControl(c: LoxControl, r: StateReader): ControlSummary {
  if (!isKnown(c, r)) return { kind: c.type, icon: describeKnown(c, r).icon, active: false, tone: 'neutral', tap: null, primary: '–', known: false };
  return describeKnown(c, r);
}

function describeKnown(c: LoxControl, r: StateReader): ControlSummary {
  const base = { kind: c.type, known: true, active: false, tone: 'neutral' as const, tap: null as ControlSummary['tap'] };
  switch (c.type) {
    case 'LightControllerV2': {
      const moods = moodsOf(c, r);
      const ids = activeMoodIds(c, r);
      const on = isLightOn(c, r);
      const names = ids.map((id) => moods.find((m) => m.id === id)?.name).filter(Boolean) as string[];
      return { ...base, icon: 'bulb', active: on, tone: on ? 'on' : 'neutral', primary: on ? names.join(' + ') || 'On' : 'Off', tap: { command: on ? Commands.lightOff : Commands.lightAllOn, label: on ? 'Turn off' : 'Turn on' } };
    }
    case 'LightController':
    case 'Switch':
    case 'TimedSwitch': {
      const on = (r.num(c, 'active') ?? 0) > 0;
      return { ...base, icon: c.type === 'Switch' && /steckdose|plug/i.test(c.name) ? 'plug' : 'bulb', active: on, tone: on ? 'on' : 'neutral', primary: on ? 'On' : 'Off', tap: { command: on ? Commands.off : Commands.on, label: on ? 'Turn off' : 'Turn on' } };
    }
    case 'Dimmer': {
      const p = r.num(c, 'position') ?? 0;
      const on = p > 0;
      return { ...base, icon: 'dimmer', active: on, tone: on ? 'on' : 'neutral', primary: on ? `${Math.round(p)}%` : 'Off', value: p, tap: { command: on ? Commands.off : Commands.on, label: on ? 'Turn off' : 'Turn on' } };
    }
    case 'Pushbutton':
      return { ...base, icon: 'button', primary: (r.num(c, 'active') ?? 0) > 0 ? 'Pressed' : 'Push', tap: { command: Commands.pulse, label: 'Push' } };
    case 'Jalousie': {
      const pos = r.num(c, 'position') ?? 0;
      const up = (r.num(c, 'up') ?? 0) > 0, down = (r.num(c, 'down') ?? 0) > 0;
      const moving = up || down;
      const closed = Math.round(pos * 100);
      const primary = moving ? (up ? 'Opening…' : 'Closing…') : closed <= 2 ? 'Open' : closed >= 98 ? 'Closed' : `${closed}% closed`;
      return { ...base, icon: 'blinds', active: closed > 2, tone: moving ? 'moving' : 'neutral', primary, value: pos,
        secondary: (r.num(c, 'autoActive') ?? 0) > 0 ? 'Auto' : undefined };
    }
    case 'Window': {
      const pos = r.num(c, 'position') ?? 0;
      const dir = r.num(c, 'direction') ?? 0;
      return { ...base, icon: 'window', active: pos > 0, tone: dir !== 0 ? 'moving' : pos > 0 ? 'warn' : 'neutral', primary: dir !== 0 ? 'Moving…' : pos <= 0.01 ? 'Closed' : pos >= 0.99 ? 'Open' : `${Math.round(pos * 100)}% open`, value: pos };
    }
    case 'Gate': {
      const pos = r.num(c, 'position') ?? 0;
      const act = r.num(c, 'active') ?? 0;
      return { ...base, icon: 'gate', active: pos > 0, tone: act !== 0 ? 'moving' : pos > 0 ? 'warn' : 'neutral', primary: act > 0 ? 'Opening…' : act < 0 ? 'Closing…' : pos <= 0.01 ? 'Closed' : pos >= 0.99 ? 'Open' : `${Math.round(pos * 100)}% open`, value: pos };
    }
    case 'Alarm': {
      const armed = (r.num(c, 'armed') ?? 0) > 0;
      const lvl = r.num(c, 'level') ?? 0;
      return { ...base, icon: 'shield', active: armed, tone: lvl > 0 ? 'alert' : armed ? 'on' : 'neutral', primary: lvl > 0 ? 'ALARM' : armed ? 'Armed' : 'Disarmed' };
    }
    case 'IRoomControllerV2': {
      const act = r.num(c, 'tempActual'), tgt = r.num(c, 'tempTarget');
      const f = c.details?.format ?? '%.1f°';
      const win = (r.num(c, 'openWindow') ?? 0) > 0;
      return { ...base, icon: 'thermostat', active: false, tone: win ? 'warn' : 'neutral', primary: formatValue(act, f).text, secondary: tgt !== undefined ? `Target ${formatValue(tgt, f).text}` : undefined, value: act, sensor: 'temperature', unit: formatValue(act, f).unit };
    }
    case 'Meter': {
      const actual = r.num(c, 'actual');
      const f = c.details?.actualFormat ?? '%.2f kW';
      const tot = r.num(c, 'total');
      return { ...base, icon: 'bolt', primary: formatValue(actual, f).text, secondary: tot !== undefined ? formatValue(tot, c.details?.totalFormat ?? '%.1f kWh').text : undefined, value: actual, sensor: 'power', unit: formatValue(actual, f).unit };
    }
    case 'InfoOnlyAnalog': {
      const v = r.num(c, 'value');
      const kind = sensorKindOf(c);
      const fm = formatValue(v, c.details?.format);
      const co2warn = kind === 'co2' && (v ?? 0) > 1000;
      return { ...base, icon: sensorIcon[kind], primary: fm.text, value: v, sensor: kind, unit: fm.unit, tone: co2warn ? 'warn' : 'neutral', secondary: co2warn ? 'Ventilate' : undefined };
    }
    case 'InfoOnlyDigital': {
      const on = (r.num(c, 'active') ?? 0) > 0;
      const t = c.details?.text as { on?: string; off?: string } | undefined;
      return { ...base, icon: /bewegung|motion/i.test(c.name) ? 'motion' : 'info', active: on, tone: on ? 'on' : 'neutral', primary: on ? t?.on ?? 'On' : t?.off ?? 'Off' };
    }
    case 'TextState':
      return { ...base, icon: 'text', primary: r.text(c, 'textAndIcon') ?? '–' };
    case 'CentralLightController': return { ...base, icon: 'bulb', primary: kindLabel(c.type) };
    case 'CentralJalousie': return { ...base, icon: 'blinds', primary: kindLabel(c.type) };
    case 'CentralGate': return { ...base, icon: 'gate', primary: kindLabel(c.type) };
    case 'CentralAlarm': return { ...base, icon: 'shield', primary: kindLabel(c.type) };
    case 'CentralWindow': return { ...base, icon: 'window', primary: kindLabel(c.type) };
    default:
      // never the raw type name ("EnergyManager2") as UI copy: a human kind, the type itself is an expert detail (P1-1e)
      return { ...base, icon: 'info', primary: kindLabel(c.type) };
  }
}

/** Controls whose state can be charted without statistics (a numeric main value) */
export function hasNumericValue(c: LoxControl): boolean {
  return c.type === 'InfoOnlyAnalog' || c.type === 'Meter' || c.type === 'IRoomControllerV2';
}
