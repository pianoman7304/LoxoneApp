import { invoke } from '@tauri-apps/api/core';
import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { isEdgeSwipeBack, type Pt } from '../lib/swipe';
import { isTauri } from '../lib/transports/tauri';

/**
 * Edge-swipe back (P0-6, F11). In the native app WKWebView's own gesture is enabled from Rust
 * (`native_swipe_back` reports it), which gives the interactive system animation. This 20 pt left-edge
 * pan is the fallback for everything else (browser, other platforms) and calls navigate(-1).
 */
export function EdgeSwipeBack() {
  const nav = useNavigate();
  useEffect(() => {
    let native = false;
    if (isTauri()) invoke<boolean>('native_swipe_back').then((v) => { native = v; }).catch(() => undefined);
    let start: Pt | null = null;
    const onStart = (e: TouchEvent) => { const t = e.touches[0]; start = e.touches.length === 1 && t ? { x: t.clientX, y: t.clientY } : null; };
    const onEnd = (e: TouchEvent) => {
      const t = e.changedTouches[0];
      const s = start; start = null;
      if (native || !s || !t) return;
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
