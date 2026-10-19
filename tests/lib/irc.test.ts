import { describe, expect, it } from 'vitest';
import { Commands } from '../../src/lib/loxone/commands';
import { comfortStepCommand, ircView } from '../../src/lib/loxone/irc';
import type { StateReader } from '../../src/lib/loxone/controls';
import type { LoxControl } from '../../src/lib/loxone/structure';

const ctl = { uuidAction: 'irc', name: 'Raumregler', type: 'IRoomControllerV2' } as LoxControl;
const reader = (nums: Record<string, number>, texts: Record<string, string> = {}): StateReader => ({
  num: (_c, n) => nums[n], text: (_c, n) => texts[n],
});

describe('thermostat commands (P0-1, F01)', () => {
  it('steps from comfortTemperature + offset, with setComfortModeTemp', () => {
    const v = ircView(ctl, reader({ comfortTemperature: 21, comfortTemperatureOffset: 0.5, tempTarget: 21.5, activeMode: 1 }));
    expect(comfortStepCommand(v, 1)).toBe('setComfortModeTemp/22.0');
    expect(comfortStepCommand(v, -1)).toBe('setComfortModeTemp/21.0');
  });
  it('is based on the comfort setpoint, not on tempTarget (Eco at night)', () => {
    const v = ircView(ctl, reader({ comfortTemperature: 21, comfortTemperatureOffset: 0, tempTarget: 17, activeMode: 0 }));
    expect(v.modeLabel).toBe('Economy');
    expect(comfortStepCommand(v, 1)).toBe('setComfortModeTemp/21.5');
    expect(comfortStepCommand(v, -1)).toBe('setComfortModeTemp/20.5');
  });
  it('never emits the permanent setComfortTemperature', () => {
    expect('setComfortTemp' in Commands).toBe(false);
    for (const dir of [1, -1] as const) expect(comfortStepCommand({ comfort: 21, offset: 0 }, dir)).not.toMatch(/setComfortTemperature/);
  });
  it('returns null without a comfort setpoint', () => {
    expect(comfortStepCommand({ comfort: undefined, offset: 0 }, 1)).toBeNull();
  });
  it('builds override and stopOverride commands per the spec', () => {
    expect(Commands.stopOverride).toBe('stopOverride');
    expect(Commands.override(1)).toBe('override/1');
    expect(Commands.override(1, 600000000)).toBe('override/1/600000000');
    expect(Commands.override(3, undefined, 22)).toBe('override/3//22.0');
    expect(Commands.override(3, 5, 22)).toBe('override/3/5/22.0');
  });
  it('detects a running timer and window state', () => {
    const v = ircView(ctl, reader({ comfortTemperature: 21, openWindow: 1, prepareState: 1 }, { overrideEntries: JSON.stringify([{ start: 1, end: 0, reason: 3, isTimer: true }]) }));
    expect(v.timerActive).toBe(true);
    expect(v.openWindow).toBe(true);
    expect(v.prepare).toBe('heating');
    expect(ircView(ctl, reader({ comfortTemperature: 21 }, { overrideEntries: '[]' })).timerActive).toBe(false);
  });
});

describe('window/blind jog commands (F43)', () => {
  it('uses the spec names', () => {
    expect(Commands.windowJogOpen).toBe('open/on');
    expect(Commands.windowJogOpenStop).toBe('open/off');
    expect(Commands.blindJogUpStop).toBe('UpOff');
    expect(Commands.blindJogDownStop).toBe('DownOff');
    expect(Commands.blindPosition(120)).toBe('manualPosition/100');
  });
});
