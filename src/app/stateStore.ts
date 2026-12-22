import { useCallback, useRef, useSyncExternalStore } from 'react';
import type { TextEvent, ValueEvent } from '@bramasole/core/loxone/framing';

type Value = number | string;
type Listener = () => void;

/**
 * One store keyed by state UUID. Each key has its own listener set so that a single update only
 * re-renders the components that read that key. Incoming events are queued and applied once per
 * animation frame (batched) so a 1000-event initial table causes one render pass, not 1000.
 */
export class StateStore {
  private values = new Map<string, Value>();
  private versions = new Map<string, number>();
  private listeners = new Map<string, Set<Listener>>();
  private queue = new Map<string, Value>();
  private scheduled = false;
  private changeHooks = new Set<(uuid: string, v: Value) => void>();
  /** timestamp (ms) of the last applied batch */
  lastBatchAt = 0;
  /** every frame callback, overridable in tests */
  schedule: (fn: () => void) => void = (fn) => {
    if (typeof requestAnimationFrame === 'function' && typeof document !== 'undefined' && document.visibilityState === 'visible') requestAnimationFrame(fn);
    else setTimeout(fn, 16);
  };

  get(uuid: string | undefined): Value | undefined { return uuid ? this.values.get(uuid) : undefined; }
  num(uuid: string | undefined): number | undefined {
    const v = this.get(uuid);
    return typeof v === 'number' ? v : v === undefined || v === '' ? undefined : Number(v);
  }
  version(uuid: string): number { return this.versions.get(uuid) ?? 0; }
  get size(): number { return this.values.size; }

  pushValues(events: ValueEvent[]): void { for (const e of events) this.queue.set(e.uuid, e.value); this.kick(); }
  pushTexts(events: TextEvent[]): void { for (const e of events) this.queue.set(e.uuid, e.text); this.kick(); }

  private kick(): void {
    if (this.scheduled) return;
    this.scheduled = true;
    this.schedule(() => this.flush());
  }

  /** Apply queued events now (also used by tests). */
  flush(): void {
    this.scheduled = false;
    if (this.queue.size === 0) return;
    const q = this.queue;
    this.queue = new Map();
    const touched = new Set<Listener>();
    for (const [uuid, v] of q) {
      if (this.values.get(uuid) === v) continue;
      this.values.set(uuid, v);
      this.versions.set(uuid, (this.versions.get(uuid) ?? 0) + 1);
      this.listeners.get(uuid)?.forEach((l) => touched.add(l));
      for (const h of this.changeHooks) h(uuid, v);
    }
    this.lastBatchAt = Date.now();
    touched.forEach((l) => l());
  }

  /** Replace everything (e.g. restoring the cached snapshot). */
  load(entries: [string, Value][]): void {
    for (const [u, v] of entries) { this.values.set(u, v); this.versions.set(u, (this.versions.get(u) ?? 0) + 1); }
    for (const [u] of entries) this.listeners.get(u)?.forEach((l) => l());
  }

  clear(): void { this.values.clear(); this.versions.clear(); this.queue.clear(); }

  entries(): [string, Value][] { return [...this.values.entries()]; }

  subscribe(uuids: readonly string[], l: Listener): () => void {
    for (const u of uuids) { let s = this.listeners.get(u); if (!s) this.listeners.set(u, (s = new Set())); s.add(l); }
    return () => { for (const u of uuids) this.listeners.get(u)?.delete(l); };
  }

  onChange(h: (uuid: string, v: Value) => void): () => void {
    this.changeHooks.add(h);
    return () => this.changeHooks.delete(h);
  }
}

export const stateStore = new StateStore();

/** Subscribe to a set of state uuids; returns a snapshot version that changes iff any of them changed. */
export function useStateVersion(uuids: readonly string[], store: StateStore = stateStore): number {
  const key = uuids.join('|');
  const ref = useRef(uuids);
  ref.current = uuids;
  const subscribe = useCallback((cb: Listener) => store.subscribe(ref.current, cb), [key, store]); // eslint-disable-line react-hooks/exhaustive-deps
  const getSnapshot = useCallback(() => {
    let sum = 0;
    for (const u of ref.current) sum += store.version(u);
    return sum;
  }, [key, store]); // eslint-disable-line react-hooks/exhaustive-deps
  return useSyncExternalStore(subscribe, getSnapshot);
}

export function useStateValue(uuid: string | undefined, store: StateStore = stateStore): Value | undefined {
  const subscribe = useCallback((cb: Listener) => (uuid ? store.subscribe([uuid], cb) : () => undefined), [uuid, store]);
  const getSnapshot = useCallback(() => store.get(uuid), [uuid, store]);
  return useSyncExternalStore(subscribe, getSnapshot);
}
