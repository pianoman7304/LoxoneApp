import type { LoxCategory, LoxControl } from './structure';

export const ioCommand = (uuid: string, cmd: string) => `jdev/sps/io/${uuid}/${cmd}`;

/** LightControllerV2 mood ids: 778 = all off, 777 = all on. 0 is "off" for other controls only. */
export const MOOD_ALL_OFF = 778;
export const MOOD_ALL_ON = 777;

export const Commands = {
  pulse: 'pulse',
  on: 'on',
  off: 'off',
  lightOff: `changeTo/${MOOD_ALL_OFF}`,
  lightAllOn: `changeTo/${MOOD_ALL_ON}`,
  mood: (id: number | string) => `changeTo/${id}`,
  /** jog: moves while "on" and stops with "off" (spec: open/on, open/off, close/on, close/off) */
  windowJogOpen: 'open/on', windowJogOpenStop: 'open/off', windowJogClose: 'close/on', windowJogCloseStop: 'close/off',
  windowFullOpen: 'fullopen', windowFullClose: 'fullclose', windowStop: 'stop',
  windowTo: (pct: number) => `moveToPosition/${Math.round(Math.min(100, Math.max(0, pct)))}`,
  gateOpen: 'open', gateClose: 'close', gateStop: 'stop',
  /** `up`/`down` run until `UpOff`/`DownOff` (spec), they are jog commands */
  blindUp: 'FullUp', blindDown: 'FullDown', blindJogUp: 'up', blindJogUpStop: 'UpOff', blindJogDown: 'down', blindJogDownStop: 'DownOff',
  blindStop: 'stop', blindShade: 'shade', blindAuto: 'auto', blindNoAuto: 'NoAuto',
  blindPosition: (pct: number) => `manualPosition/${Math.round(Math.min(100, Math.max(0, pct)))}`,
  blindSlats: (pct: number) => `manualLamelle/${Math.round(Math.min(100, Math.max(0, pct)))}`,
  alarmQuit: 'quit',
  dim: (pct: number) => String(Math.round(Math.min(100, Math.max(0, pct)))),
  /**
   * IRoomControllerV2 (Structure File V17): TEMPORARY comfort change, reset by the Miniserver when the
   * next scheduled comfort period ends. Value = comfortTemperature + comfortTemperatureOffset +/- step.
   * Deliberately NOT `setComfortTemperature` (that rewrites the heating schedule permanently).
   */
  setComfortModeTemp: (t: number) => `setComfortModeTemp/${t.toFixed(1)}`,
  /** override/{modeId}/[{until}]/[{temp}] - `until` in seconds since 2009 (Miniserver clock) */
  override: (modeId: number, untilLox?: number, temp?: number) =>
    `override/${modeId}${untilLox !== undefined || temp !== undefined ? `/${untilLox ?? ''}` : ''}${temp !== undefined ? `/${temp.toFixed(1)}` : ''}`,
  stopOverride: 'stopOverride',
  setOperatingMode: (m: number) => `setOperatingMode/${m}`,
  setManualTemp: (t: number) => `setManualTemperature/${t.toFixed(1)}`,
} as const;

const LIGHT_TYPES = new Set(['LightControllerV2', 'LightController', 'Dimmer', 'EIBDimmer']);
const SWITCH_TYPES = new Set(['Switch', 'TimedSwitch', 'Pushbutton']);

/**
 * "All lights off" allow-list: ONLY lighting. Never alarms, blinds, gates, sauna, pool, intercom,
 * wallbox, etc. (F-CMD-1). Pushbuttons are excluded (a pulse is not an "off"). Plain switches are
 * included only when their category is of type "lights".
 */
export function isLightControl(c: LoxControl, cat?: LoxCategory): boolean {
  if (LIGHT_TYPES.has(c.type)) return true;
  if (c.type === 'Switch' || c.type === 'TimedSwitch') return cat?.type === 'lights';
  return false;
}

export function allLightsOffCommands(controls: LoxControl[], catOf: (c: LoxControl) => LoxCategory | undefined): { uuid: string; name: string; cmd: string }[] {
  const out: { uuid: string; name: string; cmd: string }[] = [];
  for (const c of controls) {
    if (!isLightControl(c, catOf(c))) continue;
    if (c.type === 'LightControllerV2') out.push({ uuid: c.uuidAction, name: c.name, cmd: Commands.lightOff });
    else out.push({ uuid: c.uuidAction, name: c.name, cmd: Commands.off });
  }
  return out;
}

/** Step of the thermostat +/- buttons (K). */
export const IRC_STEP = 0.5;

export { SWITCH_TYPES };
