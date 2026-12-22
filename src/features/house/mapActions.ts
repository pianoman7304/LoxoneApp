import { useApp } from '../../app/appStore';
import type { LoxRoomRef } from '@bramasole/core/house/mapping';

/** Mapping choices are persisted by Loxone room uuid + name, so they survive a Config re-import. */
export function linkModelRoom(modelId: string, lox: LoxRoomRef): void {
  const s = useApp.getState();
  s.setHouse({ map: { ...s.settings.house.map, [modelId]: { uuid: lox.uuid, name: lox.name } } });
}
export function markNotLoxone(modelIds: string[]): void {
  const s = useApp.getState();
  const next = { ...s.settings.house.map };
  for (const id of modelIds) next[id] = null;
  s.setHouse({ map: next });
}
export function clearLink(modelId: string): void {
  const s = useApp.getState();
  const next = { ...s.settings.house.map };
  delete next[modelId];
  s.setHouse({ map: next });
}
