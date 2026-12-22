import { describe, expect, it } from 'vitest';
import { formatDigits, formatValue, unitOf } from '@bramasole/core/loxone/format';
import { Commands, allLightsOffCommands, isLightControl } from '@bramasole/core/loxone/commands';
import type { LoxCategory, LoxControl } from '@bramasole/core/loxone/structure';
import { groupByFloor, guessFloor } from '@bramasole/core/loxone/floors';

describe('printf formatting from details.format', () => {
  const cases: [number, string, string][] = [
    [21.456, '%.1f°', '21.5°'],
    [21.456, '%.1f°C', '21.5°C'],
    [47.6, '%d%%', '48%'],
    [47.6, '%.0f%%', '48%'],
    [612.4, '%.0f ppm', '612 ppm'],
    [612.4, '%.0fppm', '612ppm'],
    [1.2345, '%.2f kW', '1.23 kW'],
    [18234.56, '%.1f kWh', '18234.6 kWh'],
    [5, '%05.1f', '005.0'],
    [3, '%+d', '+3'],
    [7, '%3d|', '  7|'],
    [7, '%-3d|', '7  |'],
    [12, 'Wert: %d Stk.', 'Wert: 12 Stk.'],
    [255, '%x', 'ff'],
    [1234.5, '%.2e', '1.23e+3'],
  ];
  for (const [v, f, want] of cases) it(`${v} with "${f}" -> "${want}"`, () => expect(formatValue(v, f).text).toBe(want));

  it('handles Loxone <v.1> placeholders and text values', () => {
    expect(formatValue(21.456, '<v.1> °C').text).toBe('21.5 °C');
    expect(formatValue('Heizbetrieb', '%s').text).toBe('Heizbetrieb');
  });
  it('handles missing values and missing format', () => {
    expect(formatValue(null, '%.1f°').text).toBe('–');
    expect(formatValue(Number.NaN, '%.1f°').text).toBe('–');
    expect(formatValue(21.5).text).toBe('21.5');
    expect(formatValue(3).text).toBe('3');
  });
  it('treats a malformed spec ("%.3 kW") as a float', () => {
    expect(formatValue(1.23456, '%.3 kW').text).toBe('1.235 kW');
  });
  it('extracts unit and digits', () => {
    expect(unitOf('%.1f°C')).toBe('°C');
    expect(unitOf('%d%%')).toBe('%');
    expect(unitOf('%.0f ppm')).toBe('ppm');
    expect(unitOf('<v.1> kWh')).toBe('kWh');
    expect(formatDigits('%.2f')).toBe(2);
    expect(formatDigits('%d')).toBe(0);
    expect(formatValue(21.5, '%.1f°').unit).toBe('°');
    expect(formatValue(21.5, '%.1f°').value).toBe(21.5);
  });
});

describe('"All lights off" allow-list', () => {
  const cats: Record<string, LoxCategory> = { l: { uuid: 'l', name: 'Licht', type: 'lights' }, e: { uuid: 'e', name: 'Energie', type: 'energy' } };
  const mk = (type: string, name: string, cat?: string): LoxControl => ({ uuidAction: `${type}-${name}`, name, type, cat });
  const all: LoxControl[] = [
    mk('LightControllerV2', 'Licht WZ', 'l'), mk('Dimmer', 'Stehlampe', 'l'), mk('Switch', 'Gartenlicht', 'l'), mk('Switch', 'Steckdose', 'e'),
    mk('Alarm', 'Alarmanlage'), mk('Jalousie', 'Beschattung'), mk('Gate', 'Garagentor'), mk('Window', 'Fenster'), mk('Pushbutton', 'Klingel'),
    mk('IRoomControllerV2', 'Raumregler'), mk('Meter', 'Strom'), mk('Sauna', 'Sauna'), mk('Pool', 'Pool'), mk('Intercom', 'Tür'), mk('Wallbox', 'Wallbox'),
    mk('AudioZone', 'Musik'), mk('Daytimer', 'Zeit'), mk('VirtualInput', 'Szene'),
  ];
  const cmds = allLightsOffCommands(all, (c) => (c.cat ? cats[c.cat] : undefined));

  it('contains only lights', () => {
    expect(cmds.map((c) => c.name).sort()).toEqual(['Gartenlicht', 'Licht WZ', 'Stehlampe']);
  });
  it('never touches alarms, blinds, gates, windows, sauna, pool, intercom, wallbox, virtual inputs, plain switches', () => {
    const names = new Set(cmds.map((c) => c.name));
    for (const bad of ['Alarmanlage', 'Beschattung', 'Garagentor', 'Fenster', 'Klingel', 'Sauna', 'Pool', 'Tür', 'Wallbox', 'Szene', 'Steckdose', 'Musik', 'Zeit']) expect(names.has(bad)).toBe(false);
  });
  it('uses 778 (all off) for LightControllerV2, never 0 or FullUp', () => {
    expect(cmds.find((c) => c.name === 'Licht WZ')!.cmd).toBe('changeTo/778');
    expect(Commands.lightAllOn).toBe('changeTo/777');
    expect(cmds.every((c) => !/fullup/i.test(c.cmd) && c.cmd !== 'changeTo/0')).toBe(true);
  });
  it('isLightControl respects the category for plain switches', () => {
    expect(isLightControl(mk('Switch', 'x'), cats.l)).toBe(true);
    expect(isLightControl(mk('Switch', 'x'), cats.e)).toBe(false);
    expect(isLightControl(mk('Switch', 'x'), undefined)).toBe(false);
  });
});

describe('floors', () => {
  it('guesses floors from known names and prefixes', () => {
    expect(guessFloor('Keller')).toBe('UG');
    expect(guessFloor('Wohnzimmer')).toBe('EG');
    expect(guessFloor('Kinderzimmer 1')).toBe('OG');
    expect(guessFloor('EG Küche')).toBe('EG');
    expect(guessFloor('Bad OG')).toBe('OG');
    expect(guessFloor('Terrasse')).toBe('AUSSEN');
    expect(guessFloor('Unbekannt')).toBe('OTHER');
  });
  it('groups OG, EG, UG in that order, with overrides, dropping empty floors', () => {
    const rooms = [{ uuid: '1', name: 'Keller' }, { uuid: '2', name: 'Wohnzimmer' }, { uuid: '3', name: 'Schlafzimmer' }, { uuid: '4', name: 'Gast' }];
    const g = groupByFloor(rooms, { '4': 'UG' });
    expect(g.map((f) => f.id)).toEqual(['OG', 'EG', 'UG']);
    expect(g[2].rooms.map((r) => r.name)).toEqual(['Gast', 'Keller']);
  });
});

import { confirmationFor, isOpenerName } from '@bramasole/core/loxone/controls';
import type { LoxControl as LC } from '@bramasole/core/loxone/structure';
describe('confirmationFor (P0-3)', () => {
  const c = (type: string, name: string, isSecured = false) => ({ uuidAction: 'u', name, type, isSecured }) as LC;
  it('confirms opening a gate and a door pulse, and disarming, unless the control is secured', () => {
    expect(confirmationFor(c('Gate', 'Garagentor'), 'open')?.title).toBe('Open Garagentor?');
    expect(confirmationFor(c('Gate', 'Garagentor'), 'forceOpen')).not.toBeNull();
    expect(confirmationFor(c('Gate', 'Garagentor'), 'close')).toBeNull();
    expect(confirmationFor(c('Gate', 'Garagentor'), 'stop')).toBeNull();
    expect(confirmationFor(c('Gate', 'Garagentor', true), 'open')).toBeNull();
    expect(confirmationFor(c('Pushbutton', 'Haustür öffnen'), 'pulse')).not.toBeNull();
    expect(confirmationFor(c('Pushbutton', 'Hoftor'), 'pulse')).not.toBeNull();
    expect(confirmationFor(c('TimedSwitch', 'Türöffner Eingang'), 'on')).not.toBeNull();
    expect(confirmationFor(c('Pushbutton', 'Hoftor', true), 'pulse')).toBeNull();
    expect(confirmationFor(c('Alarm', 'Alarmanlage'), 'off')?.danger).toBe(true);
    expect(confirmationFor(c('Alarm', 'Alarmanlage'), 'on/1')).toBeNull();
    expect(confirmationFor(c('Alarm', 'Alarmanlage', true), 'off')).toBeNull();
    expect(confirmationFor(c('CentralGate', 'Alle Tore'), 'open')).not.toBeNull();
  });
  it('lights, blinds, doorbells and plain buttons are not confirmed', () => {
    expect(confirmationFor(c('Pushbutton', 'Türklingel Gong'), 'pulse')).toBeNull();
    expect(confirmationFor(c('Pushbutton', 'Szene Kino'), 'pulse')).toBeNull();
    expect(confirmationFor(c('Switch', 'Gartenlicht'), 'on')).toBeNull();
    expect(confirmationFor(c('Jalousie', 'Beschattung'), 'FullDown')).toBeNull();
    expect(isOpenerName('Garagentor')).toBe(true);
    expect(isOpenerName('Wohnzimmer Licht')).toBe(false);
  });
});
