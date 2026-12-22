import { useEffect, useMemo } from 'react';
import { create } from 'zustand';
import { type FloorId, groupByFloor, unassignedRooms } from '@bramasole/core/loxone/floors';
import { computeMapping, effectiveLoxFor, loxLevels, type LoxRoomRef, type MappingEntry } from '@bramasole/core/house/mapping';
import { loadRooms, type ModelRoom } from '@bramasole/core/house/rooms';
import { useApp } from './appStore';

interface HouseRoomsState { rooms: ModelRoom[] | null; error: string | null; loading: boolean; load(): Promise<void> }

/** rooms.json (small, same origin). Loaded once on first use; failures are reported, never fatal. */
export const useHouseRoomsStore = create<HouseRoomsState>((set, get) => ({
  rooms: null, error: null, loading: false,
  load: async () => {
    if (get().rooms || get().loading) return;
    set({ loading: true, error: null });
    try { set({ rooms: await loadRooms(), loading: false }); } catch (e) { set({ error: (e as Error).message, loading: false }); }
  },
}));

export function useHouseRooms(): ModelRoom[] | null {
  const rooms = useHouseRoomsStore((s) => s.rooms);
  const load = useHouseRoomsStore((s) => s.load);
  useEffect(() => { void load(); }, [load]);
  return rooms;
}

export interface HouseMapping {
  modelRooms: ModelRoom[] | null;
  lox: LoxRoomRef[];
  entries: MappingEntry[];
  effective: Map<string, LoxRoomRef>;
  levels: Map<string, 'UG' | 'EG' | 'OG'>;
}

/** Mapping model rooms <-> Loxone rooms: automatic matches plus the persisted manual choices. */
export function useHouseMapping(): HouseMapping {
  const model = useApp((s) => s.model);
  const map = useApp((s) => s.settings.house.map);
  const modelRooms = useHouseRooms();
  const lox = useMemo<LoxRoomRef[]>(() => (model?.rooms ?? []).map((r) => ({ uuid: r.uuid, name: r.name })), [model]);
  return useMemo(() => {
    const entries = modelRooms ? computeMapping(modelRooms, lox, map) : [];
    const effective = effectiveLoxFor(entries);
    const levels = modelRooms ? loxLevels(modelRooms, effective) : new Map();
    return { modelRooms, lox, entries, effective, levels };
  }, [modelRooms, lox, map]);
}

/** Floors for the Rooms tab: user choice, then the House mapping's level, then name hints; else "Not assigned". */
export function useFloors() {
  const model = useApp((s) => s.model)!;
  const overrides = useApp((s) => s.settings.floorOverrides);
  const { levels } = useHouseMapping();
  return useMemo(() => ({
    floors: groupByFloor(model.rooms, overrides, levels),
    unassigned: unassignedRooms(model.rooms, { overrides, levels }),
    levels,
  }), [model, overrides, levels]);
}

export function setFloor(uuid: string, floor: FloorId): void {
  const s = useApp.getState();
  s.setSettings({ floorOverrides: { ...s.settings.floorOverrides, [uuid]: floor } });
}
