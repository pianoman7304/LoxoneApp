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

/**
 * Pixel probe (P0-4e): for every loaded chart card, how many canvas pixels have a series colour (--chart-1..3).
 * `-1` = the card draws no canvas (a card with no data at all shows an explanation instead).
 */
export async function chartMarks(page: Page): Promise<{ series: string; marks: number; collecting: boolean }[]> {
  return page.evaluate(() => {
    const css = getComputedStyle(document.documentElement);
    const cols = ['--chart-1', '--chart-2', '--chart-3'].map((n) => {
      const el = document.createElement('i');
      el.style.color = css.getPropertyValue(n);
      document.body.appendChild(el);
      const m = (getComputedStyle(el).color.match(/\d+/g) ?? ['0', '0', '0']).map(Number);
      el.remove();
      return m.slice(0, 3);
    });
    // cards that are still a skeleton were never scrolled into view: they are not judged
    return [...document.querySelectorAll('[data-testid=chart-card]:not([hidden])')].filter((card) => !card.querySelector('.skeleton')).map((card) => {
      const series = card.getAttribute('data-series') ?? '';
      const collecting = !!card.querySelector('[data-testid=chart-collecting]');
      const cv = card.querySelector('[data-testid=chart] canvas') as HTMLCanvasElement | null;
      if (!cv) return { series, marks: -1, collecting };
      const { data } = cv.getContext('2d')!.getImageData(0, 0, cv.width, cv.height);
      let marks = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] < 200) continue;
        for (const c of cols) if (Math.abs(data[i] - c[0]) + Math.abs(data[i + 1] - c[1]) + Math.abs(data[i + 2] - c[2]) < 45) { marks++; break; }
      }
      return { series, marks, collecting };
    });
  });
}

/** Scrolls every chart card into view, waits until each has loaded, and returns the pixel probe. */
export async function settledChartMarks(page: Page, max = 8): Promise<{ series: string; marks: number; collecting: boolean }[]> {
  const cards = page.getByTestId('chart-card');
  const n = Math.min(await cards.count(), max);
  for (let i = 0; i < n; i++) {
    const c = cards.nth(i);
    if (await c.isHidden()) continue;
    await c.scrollIntoViewIfNeeded();
    await expect(c.locator('.skeleton')).toHaveCount(0, { timeout: 30_000 });
  }
  await page.waitForTimeout(300);
  return chartMarks(page);
}
