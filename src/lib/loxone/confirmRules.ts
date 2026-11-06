/**
 * Which commands need an explicit confirmation before they are sent (P0-5, R4-08, R4-16). Pure.
 *
 * Rules go by control TYPE first (a Gate, an Intercom door output, an alarm being switched off) and only then by NAME, and a name is
 * matched as WORDS (German compounds included), never as a substring: "Motor", "Monitor", "Licht Garage" and "Licht Eingang" must not ask
 * "Open …?", or the family learns to tap "Open" blindly on the one prompt that matters.
 *
 * Command names (protocol text, docs/protocol/structure-file.txt of github.com/rudyberends/loxone-ts-client):
 * Gate "open", "close", "stop", "forceOpen", "forceClose", "PartiallyOpen"; Pushbutton "pulse", "on", "off";
 * UpDownDigital "UpOn", "UpOff", "PulseUp", "DownOn", "DownOff", "PulseDown"; Window "open/on", "open/off", "close/on", "close/off",
 * "fullopen", "fullclose", "moveToPosition/…", "slightlyOpen/", "stop"; Alarm "on", "on/{0|1}", "delayedon", "off", "quit".
 * Intercom and IntercomV2 sub controls are "0-N Outputs of type Pushbutton".
 */
import type { LoxControl } from './structure';

export interface ConfirmSpec { title: string; body: string; confirmLabel: string; danger?: boolean }

/** per-control choice in Expert details: `ask` confirms every command of the control, `never` none; absent = the rules below */
export type ConfirmOverride = 'ask' | 'never';

export interface ConfirmContext {
  /** the parent of a sub control (an Intercom output is a Pushbutton under an Intercom) */
  parent?: LoxControl;
  roomName?: string;
  categoryName?: string;
  override?: ConfirmOverride;
}

const words = (name: string): string[] => name.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

const OPENER_WORDS = new Set(['tor', 'tore', 'tür', 'tuer', 'türe', 'door', 'gate', 'öffner', 'oeffner', 'opener']);
/** compound endings: Garagentor, Hoftor, Haustür, Türöffner */
const COMPOUND_END = /(?:tür|türe|tuer|öffner|oeffner|opener)$/;
/** "...tor" compounds (Garagentor, Rolltor), but not Motor, Monitor, Ventilator, Projektor, Detektor, Transistor: the letter before "tor" decides */
const TOR_COMPOUND = /^\p{L}{2,}[^aioukAIOUK\d\s]tor(?:e|en)?$/u;
/** things that are near a door but are not an opener */
const NOT_OPENER_PART = ['licht', 'light', 'lampe', 'leucht', 'steckdose', 'kontakt', 'contact', 'sensor', 'melder', 'status', 'szene', 'scene', 'beleucht'];
const NOT_OPENER_START = ['klingel', 'bell', 'gong'];

/** Names of controls that open a way in (door, gate, garage door). A doorbell, a light or a contact is not one. */
export function isOpenerName(name: string): boolean {
  const ws = words(name);
  if (ws.some((w) => NOT_OPENER_PART.some((p) => w.includes(p)) || NOT_OPENER_START.some((p) => w.startsWith(p)))) return false;
  return ws.some((w) => OPENER_WORDS.has(w) || (w.length > 3 && COMPOUND_END.test(w)) || (/istor/.test(w) ? false : TOR_COMPOUND.test(w)));
}

/** a garage or carport, as a word start ("Garage", "Garagen", "Garagenvorplatz") */
export const isGarageName = (name: string | undefined): boolean => !!name && words(name).some((w) => w.startsWith('garage') || w.startsWith('carport'));

const INTERCOMS = new Set(['Intercom', 'IntercomV2']);
const UP_DOWN = new Set(['UpDownDigital', 'UpDownLeftRightDigital']);

/**
 * Commands that open a way in or switch the alarm off need an explicit confirmation, unless the control is secured (then the visualization
 * password is the confirmation). Returns null for every other command (closing a gate, arming, lights ...).
 */
export function confirmationFor(c: LoxControl, command: string, ctx: ConfirmContext = {}): ConfirmSpec | null {
  if (c.isSecured && !ctx.override) return null;
  if (ctx.override === 'never') return null;
  const cmd = command.toLowerCase();
  const name = c.name.trim();
  const open = (body = 'This sends the door or gate opener signal immediately.'): ConfirmSpec => ({ title: `Open ${name}?`, body, confirmLabel: 'Open' });
  if (ctx.override === 'ask') return { title: `Send to ${name}?`, body: 'You asked to confirm every command for this device (Expert details).', confirmLabel: 'Send' };
  const garage = isGarageName(ctx.roomName) || isGarageName(ctx.categoryName);
  switch (c.type) {
    case 'Gate':
    case 'CentralGate':
      return /^(open|forceopen|partiallyopen)(\/|$)/.test(cmd) ? open('The gate starts moving immediately. Make sure the way is clear.') : null;
    case 'Pushbutton':
    case 'Switch':
    case 'TimedSwitch':
      if (!/^(pulse|on)$/.test(cmd)) return null;
      // an Intercom's outputs are its door openers; everything else is judged by its name as words
      if (ctx.parent && INTERCOMS.has(ctx.parent.type)) return open();
      return isOpenerName(name) ? open() : null;
    case 'UpDownDigital':
    case 'UpDownLeftRightDigital':
      return UP_DOWN.has(c.type) && /^(upon|pulseup)$/.test(cmd) && (garage || isOpenerName(name)) ? open('The door starts moving immediately. Make sure the way is clear.') : null;
    case 'Window':
      return garage && /^(fullopen|open\/on|slightlyopen)(\/|$)/.test(cmd) ? open('The window starts moving immediately.') : null;
    case 'Alarm':
    case 'CentralAlarm':
      return cmd === 'off' ? { title: `Disarm ${name}?`, body: 'The alarm system is switched off immediately.', confirmLabel: 'Disarm', danger: true } : null;
    default: return null;
  }
}
