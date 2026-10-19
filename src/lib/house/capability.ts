/** Renderer choice and the performance probe for the House tab (pure, unit-tested). Spec section 4.8. */
export type RendererPref = 'auto' | '3d' | '2d';

export interface Capabilities {
  webgl2: boolean;
  deviceMemory?: number;
  hardwareConcurrency?: number;
  reducedMotion: boolean;
  viewportWidth: number;
  saveData: boolean;
  /** an earlier performance probe failed on this device and the user has not asked for 3D since */
  perfFallback: boolean;
}

export type Renderer = '3d' | '2d';

/**
 * The user's choice wins ('3d' / '2d'), except that 3D without WebGL2 is impossible. In `auto`, 2D is used when
 * WebGL2 is missing, the device is weak (deviceMemory <= 3 GB or <= 4 cores), reduced motion is on with a
 * narrow viewport, Save-Data is on, or the probe failed before.
 */
export function decideRenderer(caps: Capabilities, pref: RendererPref): Renderer {
  if (!caps.webgl2) return '2d';
  if (pref !== 'auto') return pref;
  if (caps.perfFallback) return '2d';
  if (caps.deviceMemory !== undefined && caps.deviceMemory <= 3) return '2d';
  if (caps.hardwareConcurrency !== undefined && caps.hardwareConcurrency <= 4) return '2d';
  if (caps.reducedMotion && caps.viewportWidth < 500) return '2d';
  if (caps.saveData) return '2d';
  return '3d';
}

export function detectCapabilities(perfFallback: boolean, env: { nav?: any; win?: any; doc?: any } = {}): Capabilities {
  const nav: any = env.nav ?? (typeof navigator !== 'undefined' ? navigator : {});
  const win: any = env.win ?? (typeof window !== 'undefined' ? window : undefined);
  const doc: any = env.doc ?? (typeof document !== 'undefined' ? document : undefined);
  let webgl2: boolean;
  try {
    const gl = doc?.createElement('canvas').getContext('webgl2');
    webgl2 = !!gl;
    // release the probe context at once: iOS allows only about 16 live WebGL contexts (R2-24)
    gl?.getExtension?.('WEBGL_lose_context')?.loseContext?.();
  } catch { webgl2 = false; }
  return {
    webgl2, perfFallback,
    deviceMemory: typeof nav.deviceMemory === 'number' ? nav.deviceMemory : undefined,
    hardwareConcurrency: typeof nav.hardwareConcurrency === 'number' ? nav.hardwareConcurrency : undefined,
    reducedMotion: !!win?.matchMedia?.('(prefers-reduced-motion: reduce)').matches,
    viewportWidth: win?.innerWidth ?? 1024,
    saveData: !!nav.connection?.saveData,
  };
}

export const PROBE_FIRST_FRAME_MS = 1500;
export const PROBE_AVG_FRAME_MS = 33;

export type ProbeVerdict = { ok: true } | { ok: false; reason: 'first-frame' | 'frame-time' };

/** First frame later than 1500 ms, or an average frame time over 33 ms during the first 2 s of interaction, means "too slow". */
export function evaluateProbe(m: { firstFrameMs?: number; frameTimesMs?: number[] }): ProbeVerdict {
  if (m.firstFrameMs !== undefined && m.firstFrameMs > PROBE_FIRST_FRAME_MS) return { ok: false, reason: 'first-frame' };
  const f = m.frameTimesMs ?? [];
  if (f.length >= 5 && f.reduce((a, b) => a + b, 0) / f.length > PROBE_AVG_FRAME_MS) return { ok: false, reason: 'frame-time' };
  return { ok: true };
}
