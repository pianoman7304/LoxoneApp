import { describe, expect, it } from 'vitest';
import { Commands } from '@bramasole/core/loxone/commands';
import { comfortStepCommand, ircView } from '@bramasole/core/loxone/irc';
import type { StateReader } from '@bramasole/core/loxone/controls';
import type { LoxControl } from '@bramasole/core/loxone/structure';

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
    expect(v.modeLabel).toBe('Eco');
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

describe('modes and timers (P1-1a)', () => {
  const TZ = 'Europe/Zurich';
  it('offers the controller\'s own timer modes, never Manual, with one label language', async () => {
    const { ircTimerModes } = await import('@bramasole/core/loxone/irc');
    const c = { ...ctl, details: { timerModes: [{ name: 'Komfort', id: 1 }, { name: 'Abwesend', id: 0 }, { name: 'Gebäudeschutz', id: 2 }, { name: 'Manuell', id: 3 }] } } as LoxControl;
    expect(ircTimerModes(c)).toEqual([{ id: 1, label: 'Comfort' }, { id: 0, label: 'Eco' }, { id: 2, label: 'Building protection' }]);
    expect(ircTimerModes(ctl).map((m) => m.id)).toEqual([1, 0, 2]);
  });
  it('shows the running app timer with its end converted from Miniserver wall-clock time', async () => {
    const { activeTimer, unixToLoxLocal } = await import('@bramasole/core/loxone/irc').then(async (m) => ({ ...m, ...(await import('@bramasole/core/loxone/tz')) }));
    const end = Date.UTC(2026, 9, 20, 20, 40) / 1000; // 22:40 in Zurich (CEST)
    const v = { entries: [{ isTimer: true, reason: 3, end: unixToLoxLocal(end, TZ) }] };
    expect(activeTimer(v, TZ)).toEqual({ label: 'Comfort', endUnix: end });
    expect(activeTimer({ entries: [{ isTimer: false, reason: 1 }] }, TZ)).toBeNull();
    expect(activeTimer({ entries: [{ isTimer: true, reason: 4, end: 0 }] }, TZ)).toEqual({ label: 'Eco', endUnix: undefined });
  });
  it('formats the countdown and builds the durations', async () => {
    const { formatRemaining, overrideDurations } = await import('@bramasole/core/loxone/irc');
    expect(formatRemaining(30)).toBe('under a minute');
    expect(formatRemaining(45 * 60)).toBe('45 min');
    expect(formatRemaining(80 * 60)).toBe('1 h 20 min');
    expect(formatRemaining(2 * 3600)).toBe('2 h');
    const now = Date.UTC(2026, 9, 20, 21, 0) / 1000; // 23:00 local
    const d = overrideDurations(now, TZ);
    expect(d.map((x) => x.endUnix - now).slice(0, 3)).toEqual([3600, 7200, 14400]);
    expect(new Date(d[3].endUnix * 1000).toLocaleTimeString('de-CH', { timeZone: TZ, hour: '2-digit', minute: '2-digit' })).toBe('06:00');
    expect(d[3].endUnix).toBeGreaterThan(now + 3600);
  });
});
