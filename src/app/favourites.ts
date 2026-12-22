import type { LoxControl, StructureModel } from '@bramasole/core/loxone/structure';
import { guessFloor } from '@bramasole/core/loxone/floors';

/** Sensible first-run favourites: alarm, gate, energy, a climate controller and the main lights/blinds. */
export function defaultFavourites(model: StructureModel): string[] {
  const top = model.topLevelControls;
  const pick = (f: (c: LoxControl) => boolean, n: number) => top.filter(f).slice(0, n).map((c) => c.uuidAction);
  const eg = (c: LoxControl) => guessFloor(model.roomName(c) ?? '') === 'EG';
  const outdoorTemp = top.filter((c) => c.type === 'InfoOnlyAnalog' && /temp/i.test(c.name) && guessFloor(model.roomName(c) ?? '') === 'AUSSEN').slice(0, 1).map((c) => c.uuidAction);
  const ids = [
    ...pick((c) => c.type === 'LightControllerV2' && eg(c), 4),
    ...pick((c) => c.type === 'Jalousie' && eg(c), 2),
    ...pick((c) => c.type === 'IRoomControllerV2' && eg(c), 1),
    ...outdoorTemp,
    ...pick((c) => c.type === 'Gate', 1),
    ...pick((c) => c.type === 'Alarm', 1),
    ...pick((c) => c.type === 'Meter', 1),
  ];
  return [...new Set(ids)];
}

export function defaultPinnedRooms(model: StructureModel): string[] {
  return model.rooms.filter((r) => guessFloor(r.name) === 'EG').slice(0, 4).map((r) => r.uuid);
}
