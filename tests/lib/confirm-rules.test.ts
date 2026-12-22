import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { askConfirm, CONFIRM_TIMEOUT_MS, useConfirmPrompt } from '../../src/app/confirm';
import { confirmationFor, isGarageName, isOpenerName } from '@bramasole/core/loxone/confirmRules';
import type { LoxControl } from '@bramasole/core/loxone/structure';

const c = (type: string, name: string, isSecured = false): LoxControl => ({ uuidAction: `u-${name}`, name, type, isSecured, states: {} });

describe('opener names are matched as words (R4-08)', () => {
  it('real openers, compounds included', () => {
    for (const n of ['Garagentor', 'Hoftor', 'Tor', 'Haustür', 'Türöffner Eingang', 'Garage Door', 'Main gate', 'Schiebetor', 'Rolltor Süd', 'Tür 1', 'Gartentür', 'Eingangstür', 'Haustor', 'Garagentor Taster', 'Door opener'])
      expect(isOpenerName(n), n).toBe(true);
  });
  it('look-alikes that are not openers', () => {
    for (const n of ['Motor', 'Monitor', 'Ventilator', 'Projektor', 'Detektor', 'Transistor', 'Lüftung Motor', 'Licht Garage', 'Steckdose Garage', 'Licht Eingang', 'Eingang', 'Garage', 'Licht Haustür', 'Türklingel Gong', 'Türkontakt', 'Tür Status', 'Wandleuchte Tor', 'Szene Kino', 'Gartenlicht'])
      expect(isOpenerName(n), n).toBe(false);
  });
  it('garage as a word start', () => {
    expect(isGarageName('Garage')).toBe(true);
    expect(isGarageName('Garagen-Vorplatz')).toBe(true);
    expect(isGarageName('Parkhaus')).toBe(false);
    expect(isGarageName(undefined)).toBe(false);
  });
});

describe('confirmationFor by control type (P0-5)', () => {
  it('gates ask for opening commands only; secured gates never ask (the password is the confirmation)', () => {
    expect(confirmationFor(c('Gate', 'Hof'), 'open')?.title).toBe('Open Hof?');
    expect(confirmationFor(c('Gate', 'Hof'), 'PartiallyOpen')).not.toBeNull();
    expect(confirmationFor(c('Gate', 'Hof'), 'close')).toBeNull();
    expect(confirmationFor(c('Gate', 'Hof', true), 'open')).toBeNull();
    expect(confirmationFor(c('CentralGate', 'Alle'), 'forceOpen')).not.toBeNull();
  });
  it('an Intercom output (a Pushbutton under an Intercom) asks whatever it is called', () => {
    const intercom = c('IntercomV2', 'Gegensprechanlage');
    expect(confirmationFor(c('Pushbutton', 'Ausgang 1'), 'pulse', { parent: intercom })?.title).toBe('Open Ausgang 1?');
    expect(confirmationFor(c('Pushbutton', 'Ausgang 1'), 'pulse')).toBeNull(); // not under an Intercom, no door name
    expect(confirmationFor(c('Pushbutton', 'Ausgang 1'), 'off', { parent: intercom })).toBeNull();
  });
  it('a light or socket with "Garage" or "Eingang" in the name does not ask', () => {
    for (const n of ['Licht Garage', 'Steckdose Garage', 'Licht Eingang', 'Motor', 'Monitor']) {
      expect(confirmationFor(c('Switch', n), 'on'), n).toBeNull();
      expect(confirmationFor(c('Pushbutton', n), 'pulse'), n).toBeNull();
    }
    expect(confirmationFor(c('Switch', 'Garagentor Taster'), 'on')).not.toBeNull();
  });
  it('UpDownDigital and Window ask in a Garage room, and only for opening', () => {
    const garage = { roomName: 'Garage' };
    expect(confirmationFor(c('UpDownDigital', 'Antrieb'), 'PulseUp', garage)).not.toBeNull();
    expect(confirmationFor(c('UpDownDigital', 'Antrieb'), 'UpOn', garage)).not.toBeNull();
    expect(confirmationFor(c('UpDownDigital', 'Antrieb'), 'PulseDown', garage)).toBeNull();
    expect(confirmationFor(c('UpDownDigital', 'Antrieb'), 'PulseUp', { roomName: 'Wohnen' })).toBeNull();
    expect(confirmationFor(c('UpDownDigital', 'Garagentor Antrieb'), 'PulseUp', { roomName: 'Wohnen' })).not.toBeNull();
    expect(confirmationFor(c('Window', 'Fenster'), 'fullopen', garage)).not.toBeNull();
    expect(confirmationFor(c('Window', 'Fenster'), 'open/on', { categoryName: 'Garagen' })).not.toBeNull();
    expect(confirmationFor(c('Window', 'Fenster'), 'fullclose', garage)).toBeNull();
    expect(confirmationFor(c('Window', 'Fenster'), 'fullopen', { roomName: 'Wohnen' })).toBeNull();
  });
  it('alarm off asks (danger), arming does not, secured does not', () => {
    expect(confirmationFor(c('Alarm', 'Alarm'), 'off')?.danger).toBe(true);
    expect(confirmationFor(c('Alarm', 'Alarm'), 'on/1')).toBeNull();
    expect(confirmationFor(c('Alarm', 'Alarm', true), 'off')).toBeNull();
  });
  it('the per-control override wins: always asks (any command), never does not ask even for a gate', () => {
    expect(confirmationFor(c('Switch', 'Licht Garage'), 'on', { override: 'ask' })?.confirmLabel).toBe('Send');
    expect(confirmationFor(c('Gate', 'Hof'), 'open', { override: 'never' })).toBeNull();
    expect(confirmationFor(c('Alarm', 'Alarm'), 'off', { override: 'never' })).toBeNull();
  });
});

describe('the confirm sheet closes itself after 30 s (R4-16)', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); useConfirmPrompt.setState({ prompt: null }); });
  it('resolves false and removes the sheet when nobody answers', async () => {
    const p = askConfirm({ title: 'Open?', body: '', confirmLabel: 'Open' });
    expect(useConfirmPrompt.getState().prompt).not.toBeNull();
    await vi.advanceTimersByTimeAsync(CONFIRM_TIMEOUT_MS - 1);
    expect(useConfirmPrompt.getState().prompt).not.toBeNull();
    await vi.advanceTimersByTimeAsync(2);
    await expect(p).resolves.toBe(false);
    expect(useConfirmPrompt.getState().prompt).toBeNull();
  });
  it('an answer cancels the timer', async () => {
    const p = askConfirm({ title: 'Open?', body: '', confirmLabel: 'Open' });
    useConfirmPrompt.getState().prompt!.resolve(true);
    await expect(p).resolves.toBe(true);
    await vi.advanceTimersByTimeAsync(CONFIRM_TIMEOUT_MS * 2);
    expect(useConfirmPrompt.getState().prompt).toBeNull();
  });
});
