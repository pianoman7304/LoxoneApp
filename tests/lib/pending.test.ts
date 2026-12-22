import { describe, expect, it } from 'vitest';
import { PendingTracker } from '../../src/app/pending';
import { ackStateUuids } from '@bramasole/core/loxone/ack';
import type { LoxControl } from '@bramasole/core/loxone/structure';

function make() {
  const timers: { fn: () => void; ms: number; live: boolean; at: number }[] = [];
  let now = 0;
  const timeouts: [string, boolean][] = [];
  const acks: string[] = [];
  const t = new PendingTracker({
    onTimeout: (u, a) => timeouts.push([u, a]),
    onAck: (u) => acks.push(u),
    setTimer: (fn, ms) => { const x = { fn, ms, live: true, at: now + ms }; timers.push(x); return x; },
    clearTimer: (x) => { (x as { live: boolean }).live = false; },
  });
  /** advance the fake clock, firing due timers in order */
  const advance = (ms: number) => {
    const end = now + ms;
    for (;;) {
      const due = timers.filter((x) => x.live && x.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      now = due.at; due.live = false; due.fn();
    }
    now = end;
  };
  return { t, timeouts, acks, advance };
}

describe('pending/ack command feedback (P0-2)', () => {
  it('is released by a change of an ACK state, with one ack callback', () => {
    const { t, acks } = make();
    t.begin('c1', ['active']);
    expect(t.status('c1')).toBe('sending');
    t.notifyState('tempActual'); // an unrelated state ticks: still pending
    expect(t.isPending('c1')).toBe(true);
    t.notifyState('active');
    expect(t.isPending('c1')).toBe(false);
    expect(acks).toEqual(['c1']);
  });
  it('says "slow" at 4 s but does not fail; fails with a timeout at 15 s', () => {
    const { t, timeouts, advance } = make();
    t.begin('c1', ['s1']);
    advance(3999); expect(t.status('c1')).toBe('sending');
    advance(2); expect(t.status('c1')).toBe('slow');
    expect(timeouts).toEqual([]);
    advance(10_000); expect(t.status('c1')).toBe('slow');
    advance(1100);
    expect(t.status('c1')).toBe('idle');
    expect(timeouts).toEqual([['c1', false]]);
  });
  it('a late reply (after 4 s) releases without an error', () => {
    const { t, timeouts, advance } = make();
    t.begin('c1', ['s1']);
    advance(5000);
    t.ack('c1');
    expect(t.isPending('c1')).toBe(false);
    advance(20_000);
    expect(timeouts).toEqual([]);
  });
  it('a reply without a state change releases silently after a short grace', () => {
    const { t, timeouts, acks, advance } = make();
    t.begin('c1', ['s1']);
    advance(300); t.ack('c1');
    expect(t.isPending('c1')).toBe(true);
    advance(1600);
    expect(t.isPending('c1')).toBe(false);
    expect(timeouts).toEqual([]);
    expect(acks).toEqual([]); // no state change: no success haptic
  });
  it('fail() releases at once without a timeout callback', () => {
    const { t, timeouts, advance } = make();
    t.begin('c1', ['s1']);
    t.fail('c1'); advance(30_000);
    expect(t.isPending('c1')).toBe(false);
    expect(timeouts).toEqual([]);
  });
  it('a locked control (password sheet open) has no timeout and rejects nothing else until unlocked', () => {
    const { t, timeouts, advance } = make();
    t.lock('c1');
    expect(t.status('c1')).toBe('locked');
    advance(60_000);
    expect(t.status('c1')).toBe('locked');
    expect(timeouts).toEqual([]);
    t.begin('c1', ['s1']); // the send itself replaces the lock
    t.unlock('c1'); // must not clear the new pending entry
    expect(t.status('c1')).toBe('sending');
  });
  it('notifies subscribers', () => {
    const { t } = make();
    let n = 0;
    t.subscribe(() => n++);
    t.begin('c1', ['s1']); t.notifyState('s1');
    expect(n).toBe(2);
  });
});

describe('ack states per control type', () => {
  const ctl = (type: string, states: Record<string, string | string[]>): LoxControl => ({ uuidAction: 'x', name: 'x', type, states });
  it('uses the type-specific states, not any state', () => {
    const irc = ctl('IRoomControllerV2', { tempActual: 'a', comfortTemperatureOffset: 'b', overrideEntries: 'c', comfortTemperature: 'd', openWindow: 'e' });
    expect(ackStateUuids(irc).sort()).toEqual(['b', 'c', 'd']);
    expect(ackStateUuids(ctl('Jalousie', { position: 'p', up: 'u', down: 'd', targetPosition: 't', shadePosition: 's' })).sort()).toEqual(['d', 's', 't', 'u']);
    expect(ackStateUuids(ctl('Switch', { active: 'a', other: 'o' }))).toEqual(['a']);
    expect(ackStateUuids(ctl('Dimmer', { position: 'p', active: 'a' }))).toEqual(['p']);
    expect(ackStateUuids(ctl('LightControllerV2', { activeMoods: 'm', moodList: 'l' }))).toEqual(['m']);
    expect(ackStateUuids(ctl('Gate', { active: 'a', position: 'p', preventOpen: 'x' })).sort()).toEqual(['a', 'p']);
    expect(ackStateUuids(ctl('Alarm', { armed: 'a', level: 'l', armedAt: 'x', nextLevel: 'n' })).sort()).toEqual(['a', 'l', 'x']); // a delayed arm changes armedAt first
  });
  it('falls back to any state for unknown types or missing state names', () => {
    expect(ackStateUuids(ctl('Exotic', { a: '1', b: ['2', '3'] }))).toEqual(['1', '2', '3']);
    expect(ackStateUuids(ctl('Switch', { weird: 'w' }))).toEqual(['w']);
  });
});
