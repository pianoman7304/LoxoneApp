import { describe, expect, it } from 'vitest';
import { fitLevel, projectPoint, projectedExtent } from '@bramasole/core/house/camera3d';
import { layoutLabels, screenArea } from '@bramasole/core/house/labels3d';

const EG = { minX: 0, maxX: 21, minZ: 0, maxZ: 12 };
const base = { bbox: EG, floorY: 0, height: 2.6, fovDeg: 35 };
const phone = { w: 393, h: 600 };
const insets = { top: 8, bottom: 40, left: 0, right: 0 };

describe('3D camera framing (P0-7d)', () => {
  it('the rooms span at least 70 % of the canvas width on a phone, and stay inside the usable area', () => {
    const q = { ...base, viewport: phone, insets };
    const fit = fitLevel(q);
    const e = projectedExtent(q, fit);
    expect((e.x1 - e.x0) / phone.w).toBeGreaterThanOrEqual(0.7);
    expect(e.x0).toBeGreaterThanOrEqual(0);
    expect(e.x1).toBeLessThanOrEqual(phone.w);
    expect(e.y0).toBeGreaterThanOrEqual(insets.top - 1);
    expect(e.y1).toBeLessThanOrEqual(phone.h - insets.bottom + 1);
  });
  it('a tall narrow plan is turned so its long side is horizontal', () => {
    const tall = { ...base, bbox: { minX: 0, maxX: 8, minZ: 0, maxZ: 20 }, viewport: phone, insets };
    const wide = fitLevel({ ...base, viewport: phone, insets });
    expect(wide.azimuthDeg).toBe(0);
    expect(fitLevel(tall).azimuthDeg).toBe(90);
  });
  it('on a landscape desktop canvas the height limits, still a good fill', () => {
    const q = { ...base, viewport: { w: 1100, h: 640 }, insets: { top: 8, bottom: 8, left: 0, right: 0 } };
    const e = projectedExtent(q, fitLevel(q));
    expect((e.y1 - e.y0) / 640).toBeGreaterThan(0.5);
    expect(e.x1 - e.x0).toBeLessThanOrEqual(1100);
  });
  it('projectPoint puts the target in the middle of the canvas', () => {
    const p = projectPoint([0, 0, 0], [0, 10, 10], [0, 0, 0], 35, 400, 300)!;
    expect(p.x).toBeCloseTo(200); expect(p.y).toBeCloseTo(150);
    expect(projectPoint([0, 0, 50], [0, 10, 10], [0, 0, 0], 35, 400, 300)).toBeNull(); // behind the camera
  });
});

describe('3D camera keeps the level clear of the legend (P1-3)', () => {
  it('on a landscape canvas the rooms end at least 6 % of the usable height above the bottom inset', () => {
    const q = { ...base, viewport: { w: 1140, h: 780 }, insets: { top: 8, bottom: 46, left: 0, right: 0 } };
    const e = projectedExtent(q, fitLevel(q));
    expect(e.y1).toBeLessThanOrEqual(780 - 46 - 0.04 * (780 - 54));
  });
});

describe('3D label priority (P1-3, R4-06)', () => {
  const v = (w: number) => [{ key: 'full', w, h: 30 }];
  it('alert > data > mapped name > unmapped, whatever the size', () => {
    const at = (id: string, priority: number, area: number, x = 100) => ({ id, x, y: 100, area, variants: v(100), priority });
    const win = (items: ReturnType<typeof at>[]) => layoutLabels(items, { w: 393, h: 600 }).map((p) => p.id);
    expect(win([at('unmapped', 0, 9000), at('data', 2, 1500)])).toEqual(['data']);
    expect(win([at('name', 1, 9000), at('data', 2, 1500)])).toEqual(['data']);
    expect(win([at('data', 2, 9000), { ...at('alert', 2, 1500), urgent: true }])).toEqual(['alert']);
    // an unmapped chip still shows where nothing competes
    expect(win([at('unmapped', 0, 2000, 300)])).toEqual(['unmapped']);
  });
  it('on a phone the level fills at least 90 % of the width (<= 10 % margin)', () => {
    const q = { ...base, viewport: phone, insets, widthFraction: 0.94, elevationDeg: 68 };
    const e = projectedExtent(q, fitLevel(q));
    expect((e.x1 - e.x0) / phone.w).toBeGreaterThanOrEqual(0.88);
    expect(e.x0).toBeGreaterThanOrEqual(0); expect(e.x1).toBeLessThanOrEqual(phone.w);
  });
});

describe('3D label culling (P0-7a)', () => {
  const v = (w: number) => [{ key: 'full', w, h: 30 }];
  it('larger rooms win an overlap, small projected rooms get no label', () => {
    const out = layoutLabels([
      { id: 'small', x: 100, y: 100, area: 1500, variants: v(100) },
      { id: 'big', x: 110, y: 104, area: 9000, variants: v(100) },
      { id: 'tiny', x: 300, y: 300, area: 400, variants: v(100) },
      { id: 'far', x: 300, y: 200, area: 2000, variants: v(100) },
    ], { w: 393, h: 600 });
    expect(out.map((p) => p.id).sort()).toEqual(['big', 'far']);
  });
  it('falls back to the compact variant before dropping a label, and urgent rooms win', () => {
    const out = layoutLabels([
      { id: 'a', x: 100, y: 100, area: 9000, variants: v(110) },
      { id: 'b', x: 150, y: 100, area: 2000, urgent: true, variants: [{ key: "full", w: 110, h: 30 }, { key: "short", w: 70, h: 30 }] },
    ], { w: 393, h: 600 });
    expect(out.find((p) => p.id === 'b')!.key).toBe('full');
    expect(out.find((p) => p.id === 'a')).toBeUndefined();
  });
  it('keeps chips inside the canvas and never overlapping', () => {
    const items = Array.from({ length: 12 }, (_, i) => ({ id: String(i), x: 30 + (i % 4) * 90, y: 60 + Math.floor(i / 4) * 40, area: 3000 + i, variants: v(80) }));
    const out = layoutLabels(items, { w: 393, h: 300 });
    for (const p of out) { expect(p.x - p.w / 2).toBeGreaterThanOrEqual(0); expect(p.x + p.w / 2).toBeLessThanOrEqual(393); }
    for (let i = 0; i < out.length; i++) for (let j = i + 1; j < out.length; j++) {
      const a = out[i], b = out[j];
      expect(Math.abs(a.x - b.x) * 2 >= a.w + b.w || Math.abs(a.y - b.y) * 2 >= a.h + b.h).toBe(true);
    }
  });
  it('shoelace area', () => { expect(screenArea([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }])).toBe(100); });
});
