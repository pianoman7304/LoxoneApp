import { useMemo } from 'react';
import { type ControlSummary, describeControl } from '@bramasole/core/loxone/controls';
import { type RoomSummary, roomSummary } from '@bramasole/core/loxone/summary';
import type { LoxControl, StructureModel } from '@bramasole/core/loxone/structure';
import { useApp } from './appStore';
import { makeReader, stateUuidsOf } from './reader';
import { useStateVersion } from './stateStore';

export function useModel(): StructureModel | null { return useApp((s) => s.model); }

export function useControlSummary(control: LoxControl): ControlSummary {
  const model = useApp((s) => s.model)!;
  const uuids = useMemo(() => stateUuidsOf([control]), [control]);
  const v = useStateVersion(uuids);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => describeControl(control, makeReader(model)), [control, model, v]);
}

export function useRoomSummary(roomUuid: string): RoomSummary {
  const model = useApp((s) => s.model)!;
  const uuids = useMemo(() => stateUuidsOf(model.controlsInRoom(roomUuid)), [model, roomUuid]);
  const v = useStateVersion(uuids);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => roomSummary(model, roomUuid, makeReader(model)), [model, roomUuid, v]);
}

/** Re-evaluate `fn` whenever any state of `controls` changes (or any of `deps`, which `fn` closes over). */
export function useDerived<T>(controls: LoxControl[], fn: (read: ReturnType<typeof makeReader>) => T, deps: readonly unknown[] = []): T {
  const model = useApp((s) => s.model)!;
  const uuids = useMemo(() => stateUuidsOf(controls), [controls]);
  const v = useStateVersion(uuids);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => fn(makeReader(model)), [model, controls, v, ...deps]);
}

/** false until the first states are known (cached snapshot or first live frame): show "–" instead of defaults (P0-6) */
export function useStatesReady(): boolean { return useApp((s) => s.statesReady); }
