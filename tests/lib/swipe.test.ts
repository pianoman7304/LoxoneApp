import { describe, expect, it } from 'vitest';
import { isEdgeSwipeBack } from '../../src/lib/swipe';

describe('edge swipe back decision', () => {
  it('accepts a rightward swipe that starts at the left edge', () => {
    expect(isEdgeSwipeBack({ x: 4, y: 300 }, { x: 140, y: 320 })).toBe(true);
  });
  it('ignores swipes that start away from the edge, are too short, or are mostly vertical', () => {
    expect(isEdgeSwipeBack({ x: 60, y: 300 }, { x: 220, y: 300 })).toBe(false);
    expect(isEdgeSwipeBack({ x: 4, y: 300 }, { x: 50, y: 300 })).toBe(false);
    expect(isEdgeSwipeBack({ x: 4, y: 300 }, { x: 100, y: 500 })).toBe(false);
    expect(isEdgeSwipeBack({ x: 4, y: 300 }, { x: -50, y: 300 })).toBe(false);
  });
});

import { EDGE_SWIPE_EXCLUDE, detectEnv, isPushedRoute, shouldArmJsFallback, startsInExcludedZone } from '../../src/lib/swipe';

describe('edge swipe scope (P0-8)', () => {
  it('is on pushed routes only', () => {
    for (const p of ['/device/abc', '/rooms/xyz', '/house/map', '/settings', '/settings/']) expect(isPushedRoute(p), p).toBe(true);
    for (const p of ['/', '/rooms', '/rooms/', '/insights', '/house', '/search', '/house?room=1']) expect(isPushedRoute(p), p).toBe(false);
  });
  it('touches that start on a canvas, the House stage, a chip row or a marked element are excluded', () => {
    const el = (matches: boolean) => ({ closest: (sel: string) => (matches && sel === EDGE_SWIPE_EXCLUDE ? {} : null) });
    expect(startsInExcludedZone(el(true))).toBe(true);
    expect(startsInExcludedZone(el(false))).toBe(false);
    expect(startsInExcludedZone({})).toBe(false); // not an element
    expect(EDGE_SWIPE_EXCLUDE).toContain('canvas');
    expect(EDGE_SWIPE_EXCLUDE).toContain('.house-stage');
    expect(EDGE_SWIPE_EXCLUDE).toContain('.chips-scroll');
    expect(EDGE_SWIPE_EXCLUDE).toContain('[data-no-edge-swipe]');
  });
  it('the JS fallback is armed only when nothing native handles the gesture', () => {
    expect(shouldArmJsFallback({ tauri: true, nativeAvailable: true, ios: true, standalone: false })).toBe(false); // native gesture
    expect(shouldArmJsFallback({ tauri: true, nativeAvailable: false, ios: false, standalone: false })).toBe(true);
    expect(shouldArmJsFallback({ tauri: false, nativeAvailable: false, ios: true, standalone: false })).toBe(false); // iOS Safari has its own edge-back
    expect(shouldArmJsFallback({ tauri: false, nativeAvailable: false, ios: true, standalone: true })).toBe(true); // home-screen web app
    expect(shouldArmJsFallback({ tauri: false, nativeAvailable: false, ios: false, standalone: false })).toBe(true);
  });
  it('detects iOS Safari, iPadOS and standalone mode', () => {
    expect(detectEnv({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari' }, false)).toEqual({ ios: true, standalone: false });
    expect(detectEnv({ userAgent: 'Mozilla/5.0 (Macintosh)', platform: 'MacIntel', maxTouchPoints: 5 }, false).ios).toBe(true);
    expect(detectEnv({ userAgent: 'Mozilla/5.0 (Macintosh)', platform: 'MacIntel', maxTouchPoints: 0 }, false).ios).toBe(false);
    expect(detectEnv({ userAgent: 'iPhone', standalone: true }, false).standalone).toBe(true);
    expect(detectEnv({ userAgent: 'iPhone' }, true).standalone).toBe(true);
  });
});
