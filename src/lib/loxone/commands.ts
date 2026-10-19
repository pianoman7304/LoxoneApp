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
  windowOpen: 'open', windowClose: 'close', windowFullOpen: 'fullopen', windowFullClose: 'fullclose',
  windowTo: (pct: number) => `moveToPosition/${Math.round(Math.min(100, Math.max(0, pct)))}`,
  gateOpen: 'open', gateClose: 'close', gateStop: 'stop',
  blindUp: 'FullUp', blindDown: 'FullDown', blindStepUp: 'up', blindStepDown: 'down', blindStop: 'stop', blindShade: 'shade', blindAuto: 'auto',
  dim: (pct: number) => String(Math.round(Math.min(100, Math.max(0, pct)))),
  setComfortTemp: (t: number) => `setComfortTemperature/${t.toFixed(1)}`,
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

export { SWITCH_TYPES };
