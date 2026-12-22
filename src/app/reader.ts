import type { StateReader } from '@bramasole/core/loxone/controls';
import type { LoxControl, StructureModel } from '@bramasole/core/loxone/structure';
import { type StateStore, stateStore } from './stateStore';

export function makeReader(model: StructureModel, store: StateStore = stateStore): StateReader {
  return {
    has: (c: LoxControl, name: string) => { const u = model.stateUuid(c, name); return !u || store.get(u) !== undefined; },
    num: (c: LoxControl, name: string) => store.num(model.stateUuid(c, name)),
    text: (c: LoxControl, name: string) => {
      const v = store.get(model.stateUuid(c, name));
      return v === undefined ? undefined : String(v);
    },
  };
}

/** All state uuids of the given controls (for subscribing to a group of controls). */
export function stateUuidsOf(controls: LoxControl[]): string[] {
  const out: string[] = [];
  for (const c of controls) for (const v of Object.values(c.states ?? {})) for (const u of Array.isArray(v) ? v : [v]) if (typeof u === 'string') out.push(u);
  return out;
}
