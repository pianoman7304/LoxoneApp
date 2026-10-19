/** IRoomControllerV2 view model + command helpers (Structure File V17, "Intelligent Room Controller v2"). */
import { Commands, IRC_STEP } from './commands';
import { parseJsonArray, type StateReader } from './controls';
import type { LoxControl } from './structure';

export const IRC_MODES: Record<number, string> = { 0: 'Economy', 1: 'Comfort', 2: 'Building protection', 3: 'Manual', 4: 'Off' };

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
