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

async function settle(page: Page) {
  await page.waitForLoadState('networkidle').catch(() => undefined);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(400);
}

for (const vp of VIEWPORTS) {
  test(`screenshots ${vp.name}`, async ({ browser }) => {
    test.setTimeout(180_000);
    const ctx = await browser.newContext({ viewport: vp.viewport, deviceScaleFactor: vp.deviceScaleFactor, isMobile: vp.isMobile, hasTouch: vp.hasTouch, colorScheme: 'light', reducedMotion: 'reduce' });
    const page = await ctx.newPage();
    const shot = async (n: string, name: string, opts: { full?: boolean } = {}) => {
      await settle(page);
      await page.screenshot({ path: path.join(OUT, `${vp.name}-${n}-${name}.png`), fullPage: opts.full ?? false });
    };
    const nav = async (label: string) => { await page.getByRole('link', { name: label, exact: true }).first().click(); };

    await mockSet('Licht Wohnzimmer', 'activeMoods', '[778]');
    await mockSet('Licht Küche', 'activeMoods', '[2]');
    await mockSet('Fenster Küche', 'position', 0.3);
    await page.goto('/');
    await shot('01', 'login');

    await loginDemo(page);
    await shot('02', 'home');
    await shot('03', 'home-full', { full: true });
    await card(page, 'Licht Wohnzimmer').locator('.card-main').click();
    await expect(card(page, 'Licht Wohnzimmer').getByTestId('card-value')).not.toHaveText('Off');
    await shot('04', 'home-light-on');

    await nav('Rooms');
    await expect(page.getByTestId('floor-EG')).toBeVisible();
    await shot('05', 'rooms', { full: true });
    await page.getByTestId('floor-EG').getByText('Wohnzimmer').click();
    await expect(page.getByRole('heading', { name: 'Wohnzimmer', level: 1 })).toBeVisible();
    await shot('06', 'room-detail', { full: true });

    await page.goto('/search');
    await page.getByTestId('search-input').fill('licht');
    await expect(page.getByTestId('search-result').first()).toBeVisible();
    await shot('07', 'search');

    for (const [n, name, title] of [['08', 'device-light', 'Licht Wohnzimmer'], ['10', 'device-blind', 'Beschattung Süd'], ['11', 'device-climate', 'Raumregler Wohnzimmer'], ['12', 'device-gate', 'Garagentor']] as const) {
      await page.goto('/search');
      await page.getByTestId('search-input').fill(title);
      await page.getByTestId('search-result').first().click();
      await expect(page.getByRole('heading', { name: title, level: 1 })).toBeVisible();
      if (name === 'device-light') await expect(page.getByTestId('history')).toBeVisible();
      await shot(n, name, { full: true });
    }

    await page.goto('/search');
    await page.getByTestId('search-input').fill('Temperatur Wohnzimmer');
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

    await nav('House');
    await shot('16', 'house');
    await page.goto('/settings');
    await shot('17', 'settings', { full: true });

    // offline banner
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Bramasole Maienfeld' })).toBeVisible();
    const ctxApi = await page.request.get('http://127.0.0.1:7791/__mock/mute?on=1');
    expect(ctxApi.ok()).toBeTruthy();
    await page.request.get('http://127.0.0.1:7791/__mock/kick?code=4007');
    await expect(page.getByTestId('connection-banner')).toBeVisible({ timeout: 10_000 });
    await shot('18', 'banner-offline');
    await page.request.get('http://127.0.0.1:7791/__mock/mute?on=0');

    // dark mode variants
    await ctx.close();
    const dark = await browser.newContext({ viewport: vp.viewport, deviceScaleFactor: vp.deviceScaleFactor, isMobile: vp.isMobile, hasTouch: vp.hasTouch, colorScheme: 'dark', reducedMotion: 'reduce' });
    const dpage = await dark.newPage();
    await loginDemo(dpage);
    await settle(dpage);
    await dpage.screenshot({ path: path.join(OUT, `${vp.name}-20-home-dark.png`), fullPage: false });
    await dpage.goto('/insights');
    await expect(dpage.getByTestId('chart-card').first().locator('canvas')).toBeVisible({ timeout: 25_000 });
    await dpage.waitForTimeout(1500);
    await dpage.screenshot({ path: path.join(OUT, `${vp.name}-21-insights-dark.png`), fullPage: false });
    await dark.close();
    await mockSet('Licht Küche', 'activeMoods', '[778]');
  });
}
