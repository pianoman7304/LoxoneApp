import { expect, test } from '@playwright/test';
import { card, gotoTab, loginDemo, mockGet, mockSet } from './helpers';

test.beforeEach(async () => {
  await mockSet('Licht Wohnzimmer', 'activeMoods', '[778]');
});

test('login flow connects to the mock and renders Home', async ({ page }) => {
  await loginDemo(page);
  await expect(page.getByTestId('status-strip')).toBeVisible();
  await expect(page.getByTestId('favourites').getByTestId('device-card').first()).toBeVisible();
  await expect(page.getByTestId('connection-banner')).toHaveCount(0);
  // password is never persisted
  const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }));
  expect(stored).not.toContain('"password"');
  expect(stored).not.toMatch(/demo","password/);
});

test('wrong password shows an error and stays on the login screen', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('use-demo').click();
  await page.locator('#password').fill('wrong');
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('login-error')).toContainText(/password/i, { timeout: 20_000 });
  await expect(page.getByTestId('login-form')).toBeVisible();
});

test('toggling a light round-trips through the mock', async ({ page }) => {
  await loginDemo(page);
  const c = card(page, 'Licht Wohnzimmer');
  await expect(c.getByTestId('card-value')).toHaveText('Off');
  await c.locator('.card-main').click();
  await expect(c.getByTestId('card-value')).toHaveText('Hell'); // 777 = all on -> mood "Hell"
  await expect(c).toHaveAttribute('data-tone', 'on');
  await c.locator('.card-main').click();
  await expect(c.getByTestId('card-value')).toHaveText('Off');
  const log: string[] = await mockGet('/__mock/commands');
  expect(log.some((l) => l.endsWith('/changeTo/777'))).toBeTruthy();
  expect(log.some((l) => l.endsWith('/changeTo/778'))).toBeTruthy();
});

test('state changes made elsewhere appear without interaction', async ({ page }) => {
  await loginDemo(page);
  const c = card(page, 'Licht Wohnzimmer');
  await expect(c.getByTestId('card-value')).toHaveText('Off');
  await mockSet('Licht Wohnzimmer', 'activeMoods', '[2]');
  await expect(c.getByTestId('card-value')).toHaveText('Gemütlich');
});

test('rooms are grouped by floor with live summaries', async ({ page }) => {
  await loginDemo(page);
  await gotoTab(page, 'Rooms');
  await expect(page.getByRole('heading', { name: 'Rooms', level: 1 })).toBeVisible();
  const order = await page.locator('[data-testid^="floor-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')));
  expect(order).toEqual(['floor-OG', 'floor-EG', 'floor-UG', 'floor-AUSSEN']);
  await expect(page.getByTestId('floor-UG').getByText('Keller')).toBeVisible();
  await expect(page.getByTestId('floor-EG').getByText('Wohnzimmer')).toBeVisible();
  await expect(page.getByTestId('floor-OG').getByText('Schlafzimmer')).toBeVisible();
  // live summary: temperature chip on a room row
  await expect(page.getByTestId('floor-EG').getByTestId('room-row').first().locator('.chip').first()).toContainText('°');
  await page.getByTestId('floor-EG').getByText('Wohnzimmer').click();
  await expect(page.getByRole('heading', { name: 'Wohnzimmer', level: 1 })).toBeVisible();
  await expect(card(page, 'Licht Wohnzimmer')).toBeVisible();
});

test('sensor detail renders a chart from Miniserver statistics', async ({ page }) => {
  await loginDemo(page);
  await gotoTab(page, 'Search');
  await page.getByTestId('search-input').fill('Temperatur Wohnzimmer');
  await page.getByTestId('search-result').first().click();
  await expect(page.getByRole('heading', { name: 'Temperatur Wohnzimmer', level: 1 })).toBeVisible();
  await expect(page.locator('.chart-host canvas').first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('chart-source')).toContainText('Miniserver statistics');
  await page.getByRole('button', { name: '7D', exact: true }).click();
  await expect(page.locator('.chart-host canvas').first()).toBeVisible({ timeout: 20_000 });
});

test('search navigates to a device', async ({ page }) => {
  await loginDemo(page);
  await gotoTab(page, 'Search');
  await page.getByTestId('search-input').fill('garagentor');
  await expect(page.getByTestId('search-result').first()).toContainText('Garagentor');
  await page.getByTestId('search-result').first().click();
  await expect(page).toHaveURL(/\/device\//);
  await expect(page.getByRole('heading', { name: 'Garagentor', level: 1 })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open', exact: true })).toBeVisible();
});

test('insights shows charts for sensors and meters', async ({ page }) => {
  await loginDemo(page);
  await gotoTab(page, 'Insights');
  await expect(page.getByRole('heading', { name: 'Insights', level: 1 })).toBeVisible();
  await expect(page.getByTestId('chart-card').first().locator('canvas')).toBeVisible({ timeout: 25_000 });
  await page.getByRole('button', { name: 'Energy' }).click();
  await expect(page.getByTestId('chart-card').first().locator('canvas')).toBeVisible({ timeout: 25_000 });
  await page.getByRole('button', { name: '30D', exact: true }).click();
  await expect(page.getByTestId('chart-card').first().locator('canvas')).toBeVisible({ timeout: 25_000 });
});

test('house tab is a placeholder at /house', async ({ page }) => {
  await loginDemo(page);
  await gotoTab(page, 'House');
  await expect(page).toHaveURL(/\/house$/);
  await expect(page.getByTestId('house-placeholder')).toBeVisible();
});

test('"All lights off" only sends light commands', async ({ page }) => {
  await loginDemo(page);
  await page.getByTestId('all-lights-off').click();
  await page.getByTestId('confirm-yes').click();
  await expect(page.locator('.toast').first()).toContainText('lights switched off', { timeout: 15_000 });
  const log: string[] = await mockGet('/__mock/commands');
  const recent = log.slice(-40);
  expect(recent.some((l) => l.endsWith('/changeTo/778'))).toBeTruthy();
  for (const l of recent) {
    expect(l).not.toMatch(/FullUp|FullDown|fullopen|\/on$|\/open|pulse|delayedon/i);
  }
});

test('read-only mode blocks device commands', async ({ page }) => {
  await loginDemo(page);
  await page.goto('/settings');
  await page.getByTestId('readonly-switch').click();
  await expect(page.getByTestId('readonly-switch')).toHaveAttribute('aria-checked', 'true');
  const before: string[] = await mockGet('/__mock/commands');
  await page.getByRole('link', { name: 'Home' }).first().click();
  await card(page, 'Licht Wohnzimmer').locator('.card-main').click();
  await expect(page.locator('.toast').first()).toContainText(/read-only/i);
  const after: string[] = await mockGet('/__mock/commands');
  expect(after.length).toBe(before.length);
});

test('connection banner is truthful when the link drops and recovers', async ({ page }) => {
  await loginDemo(page);
  await mockGet('/__mock/kick?code=1006');
  const banner = page.getByTestId('connection-banner');
  await expect(banner).toBeVisible({ timeout: 10_000 });
  await expect(banner).toContainText(/offline|connecting|signing|loading/i);
  await expect(banner).toBeHidden({ timeout: 25_000 });
});

test('app starts instantly from cache and shows stale data while reconnecting', async ({ page }) => {
  await loginDemo(page);
  await page.waitForTimeout(6000); // snapshot throttle (5 s)
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Bramasole Maienfeld' })).toBeVisible({ timeout: 20_000 });
});
