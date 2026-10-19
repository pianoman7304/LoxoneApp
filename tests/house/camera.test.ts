import { describe, expect, it } from 'vitest';
import { type Box, centre, clampTarget, computePreset, easeInOut, fitDistance, levelVisibility, orbitPosition } from '../../src/features/house/cameraPresets';

const house: Box = { min: [0, -3.4, -0.2], max: [17, 7.4, 18] };
const lvl = (y0: number, y1: number) => ({ box: { min: [0, y0, -0.2], max: [17, y1, 18] } as Box });
const input = { house, aspect: 16 / 9, levels: { UG: { ...lvl(-3.4, 0), floorY: -3.2 }, EG: { ...lvl(-0.3, 2.9), floorY: 0 }, OG: { ...lvl(2.8, 7.4), floorY: 2.86 } } };
const dist = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

describe('camera presets (from the world bounding box)', () => {
  it('fit distance fits the sphere in the narrower field of view', () => {
    const wide = fitDistance(house, 16 / 9), phone = fitDistance(house, 393 / 852);
    expect(phone).toBeGreaterThan(wide); // a portrait screen needs more distance
    expect(wide).toBeGreaterThan(30);
  });
  it('overview looks from the front-right at 35 degrees elevation, 1.15 x fit', () => {
    const p = computePreset('overview', input);
    expect(p.target).toEqual(centre(house));
    expect(dist(p.position, p.target)).toBeCloseTo(fitDistance(house, input.aspect) * 1.15, 5);
    expect(p.position[0]).toBeGreaterThan(p.target[0]);
    expect(p.position[2]).toBeGreaterThan(p.target[2]); // +z is the street side
    expect(Math.asin((p.position[1] - p.target[1]) / dist(p.position, p.target)) * 180 / Math.PI).toBeCloseTo(35, 5);
  });
  it('street is on the +z side at 20 degrees, garden on the -z side at 25 degrees', () => {
    const s = computePreset('street', input), g = computePreset('garden', input);
    expect(s.position[2]).toBeGreaterThan(centre(house)[2]);
    expect(g.position[2]).toBeLessThan(centre(house)[2]);
    expect(Math.asin((s.position[1] - s.target[1]) / dist(s.position, s.target)) * 180 / Math.PI).toBeCloseTo(20, 5);
    expect(Math.asin((g.position[1] - g.target[1]) / dist(g.position, g.target)) * 180 / Math.PI).toBeCloseTo(25, 5);
  });
  it('level presets target the centre of the level at its floor height from 60 degrees', () => {
    const p = computePreset('EG', input);
    expect(p.target[1]).toBe(0);
    expect(p.target[0]).toBeCloseTo(8.5);
    expect(Math.asin((p.position[1] - p.target[1]) / dist(p.position, p.target)) * 180 / Math.PI).toBeCloseTo(60, 5);
    expect(computePreset('UG', input).target[1]).toBe(-3.2);
    expect(computePreset('OG', input).target[1]).toBe(2.86);
  });
  it('plan looks almost straight down at the chosen level', () => {
    const p = computePreset('plan', { ...input, level: 'OG' });
    expect(p.target[1]).toBe(2.86);
    expect(Math.abs(p.position[0] - p.target[0])).toBeLessThan(2);
    expect(p.position[1] - p.target[1]).toBeGreaterThan(30);
  });
  it('orbit positions are on a sphere around the target', () => {
    const t: [number, number, number] = [1, 2, 3];
    expect(dist(orbitPosition(t, 10, 77, 12), t)).toBeCloseTo(10);
  });
  it('clamps the controls target to the house plus 5 m', () => {
    expect(clampTarget([100, 0, -50], house)).toEqual([22, 0, -5.2]);
    expect(clampTarget([5, 0, 5], house)).toEqual([5, 0, 5]);
  });
  it('easing is monotone from 0 to 1', () => {
    expect([0, 0.25, 0.5, 0.75, 1].map(easeInOut)).toEqual([0, 0.125, 0.5, 0.875, 1]);
  });
});

describe('level peel visibility', () => {
  it('All shows everything', () => expect(Object.values(levelVisibility('all')).every((v) => v === 1)).toBe(true));
  it('EG hides roof and OG, dims the UG, keeps the site', () => {
    expect(levelVisibility('EG')).toEqual({ Roof: 0, Level_OG: 0, Level_EG: 1, Level_UG: 0.35, Site: 1 });
  });
  it('OG hides only the roof; UG shows only itself and hides the site', () => {
    expect(levelVisibility('OG')).toMatchObject({ Roof: 0, Level_OG: 1, Level_EG: 0.35, Level_UG: 0.35, Site: 1 });
    expect(levelVisibility('UG')).toEqual({ Roof: 0, Level_OG: 0, Level_EG: 0, Level_UG: 1, Site: 0 });
  });
});
