import { type Page, expect, request } from '@playwright/test';

export const MOCK = 'http://127.0.0.1:7791';

/**
 * Logs in with the demo Miniserver. By default the first-run "Assign floors" sheet is pre-dismissed so
 * it does not cover other flows; pass `{ floorsPrompt: true }` to see it.
 */
export async function loginDemo(page: Page, opts: { floorsPrompt?: boolean } = {}): Promise<void> {
  if (!opts.floorsPrompt) {
    await page.addInitScript(() => {
      try { if (!localStorage.getItem('lox.settings.v1')) localStorage.setItem('lox.settings.v1', JSON.stringify({ floorsPromptDismissed: true })); } catch { /* ignore */ }
    });
  }
  await page.goto('/');
  await expect(page.getByTestId('login-form')).toBeVisible();
  await page.getByTestId('use-demo').click();
  await page.getByTestId('login-submit').click();
  await expect(page.getByRole('heading', { name: 'Bramasole Maienfeld' })).toBeVisible({ timeout: 20_000 });
}

export async function mockSet(name: string, state: string, v: string | number): Promise<void> {
  const ctx = await request.newContext();
  const r = await ctx.get(`${MOCK}/__mock/set?name=${encodeURIComponent(name)}&state=${state}&v=${encodeURIComponent(String(v))}`);
  expect(r.ok()).toBeTruthy();
  await ctx.dispose();
}

export async function mockGet(path: string): Promise<any> {
  const ctx = await request.newContext();
  const r = await ctx.get(`${MOCK}${path}`);
  const j = await r.json();
  await ctx.dispose();
  return j;
}

export const card = (page: Page, name: string) => page.locator(`[data-testid="device-card"][data-name="${name}"]`).first();

/** Navigate with the tab bar (phone) or sidebar (desktop). */
export async function gotoTab(page: Page, name: string): Promise<void> {
  await page.getByRole('link', { name, exact: true }).first().click();
}

export function isPhone(page: Page): boolean { return (page.viewportSize()?.width ?? 1000) < 900; }

/** Open a device page through search (works on phone and desktop). */
export async function openDevice(page: Page, name: string): Promise<void> {
  await page.goto('/search');
  await page.getByTestId('search-input').fill(name);
  await page.getByTestId('search-result').first().click();
  await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible();
}

/** Select a House overlay mode: a segmented control on wide screens, a menu on a phone. */
export async function setMode(page: Page, name: string): Promise<void> {
  if ((page.viewportSize()?.width ?? 1000) < 600) {
    await page.getByTestId('mode-menu').click();
    await page.getByRole('menuitemradio', { name }).click();
  } else {
    await page.getByRole('group', { name: 'Overlay' }).getByRole('button', { name }).click();
  }
}
