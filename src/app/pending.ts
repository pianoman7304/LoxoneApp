import { useSyncExternalStore } from 'react';

/**
 * Command feedback (P0-2, F06). `begin()` marks a control pending when a command is sent. The mark is
 * cleared by (first wins): a state event for any of the control's state UUIDs, a failed/rejected send,
 * or the timeout. State is never updated optimistically; the Miniserver's events stay the source of truth.
 * Timeout semantics: if the Miniserver had not acknowledged the command within `timeoutMs` the caller
 * is told (`onTimeout(uuid, false)`, shown as an error toast); if it had acknowledged but nothing
 * changed (e.g. a blind that is already open) the mark is simply released.
 */
export interface PendingOptions {
  timeoutMs?: number;
  onTimeout?(controlUuid: string, acked: boolean): void;
  setTimer?(fn: () => void, ms: number): unknown;
  clearTimer?(t: unknown): void;
}

interface Entry { timer: unknown; states: string[]; acked: boolean }

export class PendingTracker {
  private entries = new Map<string, Entry>();
  private byState = new Map<string, Set<string>>();
  private listeners = new Set<() => void>();
  private _version = 0;
  private readonly o: Required<Omit<PendingOptions, 'onTimeout'>>;
  /** replaceable so the app can toast without this module importing the UI store */
  onTimeout?: PendingOptions['onTimeout'];

  constructor(o: PendingOptions = {}) {
    this.onTimeout = o.onTimeout;
    this.o = {
      timeoutMs: o.timeoutMs ?? 4000,
      setTimer: o.setTimer ?? ((fn, ms) => setTimeout(fn, ms)),
      clearTimer: o.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>)),
    };
  }

  get version(): number { return this._version; }
  isPending(controlUuid: string): boolean { return this.entries.has(controlUuid); }
  get size(): number { return this.entries.size; }

  subscribe = (l: () => void): (() => void) => { this.listeners.add(l); return () => { this.listeners.delete(l); }; };
  private emit(): void { this._version++; this.listeners.forEach((l) => l()); }

  begin(controlUuid: string, stateUuids: readonly string[]): void {
    this.release(controlUuid, false);
    const timer = this.o.setTimer(() => {
      const e = this.entries.get(controlUuid);
      if (!e) return;
      this.release(controlUuid);
      this.onTimeout?.(controlUuid, e.acked);
    }, this.o.timeoutMs);
    this.entries.set(controlUuid, { timer, states: [...stateUuids], acked: false });
    for (const s of stateUuids) (this.byState.get(s) ?? this.byState.set(s, new Set()).get(s)!).add(controlUuid);
    this.emit();
  }

  ack(controlUuid: string): void { const e = this.entries.get(controlUuid); if (e) e.acked = true; }

  /** The send failed or was refused: nothing to wait for. */
  fail(controlUuid: string): void { this.release(controlUuid); }

  /** A state value changed. Releases every control that listens to it. */
  notifyState(stateUuid: string): void {
    const set = this.byState.get(stateUuid);
    if (!set) return;
    for (const c of [...set]) this.release(c);
  }

  clear(): void { for (const c of [...this.entries.keys()]) this.release(c, false); this.emit(); }

  private release(controlUuid: string, emit = true): void {
    const e = this.entries.get(controlUuid);
    if (!e) return;
    this.o.clearTimer(e.timer);
    this.entries.delete(controlUuid);
    for (const s of e.states) { const set = this.byState.get(s); set?.delete(controlUuid); if (set && set.size === 0) this.byState.delete(s); }
    if (emit) this.emit();
  }
}

export const pending = new PendingTracker();

export function usePending(controlUuid: string): boolean {
  return useSyncExternalStore(pending.subscribe, () => pending.isPending(controlUuid));
}
