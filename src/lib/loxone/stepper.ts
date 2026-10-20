/**
 * Accumulating stepper (P1-1a, R3-08): every tap moves a LOCAL target at once (shown right away, marked as not yet confirmed);
 * one command with the final target is sent after a quiet period. Three taps on "+" mean +1.5, not +0.5 with two lost taps.
 * While a command is in flight, further taps keep accumulating and are sent after the acknowledgement. Pure: timers injected.
 */
export interface StepperOptions {
  step: number;
  min: number;
  max: number;
  debounceMs?: number;
  /** sends the final target; resolves when the Miniserver acknowledged (or failed) */
  send(target: number): Promise<unknown>;
  onChange?(pending: number | null): void;
  setTimer?(fn: () => void, ms: number): unknown;
  clearTimer?(t: unknown): void;
}

const round1 = (x: number) => Math.round(x * 10) / 10;

export class StepAccumulator {
  private target: number | null = null;
  private timer: unknown = null;
  private inFlight = false;
  /** the target of the last command sent: never send the same target twice in a row */
  private lastSent: number | null = null;
  private lastConfirmed: number | undefined;
  private readonly o: Required<Pick<StepperOptions, 'debounceMs' | 'setTimer' | 'clearTimer'>> & StepperOptions;
  constructor(o: StepperOptions) {
    this.o = { debounceMs: 600, setTimer: (fn, ms) => setTimeout(fn, ms), clearTimer: (t) => clearTimeout(t as ReturnType<typeof setTimeout>), ...o };
  }

  /** the local target not yet confirmed, or null */
  get pending(): number | null { return this.target; }

  /** One tap. `base` is the confirmed value (used when nothing is pending). */
  tap(dir: 1 | -1, base: number): number {
    const from = this.target ?? base;
    this.target = Math.min(this.o.max, Math.max(this.o.min, round1(from + dir * this.o.step)));
    this.o.onChange?.(this.target);
    this.arm();
    return this.target;
  }

  /** The confirmed value arrived: drop the pending mark when it matches (or nothing is waiting to be sent). */
  confirmed(value: number | undefined): void {
    this.lastConfirmed = value;
    this.settle();
  }

  private settle(): void {
    const value = this.lastConfirmed;
    if (this.target === null || this.timer !== null || this.inFlight) return;
    if (value !== undefined && Math.abs(value - this.target) < 0.05) { this.target = null; this.lastSent = null; this.o.onChange?.(null); }
  }

  cancel(): void { if (this.timer !== null) this.o.clearTimer(this.timer); this.timer = null; this.target = null; this.lastSent = null; this.o.onChange?.(null); }

  private arm(): void {
    if (this.timer !== null) this.o.clearTimer(this.timer);
    this.timer = this.o.setTimer(() => { this.timer = null; void this.flush(); }, this.o.debounceMs);
  }

  private async flush(): Promise<void> {
    if (this.target === null || this.target === this.lastSent) return;
    if (this.inFlight) { this.arm(); return; } // wait for the previous command to be acknowledged
    const sending = this.target;
    this.lastSent = sending;
    this.inFlight = true;
    const ok: unknown = await this.o.send(sending).finally(() => { this.inFlight = false; });
    if (ok === false) { this.cancel(); return; } // refused or failed: the local target is not true, drop it
    // taps that arrived while sending moved the target on: send that too; otherwise wait for the state event to confirm
    if (this.target !== null && this.target !== this.lastSent && this.timer === null) this.arm();
    else this.settle(); // the state event may have arrived while the command was in flight
  }
}
