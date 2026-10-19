import { invoke } from '@tauri-apps/api/core';
import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { detectEnv, isEdgeSwipeBack, isPushedRoute, shouldArmJsFallback, startsInExcludedZone, type Pt } from '../lib/swipe';
import { isTauri } from '../lib/transports/tauri';

/**
 * Edge-swipe back (P0-8, F11, R2-08). Only on pushed routes (device, room, mapping, settings): on a root tab
 * there is nothing to go back to. In the native app the WKWebView gesture is switched on/off per route from Rust
 * (`set_native_swipe_back`) and the JS fallback waits for that answer. The JS fallback never starts on a canvas,
 * the House stage or a horizontally scrolling chip row (they own those touches), and is skipped in iOS Safari,
 * whose own edge-back would otherwise double it.
 */
export function EdgeSwipeBack() {
  const nav = useNavigate();
  const { pathname } = useLocation();
  const pushed = isPushedRoute(pathname);
  /** null until the native side answered (no fallback is armed before that) */
  const [native, setNative] = useState<boolean | null>(isTauri() ? null : false);

  useEffect(() => {
    if (!isTauri()) return;
    let off = false;
    invoke<boolean>('set_native_swipe_back', { enabled: pushed }).then((v) => { if (!off) setNative(v); }).catch(() => { if (!off) setNative(false); });
    return () => { off = true; };
  }, [pushed]);

  // The listeners are registered once. The route is read from the address bar at touch time (a React state would lag a
  // navigation by a frame) and the native answer from a ref.
  const nativeRef = useRef(native);
  nativeRef.current = native;

  useEffect(() => {
    const isArmed = () => isPushedRoute(window.location.pathname) && nativeRef.current !== null
      && shouldArmJsFallback({ tauri: isTauri(), nativeAvailable: nativeRef.current, ...detectEnv(navigator as never, window.matchMedia?.('(display-mode: standalone)').matches ?? false) });
    let start: Pt | null = null;
    const onStart = (e: TouchEvent) => {
      const t = e.touches[0];
      start = isArmed() && e.touches.length === 1 && t && !startsInExcludedZone(e.target) ? { x: t.clientX, y: t.clientY } : null;
    };
    const onEnd = (e: TouchEvent) => {
      const t = e.changedTouches[0];
      const s = start; start = null;
      if (!s || !t || !isArmed()) return;
      if (isEdgeSwipeBack(s, { x: t.clientX, y: t.clientY }) && (window.history.state?.idx ?? 0) > 0) nav(-1);
    };
    const onCancel = () => { start = null; };
    window.addEventListener('touchstart', onStart, { passive: true });
    window.addEventListener('touchend', onEnd, { passive: true });
    window.addEventListener('touchcancel', onCancel, { passive: true });
    return () => { window.removeEventListener('touchstart', onStart); window.removeEventListener('touchend', onEnd); window.removeEventListener('touchcancel', onCancel); };
  }, [nav]);
  return null;
}
