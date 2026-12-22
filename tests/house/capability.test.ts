import { describe, expect, it } from 'vitest';
import { type Capabilities, decideRenderer, detectCapabilities, evaluateProbe } from '@bramasole/core/house/capability';

const good: Capabilities = { webgl2: true, deviceMemory: 8, hardwareConcurrency: 8, reducedMotion: false, viewportWidth: 1440, saveData: false, perfFallback: false };

describe('decideRenderer', () => {
  it('3D on a capable desktop and on a capable phone', () => {
    expect(decideRenderer(good, 'auto')).toBe('3d');
    expect(decideRenderer({ ...good, viewportWidth: 393, deviceMemory: undefined, hardwareConcurrency: 6 }, 'auto')).toBe('3d'); // iPhone 13+
  });
  const table: [Partial<Capabilities>, string][] = [
    [{ webgl2: false }, 'no WebGL2'],
    [{ deviceMemory: 3 }, 'deviceMemory <= 3'],
    [{ hardwareConcurrency: 4 }, 'hardwareConcurrency <= 4'],
    [{ reducedMotion: true, viewportWidth: 393 }, 'reduced motion on a phone'],
    [{ saveData: true }, 'Save-Data'],
    [{ perfFallback: true }, 'a failed performance probe'],
  ];
  for (const [over, why] of table) it(`auto picks 2D for ${why}`, () => expect(decideRenderer({ ...good, ...over }, 'auto')).toBe('2d'));
  it('reduced motion alone does not force 2D on a wide screen', () => {
    expect(decideRenderer({ ...good, reducedMotion: true }, 'auto')).toBe('3d');
  });
  it('the user override wins, except that 3D needs WebGL2', () => {
    expect(decideRenderer({ ...good, saveData: true, perfFallback: true, deviceMemory: 1 }, '3d')).toBe('3d');
    expect(decideRenderer(good, '2d')).toBe('2d');
    expect(decideRenderer({ ...good, webgl2: false }, '3d')).toBe('2d');
  });
});

describe('detectCapabilities', () => {
  it('reads navigator, matchMedia and WebGL2 support', () => {
    const doc = { createElement: () => ({ getContext: (k: string) => (k === 'webgl2' ? {} : null) }) };
    const win = { innerWidth: 393, matchMedia: () => ({ matches: true }) };
    const nav = { deviceMemory: 4, hardwareConcurrency: 6, connection: { saveData: true } };
    expect(detectCapabilities(true, { nav, win, doc })).toEqual({ webgl2: true, perfFallback: true, deviceMemory: 4, hardwareConcurrency: 6, reducedMotion: true, viewportWidth: 393, saveData: true });
  });
  it('releases the probe WebGL context at once (iOS keeps about 16 live contexts)', () => {
    let lost = 0;
    const gl = { getExtension: (n: string) => (n === 'WEBGL_lose_context' ? { loseContext: () => { lost++; } } : null) };
    detectCapabilities(false, { nav: {}, win: undefined, doc: { createElement: () => ({ getContext: () => gl }) } });
    expect(lost).toBe(1);
  });
  it('survives missing APIs', () => {
    const c = detectCapabilities(false, { nav: {}, win: undefined, doc: { createElement: () => { throw new Error('no'); } } });
    expect(c).toMatchObject({ webgl2: false, reducedMotion: false, saveData: false, deviceMemory: undefined });
  });
});

describe('performance probe', () => {
  it('fails when the first frame takes longer than 1.5 s', () => {
    expect(evaluateProbe({ firstFrameMs: 1501 })).toEqual({ ok: false, reason: 'first-frame' });
    expect(evaluateProbe({ firstFrameMs: 900 })).toEqual({ ok: true });
  });
  it('fails when the average frame time exceeds 33 ms', () => {
    expect(evaluateProbe({ frameTimesMs: [40, 45, 38, 50, 42, 36] })).toEqual({ ok: false, reason: 'frame-time' });
    expect(evaluateProbe({ frameTimesMs: [16, 17, 16, 18, 16, 33] })).toEqual({ ok: true });
  });
  it('needs enough samples before judging the frame time', () => {
    expect(evaluateProbe({ frameTimesMs: [80, 90] })).toEqual({ ok: true });
  });
});
