import { type Page, expect, test } from '@playwright/test';
import path from 'node:path';
import { card, loginDemo, mockSet } from './helpers';

/**
 * Regenerates review/screenshots/*. Naming: {viewport}-{nn}-{screen}[-{variant}].png
 *   viewports: iphone (393x852 @3x), desktop (1440x900 @1x), plus dark variants of key screens.
 * Run with: npm run review:shots
 */
const OUT = path.resolve('review/screenshots');
const VIEWPORTS = [
  { name: 'iphone', viewport: { width: 393, height: 852 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true },
  { name: 'desktop', viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, isMobile: false, hasTouch: false },
] as const;

/** a shot of a loading screen shows defaults (R3-20): wait for "Live" and for the first states */
async function live(page: Page) {
  await expect(page.getByTestId('connection-banner')).toHaveCount(0, { timeout: 30_000 });
  await expect(page.locator('#main')).toHaveAttribute('data-states', 'ready', { timeout: 30_000 });
  // no card may still wait for its own state either (P0-1): "–" on a card is a loading screen, not a shot
  await expect(page.locator('[data-testid=device-card] [data-testid=card-value]', { hasText: /^–$/ })).toHaveCount(0, { timeout: 30_000 });
}

async function settle(page: Page) {
  await page.waitForLoadState('networkidle').catch(() => undefined);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(400);
}

for (const vp of VIEWPORTS) {
  test(`screenshots ${vp.name}`, async ({ browser, request }) => {
    test.setTimeout(180_000);
    const ctx = await browser.newContext({ viewport: vp.viewport, deviceScaleFactor: vp.deviceScaleFactor, isMobile: vp.isMobile, hasTouch: vp.hasTouch, colorScheme: 'light', reducedMotion: 'reduce' });
    const page = await ctx.newPage();
    const shot = async (n: string, name: string, opts: { full?: boolean } = {}) => {
      await settle(page);
      // full-page shots would show the fixed tab bar in the middle of the page (F46): hide it while capturing
      if (opts.full) await page.evaluate(() => { const st = document.createElement('style'); st.id = 'shot-hide-tabbar'; st.textContent = '.tabbar{display:none!important}'; document.head.appendChild(st); });
      // Tall pages: Chromium's own fullPage mode resizes the surface to the whole page, which fails above the GPU
      // texture limit at 3x (Insights lists every sensor). Grow the viewport to the page height instead, capped.
      const maxH = Math.floor(7_500 / vp.deviceScaleFactor);
      if (opts.full) {
        const h = await page.evaluate(() => document.documentElement.scrollHeight);
        await page.setViewportSize({ width: vp.viewport.width, height: Math.max(vp.viewport.height, Math.min(h, maxH)) });
        await page.waitForTimeout(250);
      }
      await page.screenshot({ path: path.join(OUT, `${vp.name}-${n}-${name}.png`) });
      if (opts.full) await page.setViewportSize(vp.viewport);
      if (opts.full) await page.evaluate(() => document.getElementById('shot-hide-tabbar')?.remove());
    };
    /** every navigation by URL reloads the app: wait for Live and the first states again (R4-18) */
    const go = async (url: string) => { await page.goto(url); await live(page); };
    const nav = async (label: string) => { await page.getByRole('link', { name: label, exact: true }).first().click(); };

    await mockSet('Licht Wohnen', 'activeMoods', '[778]');
    await mockSet('Licht Küche', 'activeMoods', '[2]');
    await mockSet('Fenster Küche', 'position', 0.3);
    await page.goto('/');
    await shot('01', 'login');

    await loginDemo(page);
    await live(page);
    await shot('02', 'home');
    await shot('03', 'home-full', { full: true });
    await card(page, 'Licht Wohnen').locator('.card-main').click();
    await expect(card(page, 'Licht Wohnen').getByTestId('card-value')).not.toHaveText('Off');
    await shot('04', 'home-light-on');

    await nav('Rooms');
    await expect(page.getByTestId('floor-EG')).toBeVisible();
    await shot('05', 'rooms', { full: true });
    await page.getByTestId('floor-EG').getByText('Wohnen').click();
    await expect(page.getByRole('heading', { name: 'Wohnen', level: 1 })).toBeVisible();
    await shot('06', 'room-detail', { full: true });

    await go('/search');
    await page.getByTestId('search-input').fill('licht');
    await expect(page.getByTestId('search-result').first()).toBeVisible();
    await shot('07', 'search');
    await page.getByTestId('search-input').fill('wohnen');
    await expect(page.getByTestId('search-group').first()).toBeVisible();
    await shot('07b', 'search-grouped', { full: true });

    for (const [n, name, title] of [['08', 'device-light', 'Licht Wohnen'], ['10', 'device-blind', 'Beschattung Süd'], ['11', 'device-climate', 'Raumregler Wohnen'], ['12', 'device-gate', 'Garagentor']] as const) {
      await go('/search');
      await page.getByTestId('search-input').fill(title);
      await page.getByTestId('search-result').first().click();
      await expect(page.getByRole('heading', { name: title, level: 1 })).toBeVisible();
      if (name === 'device-light') await expect(page.getByTestId('history')).toBeVisible();
      await shot(n, name, { full: true });
    }

    // P0-3: opening a door is confirmed first; the alarm offers its arm modes
    await go('/search');
    await page.getByTestId('search-input').fill('Garagentor Taster');
    await page.getByTestId('search-result').first().click();
    await page.getByTestId('push').click();
    await expect(page.getByTestId('confirm-yes')).toBeVisible();
    await shot('12b', 'confirm-open');
    await page.getByTestId('confirm-no').click();
    await go('/search');
    await page.getByTestId('search-input').fill('Alarmanlage');
    await page.getByTestId('search-result').first().click();
    await expect(page.getByTestId('alarm-panel')).toBeVisible();
    await shot('12c', 'device-alarm', { full: true });

    await go('/search');
    await page.getByTestId('search-input').fill('Temperatur Wohnen');
    await page.getByTestId('search-result').first().click();
    await expect(page.locator('.chart-host canvas').first()).toBeVisible({ timeout: 20_000 });
    await shot('09', 'device-sensor-24h', { full: true });
    await page.getByRole('button', { name: '30D', exact: true }).click();
    await expect(page.locator('.chart-host canvas').first()).toBeVisible({ timeout: 20_000 });
    await shot('09b', 'device-sensor-30d', { full: true });

    await nav('Insights');
    await expect(page.getByTestId('chart-card').first().locator('canvas')).toBeVisible({ timeout: 25_000 });
    await page.waitForTimeout(1500);
    await shot('13', 'insights-temperature', { full: true });
    await page.getByRole('button', { name: 'Energy' }).click();
    await expect(page.getByTestId('chart-card').first().locator('canvas')).toBeVisible({ timeout: 25_000 });
    await page.waitForTimeout(1500);
    await shot('14', 'insights-energy', { full: true });
    await page.getByRole('button', { name: 'CO₂' }).click();
    await page.getByRole('button', { name: '7D', exact: true }).click();
    await expect(page.getByTestId('chart-card').first().locator('canvas')).toBeVisible({ timeout: 25_000 });
    await page.waitForTimeout(1500);
    await shot('15', 'insights-co2-7d', { full: true });

    // House: 2D plan per level, an overlay mode, the mapping screen, then the 3D scene (all, EG and the climate overlay)
    await nav('House');
    await page.evaluate(() => { const st = JSON.parse(localStorage.getItem('lox.settings.v1') ?? '{}'); st.house = {}; localStorage.setItem('lox.settings.v1', JSON.stringify(st)); });
    for (const l of ['OG', 'EG', 'UG']) {
      await go(`/house?e2e=1&renderer=2d&level=${l}`);
      await expect(page.getByTestId(`plan-${l}`)).toBeVisible();
      await page.waitForFunction(() => (window as any).__house?.ready);
      await shot(`16${l === 'OG' ? 'a' : l === 'EG' ? 'b' : 'c'}`, `house-2d-${l.toLowerCase()}`);
    }
    await go('/house?e2e=1&renderer=2d&level=EG&mode=climate');
    await expect(page.getByTestId('plan-EG')).toBeVisible();
    await shot('16d', 'house-2d-climate');
    await go('/house?e2e=1&renderer=2d&level=EG&mode=air');
    await expect(page.getByTestId('plan-EG')).toBeVisible();
    await shot('16h', 'house-2d-air');
    await go('/house?e2e=1&renderer=2d');
    await expect(page.getByTestId('plan-OG')).toBeVisible();
    await shot('16i', 'house-2d-all');
    await go('/house/map');
    await expect(page.getByTestId('map-summary')).toBeVisible();
    await shot('16e', 'house-map');
    await page.getByTestId('map-row-Room_EG_geraete').click();
    await expect(page.getByTestId('link-sheet')).toBeVisible();
    await shot('16j', 'house-link-sheet');
    // 3D at dpr 2 with anti-aliasing (?hq=1): the shots show what a phone really renders
    await go('/house?e2e=1&hq=1&renderer=3d');
    await page.waitForFunction(() => (window as any).__house?.ready === true, undefined, { timeout: 60_000 });
    await page.waitForTimeout(800);
    await shot('16f', 'house-3d-overview');
    await go('/house?e2e=1&hq=1&renderer=3d&level=EG');
    await page.waitForFunction(() => (window as any).__house?.ready === true, undefined, { timeout: 60_000 });
    await page.waitForTimeout(1000);
    await shot('16g', 'house-3d-eg-peeled');
    await go('/house?e2e=1&hq=1&renderer=3d&level=EG&mode=climate');
    await page.waitForFunction(() => (window as any).__house?.ready === true, undefined, { timeout: 60_000 });
    await page.waitForTimeout(1000);
    await shot('16k', 'house-3d-eg-climate');
    await go('/settings');
    await shot('17', 'settings', { full: true });

    // offline banner
    await go('/');
    await expect(page.getByRole('heading', { name: 'Bramasole Maienfeld' })).toBeVisible();
    const ctxApi = await page.request.get('http://127.0.0.1:7791/__mock/mute?on=1');
    expect(ctxApi.ok()).toBeTruthy();
    await page.request.get('http://127.0.0.1:7791/__mock/kick?code=4007');
    await expect(page.getByTestId('connection-banner')).toBeVisible({ timeout: 10_000 });
    await shot('18', 'banner-offline');
    await page.request.get('http://127.0.0.1:7791/__mock/mute?on=0');

    // dark mode variants: the SAME page and the SAME collected data as the light shots, only the colour scheme changes (R4-18)
    await page.emulateMedia({ colorScheme: 'dark' });
    await go('/');
    await settle(page);
    await page.screenshot({ path: path.join(OUT, `${vp.name}-20-home-dark.png`), fullPage: false });
    await go('/house?e2e=1&hq=1&renderer=3d&level=EG');
    await page.waitForFunction(() => (window as any).__house?.ready === true, undefined, { timeout: 60_000 });
    await page.waitForTimeout(1200);
    await page.screenshot({ path: path.join(OUT, `${vp.name}-22-house-3d-dark.png`), fullPage: false });
    await go('/house?e2e=1&renderer=2d&level=EG');
    await page.waitForFunction(() => (window as any).__house?.ready);
    await page.screenshot({ path: path.join(OUT, `${vp.name}-23-house-2d-dark.png`), fullPage: false });
    await go('/insights');
    await expect(page.getByTestId('chart-card').first().locator('canvas')).toBeVisible({ timeout: 25_000 });
    await page.waitForTimeout(1500);
    await page.screenshot({ path: path.join(OUT, `${vp.name}-21-insights-dark.png`), fullPage: false });
    await page.emulateMedia({ colorScheme: 'light' });

    // P0-1 / R4-18: the light and mood states arrive 2 s after everything else. Right after the other tables are in, nothing says "Off" or "all off".
    await request.get('http://127.0.0.1:7791/__mock/light-delay?ms=2000');
    // no cached snapshot (it would show the last known, dimmed values): a cold start with only the token
    await page.evaluate(async () => { for (const d of (await indexedDB.databases?.()) ?? []) if (d.name) indexedDB.deleteDatabase(d.name); });
    await page.goto('/');
    await expect(page.locator('#main')).toHaveAttribute('data-states', 'ready', { timeout: 30_000 });
    const early = await page.locator('[data-type=LightControllerV2]:not([data-offline=true]) [data-testid=card-value]').allTextContents();
    expect(early.length).toBeGreaterThan(0);
    expect(early.filter((t) => t === 'Off')).toEqual([]);
    await shot('24', 'home-states-2s-late');
    await request.get('http://127.0.0.1:7791/__mock/light-delay?ms=0');
    await mockSet('Licht Küche', 'activeMoods', '[778]');
  });
}
