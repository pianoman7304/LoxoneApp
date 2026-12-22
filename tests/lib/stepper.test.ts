import { describe, expect, it } from 'vitest';
import { StepAccumulator } from '@bramasole/core/loxone/stepper';

function rig(sendMs = 0) {
  let now = 0;
  const timers: { at: number; fn: () => void; id: number }[] = [];
  let id = 0;
  const sent: number[] = [];
  const acc = new StepAccumulator({
    step: 0.5, min: 5, max: 35, debounceMs: 600,
    send: async (t) => { sent.push(t); await new Promise<void>((r) => { timers.push({ at: now + sendMs, fn: r, id: ++id }); }); },
    setTimer: (fn, ms) => { timers.push({ at: now + ms, fn, id: ++id }); return id; },
    clearTimer: (t) => { const i = timers.findIndex((x) => x.id === t); if (i >= 0) timers.splice(i, 1); },
  });
  const advance = async (ms: number) => {
    const end = now + ms;
    for (;;) {
      timers.sort((a, b) => a.at - b.at);
      const t = timers[0];
      if (!t || t.at > end) break;
      now = t.at; timers.shift(); t.fn();
      await Promise.resolve(); await Promise.resolve();
    }
    now = end;
  };
  return { acc, sent, advance };
}

describe('accumulating stepper (P1-1a, R3-08)', () => {
  it('three quick taps send ONE command with +1.5', async () => {
    const { acc, sent, advance } = rig();
    expect(acc.tap(1, 21.5)).toBe(22);
    await advance(100);
    expect(acc.tap(1, 21.5)).toBe(22.5);
    await advance(100);
    expect(acc.tap(1, 21.5)).toBe(23);
    expect(acc.pending).toBe(23);
    await advance(500);
    expect(sent).toEqual([]);
    await advance(200);
    expect(sent).toEqual([23]);
  });
  it('mixed directions and clamping', async () => {
    const { acc, sent, advance } = rig();
    acc.tap(-1, 5.2); acc.tap(-1, 5.2);
    expect(acc.pending).toBe(5);
    acc.tap(1, 5.2);
    await advance(700);
    expect(sent).toEqual([5.5]);
  });
  it('taps while a command is in flight accumulate and are sent after it', async () => {
    const { acc, sent, advance } = rig(2000);
    acc.tap(1, 20);
    await advance(700);
    expect(sent).toEqual([20.5]);
    acc.tap(1, 20); // base is stale (20) but the pending target wins: 21.0
    expect(acc.pending).toBe(21);
    await advance(700); // debounce fires while the first is still in flight: waits
    expect(sent).toEqual([20.5]);
    await advance(2500);
    await advance(2500);
    expect(sent).toEqual([20.5, 21]);
  });
  it('confirmed() clears the pending mark only once the value matches and nothing is waiting', async () => {
    const { acc, advance } = rig();
    acc.tap(1, 20);
    acc.confirmed(20.5); // still debouncing: keep
    expect(acc.pending).toBe(20.5);
    await advance(700); await advance(10);
    acc.confirmed(20);
    expect(acc.pending).toBe(20.5);
    acc.confirmed(20.5);
    expect(acc.pending).toBeNull();
  });
});
