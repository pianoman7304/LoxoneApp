import { isContactSensor, openingsOf, windowsOpen } from './openings';
import { type StateReader, describeControl, isKnown, isLightOn } from './controls';
import { isLightControl } from './commands';
import { formatValue } from './format';
import type { StructureModel, LoxControl } from './structure';

export interface RoomSummary {
  tempText?: string;
  humidityText?: string;
  co2?: number;
  lightsOn: number;
  /** every light of the room has reported its own state (P0-1); false: do not show "0 on" */
  lightsKnown: boolean;
  lightsTotal: number;
  windowsOpen: number;
  blindsClosed: number;
  alerts: number;
}

/** Live per-room summary used by the Rooms list and Home. */
export function roomSummary(model: StructureModel, roomUuid: string, r: StateReader): RoomSummary {
  const controls = model.controlsInRoom(roomUuid);
  const s: RoomSummary = { lightsKnown: true, lightsOn: 0, lightsTotal: 0, windowsOpen: 0, blindsClosed: 0, alerts: 0 };
  let tempSum = 0, tempN = 0, humSum = 0, humN = 0;
  let tempFmt: string | undefined;
  for (const c of controls) {
    if (isLightControl(c, model.category(c))) {
      s.lightsTotal++;
      if (!isKnown(c, r)) { s.lightsKnown = false; continue; }
      if (c.type === 'LightControllerV2' ? isLightOn(c, r) : (r.num(c, c.type === 'Dimmer' ? 'position' : 'active') ?? 0) > 0) s.lightsOn++;
    } else if (c.type === 'Window' || c.type === 'WindowMonitor' || isContactSensor(c, model.category(c))) s.windowsOpen += windowsOpen(openingsOf([c], r, (x) => model.category(x)));
    else if (c.type === 'Jalousie' && (r.num(c, 'position') ?? 0) > 0.5) s.blindsClosed++;
    else if (c.type === 'InfoOnlyAnalog') {
      const d = describeControl(c, r);
      if (d.value === undefined) continue;
      if (d.sensor === 'temperature') { tempSum += d.value; tempN++; tempFmt = c.details?.format; }
      else if (d.sensor === 'humidity') { humSum += d.value; humN++; }
      else if (d.sensor === 'co2') { s.co2 = Math.max(s.co2 ?? 0, d.value); if (d.value > 1000) s.alerts++; }
    }
  }
  if (tempN) s.tempText = formatValue(tempSum / tempN, tempFmt ?? '%.1f°').text;
  else {
    const irc = controls.find((c) => c.type === 'IRoomControllerV2');
    const v = irc ? r.num(irc, 'tempActual') : undefined;
    if (v !== undefined) s.tempText = formatValue(v, '%.1f°').text;
  }
  if (humN) s.humidityText = `${Math.round(humSum / humN)}%`;
  return s;
}

export interface HouseAlert { id: string; level: 'info' | 'warn' | 'alert'; text: string; control?: LoxControl }

export function houseAlerts(model: StructureModel, r: StateReader): HouseAlert[] {
  const out: HouseAlert[] = [];
  for (const c of model.topLevelControls) {
    const room = model.roomLabel(c);
    if (c.type === 'Alarm' && (r.num(c, 'level') ?? 0) > 0) out.push({ id: c.uuidAction, level: 'alert', text: `Alarm triggered (${c.name})`, control: c });
    else if ((c.type === 'Window' || c.type === 'WindowMonitor' || isContactSensor(c, model.category(c))) && windowsOpen(openingsOf([c], r, (x) => model.category(x))) > 0) out.push({ id: c.uuidAction, level: 'info', text: `${c.name} is open`, control: c });
    else if (c.type === 'Gate' && (r.num(c, 'position') ?? 0) > 0.01) out.push({ id: c.uuidAction, level: 'info', text: `${c.name} is open`, control: c });
    else if (c.type === 'InfoOnlyAnalog') {
      const d = describeControl(c, r);
      if (d.sensor === 'co2' && (d.value ?? 0) > 1200) out.push({ id: c.uuidAction, level: 'warn', text: `High CO₂ in ${room ?? c.name}: ${d.primary}`, control: c });
      if (d.sensor === 'temperature' && d.value !== undefined && d.value < 3 && room && !/terrasse|aussen|außen|garten/i.test(room)) out.push({ id: c.uuidAction, level: 'alert', text: `Frost risk in ${room}: ${d.primary}`, control: c });
    }
  }
  return out;
}
