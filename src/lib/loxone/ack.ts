import type { LoxControl } from './structure';

/**
 * Which state(s) of a control confirm that a command took effect (P0-2). A command is "acknowledged" when one
 * of these states CHANGES, not when any state ticks (an IRC's actual temperature or a blind's position stream would
 * otherwise release the lock early). Controls of an unknown type fall back to "any state".
 */
const ACK_STATES: Record<string, string[]> = {
  Switch: ['active'], TimedSwitch: ['active'], LightController: ['active'], Pushbutton: ['active'],
  Dimmer: ['position'],
  LightControllerV2: ['activeMoods'],
  Jalousie: ['up', 'down', 'targetPosition', 'targetPositionLamelle', 'autoActive', 'shadePosition'],
  Window: ['position', 'direction', 'targetPosition'],
  Gate: ['active', 'position'],
  IRoomControllerV2: ['comfortTemperatureOffset', 'overrideEntries', 'comfortTemperature'],
  Alarm: ['armed', 'level', 'armedAt', 'disabledMove'],
  CentralLightController: [], CentralJalousie: [], CentralGate: [], CentralAlarm: [],
};

/** state UUIDs (from the control's `states` map) whose change acknowledges a command; every state when the type is not listed */
export function ackStateUuids(control: LoxControl): string[] {
  const states = control.states ?? {};
  const pick = (names: string[]) => names.flatMap((n) => (n in states ? [states[n]] : [])).flat().filter((u): u is string => typeof u === 'string');
  const wanted = ACK_STATES[control.type];
  const specific = wanted ? pick(wanted) : [];
  if (specific.length) return specific;
  return Object.values(states).flat().filter((u): u is string => typeof u === 'string');
}
