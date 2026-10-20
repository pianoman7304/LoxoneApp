/** IRoomControllerV2 view model + command helpers (Structure File V17, "Intelligent Room Controller v2"). */
import { Commands, IRC_STEP } from './commands';
import { parseJsonArray, type StateReader } from './controls';
import type { LoxControl } from './structure';
import { addLocalDays, loxLocalToUnix, startOfLocalDay } from './tz';

export const IRC_MODES: Record<number, string> = { 0: 'Eco', 1: 'Comfort', 2: 'Building protection', 3: 'Manual', 4: 'Off' };

export interface IrcOverrideEntry { start?: number; end?: number; reason?: number; isTimer?: boolean; source?: string | null }

export interface IrcView {
  actual?: number;
  target?: number;
  comfort?: number;
  /** comfortTemperatureOffset: temporary, resets when the next comfort period ends */
  offset: number;
  /** comfort + offset: what the +/- buttons start from */
  comfortEffective?: number;
  activeMode?: number;
  modeLabel: string;
  entries: IrcOverrideEntry[];
  /** a timer started from the app (or another timer override) is running */
  timerActive: boolean;
  openWindow: boolean;
  prepare?: 'heating' | 'cooling';
  humidity?: number;
  co2?: number;
}

export function ircView(c: LoxControl, r: StateReader): IrcView {
  const n = (s: string) => r.num(c, s);
  const entries = parseJsonArray<IrcOverrideEntry>(r.text(c, 'overrideEntries'));
  const comfort = n('comfortTemperature');
  const offset = n('comfortTemperatureOffset') ?? 0;
  const prep = n('prepareState');
  const activeMode = n('activeMode');
  return {
    actual: n('tempActual'), target: n('tempTarget'), comfort, offset,
    comfortEffective: comfort === undefined ? undefined : round1(comfort + offset),
    activeMode, modeLabel: activeMode === undefined ? '–' : IRC_MODES[activeMode] ?? `Mode ${activeMode}`,
    entries,
    timerActive: entries.some((e) => e.isTimer === true),
    openWindow: (n('openWindow') ?? 0) > 0,
    prepare: prep === 1 ? 'heating' : prep === -1 ? 'cooling' : undefined,
    humidity: n('humidityActual'), co2: n('co2'),
  };
}

const round1 = (x: number) => Math.round(x * 10) / 10;

/**
 * Command for the +/- buttons: setComfortModeTemp/{comfortTemperature + comfortTemperatureOffset +/- 0.5}.
 * Always derived from the comfort setpoint, never from tempTarget (which is the Eco target in Eco mode).
 */
export function comfortStepCommand(v: Pick<IrcView, 'comfort' | 'offset'>, dir: 1 | -1): string | null {
  if (v.comfort === undefined) return null;
  return Commands.setComfortModeTemp(round1(v.comfort + v.offset + dir * IRC_STEP));
}

// ------------------------------------------------------------------ modes, timers ("until")

export interface IrcModeOption { id: number; label: string }

/**
 * Modes the user can start as a timer (`override/{modeId}/{until}`): the controller's own `details.timerModes` (ids are defined by
 * the Miniserver), labelled in one language; the three standard modes when the structure has none. Manual (3) is not part of
 * timerModes per the structure file, and needs a temperature, so it is offered separately by the UI.
 */
export function ircTimerModes(c: LoxControl): IrcModeOption[] {
  const raw = (c.details as { timerModes?: { id?: number; name?: string }[] } | undefined)?.timerModes;
  const ids = Array.isArray(raw) ? raw.map((m) => m?.id).filter((x): x is number => typeof x === 'number' && x !== 3) : [];
  const list = ids.length ? ids : [1, 0, 2];
  return list.map((id) => ({ id, label: IRC_MODES[id] ?? raw?.find((m) => m.id === id)?.name ?? `Mode ${id}` }));
}

const OVERRIDE_REASON: Record<number, string> = { 3: 'Comfort', 4: 'Eco', 5: 'Eco+', 11: 'Manual', 15: 'Paused' };

export interface IrcTimer { label: string; /** real unix seconds when the timer ends, if the Miniserver says so */ endUnix?: number }

/** The running timer that was started from an app (`isTimer`), with its end converted from Miniserver wall-clock time. */
export function activeTimer(v: Pick<IrcView, 'entries'>, tz: string): IrcTimer | null {
  const e = v.entries.find((x) => x.isTimer === true);
  if (!e) return null;
  const label = OVERRIDE_REASON[e.reason ?? -1] ?? 'Timer';
  return { label, endUnix: e.end && e.end > 0 ? loxLocalToUnix(e.end, tz) : undefined };
}

/** "1 h 20 min", "45 min", "under a minute" */
export function formatRemaining(sec: number): string {
  if (sec < 60) return 'under a minute';
  const m = Math.round(sec / 60);
  const h = Math.floor(m / 60);
  return h ? `${h} h${m % 60 ? ` ${m % 60} min` : ''}` : `${m} min`;
}

export interface OverrideDuration { key: string; label: string; endUnix: number }

/** Durations offered when starting a mode timer: 1 h, 2 h, 4 h and until 06:00 the next local morning. */
export function overrideDurations(nowUnix: number, tz: string): OverrideDuration[] {
  const tomorrow6 = addLocalDays(startOfLocalDay(nowUnix, tz), 1, tz) + 6 * 3600;
  return [
    { key: '1h', label: '1 h', endUnix: nowUnix + 3600 },
    { key: '2h', label: '2 h', endUnix: nowUnix + 2 * 3600 },
    { key: '4h', label: '4 h', endUnix: nowUnix + 4 * 3600 },
    { key: 'morning', label: 'Until morning', endUnix: Math.max(tomorrow6, nowUnix + 3600) },
  ];
}
