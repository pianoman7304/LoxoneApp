import { useSyncExternalStore } from 'react';

/**
 * Command feedback on every command surface (P0-2, F06, R2-04).
 *
 * `begin(control, ackStates)` marks a control pending when a command is sent. State is never updated optimistically.
 * The mark is cleared by (first wins):
 *  - a CHANGE of one of the control's ack states (see packages/core/src/loxone/ack.ts): the command took effect (`onAck`, one haptic);
 *  - the HTTP/WebSocket reply when it was `ack()`ed but no state follows within `ackGraceMs` (already in that position): silent;
 *  - a failed or rejected send;
 *  - `failMs` (15 s, the request timeout): `onTimeout(uuid, false)`, an error toast.
 * After `slowMs` (4 s) without any reply the status turns `slow`: the UI says "Still sending…" instead of failing.
 */
export interface PendingOptions {
  slowMs?: number;
  failMs?: number;
  /** a Miniserver reply arrived but no ack state changed: how long to wait for it */
  ackGraceMs?: number;
  onTimeout?(controlUuid: string, acked: boolean): void;
  onAck?(controlUuid: string): void;
  setTimer?(fn: () => void, ms: number): unknown;
  clearTimer?(t: unknown): void;
}

export type PendingStatus = 'idle' | 'locked' | 'sending' | 'slow';

interface Entry { timers: unknown[]; states: string[]; acked: boolean; slow: boolean; locked?: boolean }

export class PendingTracker {
  private entries = new Map<string, Entry>();
  private byState = new Map<string, Set<string>>();
  private listeners = new Set<() => void>();
  private _version = 0;
  private readonly o: Required<Omit<PendingOptions, 'onTimeout' | 'onAck'>>;
  /** replaceable so the app can toast / vibrate without this module importing the UI store */
  onTimeout?: PendingOptions['onTimeout'];
  onAck?: PendingOptions['onAck'];

  constructor(o: PendingOptions = {}) {
    this.onTimeout = o.onTimeout;
    this.onAck = o.onAck;
    this.o = {
      slowMs: o.slowMs ?? 4000,
      failMs: o.failMs ?? 15000,
      ackGraceMs: o.ackGraceMs ?? 1500,
      setTimer: o.setTimer ?? ((fn, ms) => setTimeout(fn, ms)),
      clearTimer: o.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>)),
    };
  }

  get version(): number { return this._version; }
  isPending(controlUuid: string): boolean { return this.entries.has(controlUuid); }
  status(controlUuid: string): PendingStatus { const e = this.entries.get(controlUuid); return !e ? 'idle' : e.locked ? 'locked' : e.slow ? 'slow' : 'sending'; }
  get size(): number { return this.entries.size; }

  subscribe = (l: () => void): (() => void) => { this.listeners.add(l); return () => { this.listeners.delete(l); }; };
  private emit(): void { this._version++; this.listeners.forEach((l) => l()); }

  begin(controlUuid: string, ackStateUuids: readonly string[]): void {
    this.release(controlUuid, false);
    const e: Entry = { timers: [], states: [...ackStateUuids], acked: false, slow: false };
    e.timers.push(this.o.setTimer(() => {
      const cur = this.entries.get(controlUuid);
      if (!cur) return;
      if (cur.acked) { this.release(controlUuid); return; }
      cur.slow = true;
      this.emit();
    }, this.o.slowMs));
    e.timers.push(this.o.setTimer(() => {
      const cur = this.entries.get(controlUuid);
      if (!cur) return;
      this.release(controlUuid);
      this.onTimeout?.(controlUuid, cur.acked);
    }, this.o.failMs));
    this.entries.set(controlUuid, e);
    for (const s of ackStateUuids) (this.byState.get(s) ?? this.byState.set(s, new Set()).get(s)!).add(controlUuid);
    this.emit();
  }

  /** Lock a control without a timeout while the visualization password sheet is open: nothing else may be sent to it. */
  lock(controlUuid: string): void {
    if (this.entries.has(controlUuid)) return;
    this.entries.set(controlUuid, { timers: [], states: [], acked: false, slow: false, locked: true });
    this.emit();
  }
  unlock(controlUuid: string): void { if (this.entries.get(controlUuid)?.locked) this.release(controlUuid); }

  /** The Miniserver answered the command (200). The state change itself usually follows within a moment. */
  ack(controlUuid: string): void {
    const e = this.entries.get(controlUuid);
    if (!e) return;
    e.acked = true;
    if (e.slow) { this.release(controlUuid); return; } // a late reply: nothing more to wait for
    e.timers.push(this.o.setTimer(() => { if (this.entries.get(controlUuid) === e) this.release(controlUuid); }, this.o.ackGraceMs));
  }

  /** The send failed or was refused: nothing to wait for. */
  fail(controlUuid: string): void { this.release(controlUuid); }

  /** A state value changed. Releases every control that listens to it (the command took effect). */
  notifyState(stateUuid: string): void {
    const set = this.byState.get(stateUuid);
    if (!set) return;
    for (const c of [...set]) { this.release(c); this.onAck?.(c); }
  }

  clear(): void { for (const c of [...this.entries.keys()]) this.release(c, false); this.emit(); }

  private release(controlUuid: string, emit = true): void {
    const e = this.entries.get(controlUuid);
    if (!e) return;
    for (const t of e.timers) this.o.clearTimer(t);
    this.entries.delete(controlUuid);
    for (const s of e.states) { const set = this.byState.get(s); set?.delete(controlUuid); if (set && set.size === 0) this.byState.delete(s); }
    if (emit) this.emit();
  }
}

export const pending = new PendingTracker();

export function usePending(controlUuid: string): boolean {
  return useSyncExternalStore(pending.subscribe, () => pending.isPending(controlUuid));
}

export function usePendingStatus(controlUuid: string): PendingStatus {
  return useSyncExternalStore(pending.subscribe, () => pending.status(controlUuid));
}
