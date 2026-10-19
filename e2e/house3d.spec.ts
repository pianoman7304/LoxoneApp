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
  await expect(page.getByTestId('unmapped-sheet')).toBeVisible();
  await page.getByRole('button', { name: 'Cancel' }).click();
});

test('badges follow the live state (lights on in the Küche)', async ({ page }) => {
  await open(page);
  await level(page, 'EG');
  await settle(page);
  await expect(page.locator('.badge3d')).toHaveCount(0);
  await mockSet('Licht Küche', 'activeMoods', '[2]');
  await expect(page.locator('.badge3d').first()).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('.badge3d').first()).toContainText('1');
  await mockSet('Licht Küche', 'activeMoods', '[778]');
});

test('camera presets keep the house in view', async ({ page }) => {
  await open(page);
  for (const name of ['overview', 'street', 'garden', 'plan']) {
    await page.evaluate((n) => (window as any).__house.setPreset(n), name);
    await page.waitForTimeout(250);
    expect(await canvasStdDev(page), name).toBeGreaterThan(5);
  }
  await level(page, 'EG');
  await settle(page);
  await page.evaluate(() => (window as any).__house.setPreset('plan'));
  await page.waitForTimeout(250);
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
  await page.getByTestId('house-menu').click();
  await page.getByRole('menuitem', { name: '3D view' }).click();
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
