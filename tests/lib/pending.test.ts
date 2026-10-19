import { describe, expect, it } from 'vitest';
import { PendingTracker } from '../../src/app/pending';

function make() {
  const timers: { fn: () => void; ms: number; id: number; live: boolean }[] = [];
  const timeouts: [string, boolean][] = [];
  const t = new PendingTracker({
    timeoutMs: 4000,
    onTimeout: (u, a) => timeouts.push([u, a]),
    setTimer: (fn, ms) => { const x = { fn, ms, id: timers.length, live: true }; timers.push(x); return x; },
    clearTimer: (x) => { (x as any).live = false; },
  });
  const fire = () => timers.filter((x) => x.live).forEach((x) => { x.live = false; x.fn(); });
  return { t, timeouts, fire, timers };
}

describe('pending/ack command feedback', () => {
  it('marks pending until a state event of the control arrives', () => {
    const { t } = make();
    t.begin('c1', ['s1', 's2']);
    expect(t.isPending('c1')).toBe(true);
    t.notifyState('other');
    expect(t.isPending('c1')).toBe(true);
    t.notifyState('s2');
    expect(t.isPending('c1')).toBe(false);
  });
  it('a double tap is detectable (guard) and a second begin restarts the timer', () => {
    const { t, timers } = make();
    t.begin('c1', ['s1']);
    expect(t.isPending('c1')).toBe(true);
    t.begin('c1', ['s1']);
    expect(timers.filter((x) => x.live)).toHaveLength(1);
  });
  it('times out after 4 s and reports an un-acked command', () => {
    const { t, timeouts, fire, timers } = make();
    t.begin('c1', ['s1']);
    expect(timers[0].ms).toBe(4000);
    fire();
    expect(t.isPending('c1')).toBe(false);
    expect(timeouts).toEqual([['c1', false]]);
  });
  it('an acked command without a state change is released with acked=true', () => {
    const { t, timeouts, fire } = make();
    t.begin('c1', ['s1']);
    t.ack('c1');
    fire();
    expect(timeouts).toEqual([['c1', true]]);
  });
  it('fail() releases at once without a timeout callback', () => {
    const { t, timeouts, fire } = make();
    t.begin('c1', ['s1']);
    t.fail('c1');
    fire();
    expect(t.isPending('c1')).toBe(false);
    expect(timeouts).toEqual([]);
  });
  it('notifies subscribers', () => {
    const { t } = make();
    let n = 0;
    t.subscribe(() => n++);
    t.begin('c1', ['s1']); t.notifyState('s1');
    expect(n).toBe(2);
  });
});
