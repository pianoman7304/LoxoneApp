/** Edge-swipe-back gesture decision (pure). The gesture starts within `edge` px of the left screen edge. */
export interface Pt { x: number; y: number }

export function isEdgeSwipeBack(start: Pt, end: Pt, opts: { edge?: number; minDx?: number } = {}): boolean {
  const edge = opts.edge ?? 20, minDx = opts.minDx ?? 70;
  const dx = end.x - start.x, dy = end.y - start.y;
  return start.x <= edge && dx >= minDx && Math.abs(dy) <= dx * 0.6;
}

/**
 * Edge-back exists only on PUSHED screens (HIG): a device, a room, the room mapping, settings. On a root tab
 * (Home, Rooms, Insights, House, Search) there is nothing to go back to, so neither the JS fallback nor the native
 * WKWebView gesture is armed there (P0-8, R2-08).
 */
export function isPushedRoute(pathname: string): boolean {
  const p = pathname.replace(/\/+$/, '') || '/';
  return /^\/device\/[^/]+/.test(p) || /^\/rooms\/[^/]+/.test(p) || p === '/house/map' || p === '/settings';
}

/** Touches that start here belong to the content (orbit, pan, horizontal chip scrolling), never to the edge-back gesture. */
export const EDGE_SWIPE_EXCLUDE = 'canvas, .house-stage, .chips-scroll, [data-no-edge-swipe]';

export function startsInExcludedZone(target: unknown): boolean {
  const el = target as { closest?: (sel: string) => unknown } | null;
  return typeof el?.closest === 'function' && !!el.closest(EDGE_SWIPE_EXCLUDE);
}

export interface SwipeEnv { tauri: boolean; nativeAvailable: boolean; ios: boolean; standalone: boolean }

/** The JS fallback is armed only when nothing native handles the gesture: not in Tauri with the WKWebView gesture, and not in iOS Safari (its own edge-back would double it). */
export function shouldArmJsFallback(e: SwipeEnv): boolean {
  if (e.tauri) return !e.nativeAvailable;
  if (e.ios && !e.standalone) return false;
  return true;
}

export function detectEnv(nav: { userAgent: string; platform?: string; maxTouchPoints?: number; standalone?: boolean }, standaloneMedia: boolean): Pick<SwipeEnv, 'ios' | 'standalone'> {
  const ios = /iPad|iPhone|iPod/.test(nav.userAgent) || (nav.platform === 'MacIntel' && (nav.maxTouchPoints ?? 0) > 1);
  return { ios, standalone: nav.standalone === true || standaloneMedia };
}
