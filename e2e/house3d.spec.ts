import { type Page, expect, test } from '@playwright/test';
import { loginDemo, mockSet } from './helpers';

/**
 * 3D House tab. Chromium renders WebGL through SwiftShader (see the `house3d` project in playwright.config.ts).
 * `window.__house` (published with ?e2e=1) exposes `ready`, `project(roomId)` and `setPreset(name)`.
 * Run with `npm run e2e:3d`; a GPU-less CI can skip the project.
 */
const open = async (page: Page, q = '') => {
  await page.goto(`/house?e2e=1&renderer=3d${q}`);
  await page.waitForFunction(() => (window as any).__house?.ready === true, undefined, { timeout: 60_000 });
};
async function tapRoom3D(page: Page, id: string) {
  const p = await page.evaluate((rid) => (window as any).__house.project(rid), id);
  expect(p, `${id} is on screen`).toBeTruthy();
  await page.mouse.click(p.x, p.y);
}
/** standard deviation of the luminance of the composited canvas (a blank canvas is ~0) */
async function canvasStdDev(page: Page): Promise<number> {
  return page.evaluate(async () => {
    const c = document.querySelector('canvas') as HTMLCanvasElement;
    const img = new Image();
    img.src = c.toDataURL('image/png');
    await img.decode();
    const t = document.createElement('canvas');
    t.width = 160; t.height = 100;
    const g = t.getContext('2d')!;
    g.drawImage(img, 0, 0, 160, 100);
    const d = g.getImageData(0, 0, 160, 100).data;
    let sum = 0, sum2 = 0;
    const n = d.length / 4;
    for (let i = 0; i < d.length; i += 4) { const l = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]; sum += l; sum2 += l * l; }
    const mean = sum / n;
    return Math.sqrt(sum2 / n - mean * mean);
  });
}
const level = (page: Page, l: string) => page.getByRole('group', { name: 'Level' }).getByRole('button', { name: l, exact: true }).click();
const settle = async (page: Page) => { await page.waitForTimeout(500); };

test.beforeEach(async ({ page }) => {
  await mockSet('Licht Küche', 'activeMoods', '[778]');
  await loginDemo(page);
  await page.evaluate(() => { const s = JSON.parse(localStorage.getItem('lox.settings.v1') ?? '{}'); s.house = {}; localStorage.setItem('lox.settings.v1', JSON.stringify(s)); });
});

test('the 3D scene loads from the local GLB, renders something, and never talks to a CDN', async ({ page }) => {
  const hosts = new Set<string>();
  page.on('request', (r) => { const u = new URL(r.url()); if (!['127.0.0.1', 'localhost'].includes(u.hostname)) hosts.add(u.host); });
  await open(page);
  await expect(page.getByTestId('house-3d')).toBeVisible();
  expect(await canvasStdDev(page)).toBeGreaterThan(8);
  expect([...hosts]).toEqual([]);
});

test('level peel: Roof and the levels above are hidden, the rest stays', async ({ page }) => {
  await open(page);
  expect(await page.evaluate(() => (window as any).__house.groups())).toEqual({ Roof: true, Level_OG: true, Level_EG: true, Level_UG: true, Site: true });
  await level(page, 'EG');
  await settle(page);
  expect(await page.evaluate(() => (window as any).__house.groups())).toEqual({ Roof: false, Level_OG: false, Level_EG: true, Level_UG: true, Site: true });
  await level(page, 'UG');
  await settle(page);
  expect(await page.evaluate(() => (window as any).__house.groups())).toEqual({ Roof: false, Level_OG: false, Level_EG: false, Level_UG: true, Site: false });
  await level(page, 'OG');
  await settle(page);
  expect(await page.evaluate(() => (window as any).__house.groups())).toMatchObject({ Roof: false, Level_OG: true, Level_EG: true });
});

test('a real raycast on a room opens its room page (EG, Küche)', async ({ page }) => {
  await open(page);
  await level(page, 'EG');
  await settle(page);
  await tapRoom3D(page, 'Room_EG_kueche');
  await expect(page).toHaveURL(/\/rooms\/[0-9a-f-]+$/, { timeout: 10_000 });
  await expect(page.getByRole('heading', { name: 'Küche', level: 1 })).toBeVisible();
});

test('tapping a room of another level does nothing: only the selected level is pickable', async ({ page }) => {
  await open(page);
  await level(page, 'EG');
  await settle(page);
  // the centroid of an OG room is covered by the (hidden) level above: nothing is picked on the EG view
  const p = await page.evaluate(() => (window as any).__house.project('Room_OG_eltern'));
  if (p) { await page.mouse.click(p.x, p.y); await page.waitForTimeout(400); }
  await expect(page).toHaveURL(/\/house/);
});

test('an unlinked room opens the link sheet', async ({ page }) => {
  await open(page);
  await level(page, 'EG');
  await settle(page);
  await tapRoom3D(page, 'Room_EG_geraete');
  await expect(page.getByTestId('link-sheet')).toBeVisible();
  await page.getByRole('button', { name: 'Cancel' }).click();
});

test('badges and labels have a fixed screen size and follow the live state (lights on in the Küche)', async ({ page }) => {
  await open(page);
  await level(page, 'EG');
  await settle(page);
  await expect(page.locator('.chip3d[data-tone="on"]')).toHaveCount(0);
  await mockSet('Licht Küche', 'activeMoods', '[2]');
  const chip = page.locator('.chip3d[data-tone="on"]').first();
  await expect(chip).toBeVisible({ timeout: 10_000 });
  await expect(chip).toContainText('1');
  const m = await chip.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const after = getComputedStyle(el, '::after');
    return { h: r.height, w: r.width, font: parseFloat(getComputedStyle(el).fontSize), inset: parseFloat(after.top) };
  });
  expect(m.h).toBeGreaterThanOrEqual(28);
  expect(m.font).toBeGreaterThanOrEqual(12);
  expect(m.h - 2 * m.inset).toBeGreaterThanOrEqual(44); // the ::after hit area reaches 44 pt
  await mockSet('Licht Küche', 'activeMoods', '[778]');
});

test('rooms are named in 3D: fixed-size chips, none overlapping, all inside the canvas', async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 });
  await open(page);
  await level(page, 'EG');
  await settle(page);
  const labels = await page.evaluate(() => (window as any).__houseLabels());
  expect(labels.length).toBeGreaterThanOrEqual(3);
  const canvas = (await page.locator('canvas').boundingBox())!;
  for (const l of labels) {
    expect(l.h, l.text).toBeGreaterThanOrEqual(28);
    expect(l.x, l.text).toBeGreaterThanOrEqual(canvas.x - 1);
    expect(l.x + l.w, l.text).toBeLessThanOrEqual(canvas.x + canvas.width + 1);
  }
  for (let i = 0; i < labels.length; i++) for (let j = i + 1; j < labels.length; j++) {
    const a = labels[i], b = labels[j];
    expect(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y, `${a.text} / ${b.text}`).toBe(true);
  }
});

test('the rooms of the selected level are always visible (fill + outline), unmapped ones dashed (all lights off)', async ({ page }) => {
  await open(page);
  await level(page, 'EG');
  await settle(page);
  expect(await canvasStdDev(page)).toBeGreaterThan(8);
  // the Geräte is not linked: its chip says so with a dashed border
  await expect(page.locator('.chip3d[data-unmapped="true"]').first()).toBeAttached();
});

test('"All" is an overview: one summary chip per level, a tap on the house peels to the level under it, rooms are not pickable', async ({ page }) => {
  await open(page);
  await expect(page.getByTestId('level-chip')).toHaveCount(3);
  await expect(page.locator('.chip3d[data-room]')).toHaveCount(0); // no room chips under "All"
  const p = await page.evaluate(() => (window as any).__house.project('Room_EG_wohnen'));
  await page.mouse.click(p.x, p.y); // the roof or a wall is hit first: a floor opens, never a room
  await expect(page).toHaveURL(/\/house/);
  await expect(page.getByRole('group', { name: 'Level' }).getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'false');
  await level(page, 'All');
  await settle(page);
  await page.getByTestId('level-chip').filter({ hasText: 'UG' }).click();
  await expect(page.getByRole('group', { name: 'Level' }).getByRole('button', { name: 'UG', exact: true })).toHaveAttribute('aria-pressed', 'true');
});

test('P1-7a: a visible 2D | 3D switch in the header, not hidden in the menu', async ({ page }) => {
  await open(page);
  const view = page.getByRole('group', { name: 'View' });
  await expect(view.getByRole('button', { name: '3D', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await view.getByRole('button', { name: '2D', exact: true }).click();
  await expect(page.getByTestId('house-2d')).toBeVisible();
  await expect(view.getByRole('button', { name: '2D', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await view.getByRole('button', { name: '3D', exact: true }).click();
  await expect(page.getByTestId('house-3d')).toBeVisible();
  const box = (await view.boundingBox())!;
  expect(box.y).toBeLessThan(200); // in the header, above the stage
});

test('P1-7b: the walls of the active level are cut at about 1 m; the other levels and "All" are not', async ({ page }) => {
  await open(page);
  let c = await page.evaluate(() => (window as any).__house.cut());
  expect(c.active).toBe(false);
  expect(c.clipped).toBe(0);
  await level(page, 'EG');
  await settle(page);
  c = await page.evaluate(() => (window as any).__house.cut());
  expect(c.active).toBe(true);
  expect(c.cutY - c.floorY).toBeCloseTo(1.0, 2);
  expect(c.clipped).toBeGreaterThanOrEqual(2);
  expect(c.clipped).toBeLessThan(c.wallsTotal); // only the EG's meshes
  await level(page, 'All');
  await settle(page);
  expect((await page.evaluate(() => (window as any).__house.cut())).clipped).toBe(0);
});

test('P1-7d: a compact chip keeps the room name next to its value', async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 });
  await open(page);
  await level(page, 'EG');
  await page.getByRole('button', { name: /Lights/ }).first().click().catch(() => undefined);
  await settle(page);
  const labels = await page.evaluate(() => (window as any).__houseLabels());
  for (const l of labels) expect(l.text, `chip ${l.id}`).toMatch(/[A-Za-zÄÖÜäöüé]{2}/);
});

test('the camera fits the rooms of the level: at least 85 % of the canvas width on a phone (P1-3)', async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 });
  await open(page);
  for (const l of ['EG', 'OG', 'UG']) {
    await level(page, l);
    await settle(page);
    const e = await page.evaluate(() => (window as any).__house.extent());
    expect(e, l).toBeTruthy();
    expect((e.x1 - e.x0) / e.w, l).toBeGreaterThanOrEqual(0.85);
    expect(e.x0, l).toBeGreaterThanOrEqual(-2);
    expect(e.x1, l).toBeLessThanOrEqual(e.w + 2);
  }
});

test('Model style by default (vegetation hidden), "Realistic" in the menu brings the garden back; presets live in the menu', async ({ page }) => {
  await open(page);
  await expect(page.getByTestId('house-scene')).toHaveAttribute('data-style', 'model');
  expect((await page.evaluate(() => (window as any).__house.style())).hiddenSite).toBeGreaterThan(5);
  await page.getByTestId('house-menu').click();
  for (const n of ['Overview', 'Street', 'Garden']) await expect(page.getByRole('menuitem', { name: n })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Plan', exact: true })).toHaveCount(0);
  await page.getByRole('menuitemradio', { name: 'Realistic' }).click();
  await expect(page.getByTestId('house-scene')).toHaveAttribute('data-style', 'realistic');
  await expect.poll(async () => (await page.evaluate(() => (window as any).__house.style())).hiddenSite).toBe(0);
  await page.getByTestId('house-menu').click();
  await page.getByRole('menuitem', { name: 'Street' }).click();
  await page.waitForTimeout(300);
  expect(await canvasStdDev(page)).toBeGreaterThan(5);
  await expect(page.getByRole('button', { name: 'Reset view' })).toBeVisible(); // Reset stays on the canvas
});

test('camera presets keep the house in view', async ({ page }) => {
  await open(page);
  for (const name of ['overview', 'street', 'garden']) {
    await page.evaluate((n) => (window as any).__house.setPreset(n), name);
    await page.waitForTimeout(250);
    expect(await canvasStdDev(page), name).toBeGreaterThan(5);
  }
  await level(page, 'EG');
  await settle(page);
  const p = await page.evaluate(() => (window as any).__house.project('Room_EG_wohnen'));
  expect(p).toBeTruthy();
});

test('the performance probe falls back to the 2D plan and remembers it', async ({ page }) => {
  // renderer 'auto' on a capable desktop picks 3D; forceSlow makes the probe fail once the scene is ready
  await page.goto('/house?e2e=1&forceSlow=1');
  await expect(page.getByTestId('house-2d')).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('.toast').filter({ hasText: 'Switched to the 2D plan for speed' })).toBeVisible();
  await page.goto('/house'); // renderer 'auto': the failed probe is remembered
  await expect(page.getByTestId('house-2d')).toBeVisible();
  // the user can ask for 3D again
  await page.getByRole('group', { name: 'View' }).getByRole('button', { name: '3D', exact: true }).click();
  await expect(page.getByTestId('house-3d')).toBeVisible();
});

test('screenshots: EG with lights on, and the peeled UG', async ({ page }) => {
  await mockSet('Licht Küche', 'activeMoods', '[2]');
  await open(page);
  await level(page, 'EG');
  await settle(page);
  await page.waitForTimeout(500);
  await expect(page.getByTestId('house-scene')).toHaveScreenshot('house-eg-lights.png', { maxDiffPixelRatio: 0.03 });
  await level(page, 'UG');
  await settle(page);
  await page.waitForTimeout(500);
  await expect(page.getByTestId('house-scene')).toHaveScreenshot('house-ug.png', { maxDiffPixelRatio: 0.03 });
  await mockSet('Licht Küche', 'activeMoods', '[778]');
});
