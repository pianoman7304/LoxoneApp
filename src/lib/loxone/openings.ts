/** Windows and doors that are open, from every kind of contact the Miniserver can have (P1-5a, R2-18). Pure. */
import type { StateReader } from './controls';
import type { LoxCategory, LoxControl } from './structure';

const OPENABLE_NAME = /fenster|window|tür|tuer|door|kontakt|contact/i;
const MOTION_NAME = /bewegung|motion|präsenz|praesenz/i;

/** a digital sensor that reports an opening (window or door contact) rather than motion */
export function isContactSensor(c: LoxControl, cat?: LoxCategory): boolean {
  if (c.type !== 'InfoOnlyDigital') return false;
  if (MOTION_NAME.test(c.name)) return false;
  return OPENABLE_NAME.test(c.name) || OPENABLE_NAME.test(cat?.name ?? '') || cat?.type === 'windows' || cat?.type === 'doors';
}

export interface Openings { windows: number; gates: number; /** window and door contacts */ contacts: number; total: number }

/** how many windows (motorised, WindowMonitor windows, contacts) and gates are open among `ctrls` */
export function openingsOf(ctrls: LoxControl[], r: StateReader, catOf: (c: LoxControl) => LoxCategory | undefined = () => undefined): Openings {
  let windows = 0, gates = 0, contacts = 0;
  for (const c of ctrls) {
    if (c.type === 'Window') { if ((r.num(c, 'position') ?? 0) > 0.01) windows++; }
    else if (c.type === 'Gate') { if ((r.num(c, 'position') ?? 0) > 0.01) gates++; }
    else if (c.type === 'WindowMonitor') {
      // the monitor reports how many of its windows are open (`numOpen`), or one state per window
      const n = r.num(c, 'numOpen');
      if (n !== undefined) contacts += Math.max(0, Math.round(n));
      else for (const st of Object.keys(c.states ?? {})) if (/^window/i.test(st) && (r.num(c, st) ?? 0) > 0) contacts++;
    } else if (isContactSensor(c, catOf(c)) && (r.num(c, 'active') ?? 0) > 0) contacts++;
  }
  return { windows, gates, contacts, total: windows + gates + contacts };
}

/** windows (not gates) open: the Windows chip */
export const windowsOpen = (o: Openings) => o.windows + o.contacts;
