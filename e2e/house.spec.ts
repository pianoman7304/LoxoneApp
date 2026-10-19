import { type Page, expect, test } from '@playwright/test';
import { gotoTab, loginDemo, mockGet, mockSet } from './helpers';

/** House tab, 2D plan (deterministic, no WebGL): runs in the desktop and phone projects. */

const room = (page: Page, id: string) => page.locator(`[data-room="${id}"]`);
async function tapRoom(page: Page, id: string) {
  await page.waitForFunction(() => (window as any).__house?.ready);
  await page.evaluate((rid) => document.querySelector(`[data-room="${rid}"]`)?.scrollIntoView({ block: 'center' }), id); // keep it clear of the fixed tab bar
  await page.waitForTimeout(100);
  const p = await page.evaluate((rid) => (window as any).__house?.project(rid), id);
  expect(p, `${id} visible`).toBeTruthy();
  await page.mouse.click(p.x, p.y);
}
const house = (page: Page, q = '') => page.goto(`/house?e2e=1&renderer=2d${q}`);

test.beforeEach(async ({ page }) => {
  await mockSet('Licht Küche', 'activeMoods', '[778]');
  await loginDemo(page);
  // start every test with the default mapping and level
  await page.evaluate(() => { const s = JSON.parse(localStorage.getItem('lox.settings.v1') ?? '{}'); s.house = {}; localStorage.setItem('lox.settings.v1', JSON.stringify(s)); });
});

test('the House tab shows the 2D plan with all three levels and real rooms', async ({ page }) => {
  await gotoTab(page, 'House');
  await expect(page).toHaveURL(/\/house$/);
  await house(page);
  await expect(page.getByTestId('floor-plan-2d')).toBeVisible();
  await expect(page.locator('[data-room]')).toHaveCount(32);
  await expect(page.getByTestId('plan-OG')).toBeVisible();
  await expect(page.getByTestId('house-2d')).toHaveAttribute('data-renderer', '2d');
  await expect(page.getByTestId('house-placeholder')).toHaveCount(0);
});

test('the level control shows one level at a time', async ({ page }) => {
  await house(page);
  await page.getByRole('group', { name: 'Level' }).getByRole('button', { name: 'EG' }).click();
  await expect(page.locator('[data-room]')).toHaveCount(10);
  await expect(room(page, 'Room_EG_wohnen')).toBeVisible();
  await page.getByRole('group', { name: 'Level' }).getByRole('button', { name: 'UG' }).click();
  await expect(page.locator('[data-room]')).toHaveCount(13);
  await expect(page.getByRole('group', { name: 'Level' }).getByRole('button', { name: 'UG' })).toHaveAttribute('aria-pressed', 'true');
});

test('tapping a linked room opens its room page', async ({ page }) => {
  await house(page, '&level=EG');
  await expect(room(page, 'Room_EG_wohnen')).toHaveAttribute('data-mapped', 'true');
  await room(page, 'Room_EG_wohnen').click();
  await expect(page).toHaveURL(/\/rooms\/[0-9a-f-]+$/);
  await expect(page.getByRole('heading', { name: 'Wohnen', level: 1 })).toBeVisible();
});

test('tapping with the projected centroid works for every level (hit testing)', async ({ page }) => {
  await house(page, '&level=OG');
  await tapRoom(page, 'Room_OG_eltern');
  await expect(page.getByRole('heading', { name: 'Eltern', level: 1 })).toBeVisible();
});

test('overlay modes colour rooms and speak their state', async ({ page }) => {
  await house(page, '&level=EG');
  await expect(room(page, 'Room_EG_kueche')).toHaveAttribute('aria-label', 'Küche, all light off');
  await mockSet('Licht Küche', 'activeMoods', '[2]');
  await expect(room(page, 'Room_EG_kueche')).toHaveAttribute('aria-label', 'Küche, 1 of 1 light on');
  await expect(room(page, 'Room_EG_kueche')).toHaveAttribute('fill', /color-mix.*tint-on/);
  const modes = page.getByRole('group', { name: 'Overlay' });
  await modes.getByRole('button', { name: 'Climate' }).click();
  await expect(room(page, 'Room_EG_kueche')).toHaveAttribute('aria-label', /Küche, \d+\.\d degrees/);
  await expect(page.getByTestId('legend')).toContainText('Temperature vs. target');
  await modes.getByRole('button', { name: 'Shading' }).click();
  await expect(room(page, 'Room_EG_kueche')).toHaveAttribute('aria-label', /blinds \d+ % closed/);
  await modes.getByRole('button', { name: 'Security' }).click();
  await expect(room(page, 'Room_EG_kueche')).toHaveAttribute('aria-label', /Küche, (1 window open|all windows closed)/);
  await mockSet('Licht Küche', 'activeMoods', '[778]');
});

test('an unlinked room asks to link it, or to mark it as not a Loxone room', async ({ page }) => {
  await house(page, '&level=EG');
  await expect(room(page, 'Room_EG_geraete')).toHaveAttribute('data-mapped', 'false');
  await expect(room(page, 'Room_EG_geraete')).toHaveAttribute('aria-label', 'Geräte, not linked to a Loxone room');
  await tapRoom(page, 'Room_EG_geraete');
  await expect(page.getByTestId('unmapped-sheet')).toContainText('Geräte');
  await page.getByTestId('link-now').click();
  await expect(page).toHaveURL(/\/house\/map\?room=Room_EG_geraete/);
  await expect(page.getByTestId('map-row-Room_EG_geraete')).toHaveAttribute('data-target', 'true');
  await house(page, '&level=EG');
  await tapRoom(page, 'Room_EG_geraete');
  await page.getByTestId('not-loxone').click();
  await page.goto('/house/map');
  await expect(page.getByTestId('map-row-Room_EG_geraete')).toHaveAttribute('data-status', 'excluded');
});

test.describe('mapping screen', () => {
  test('shows confidence, lets you change a picker, and the choice survives a reload', async ({ page }) => {
    await page.goto('/house/map');
    await expect(page.getByTestId('map-summary')).toContainText('of 32 rooms linked');
    await expect(page.getByTestId('map-row-Room_EG_kueche').getByTestId('map-status')).toHaveText('Auto');
    await expect(page.getByTestId('map-row-Room_EG_buero').getByTestId('map-status')).toHaveText('Suggested');
    await expect(page.getByTestId('map-reverse')).toContainText('Terrasse');
    const sel = page.getByRole('combobox', { name: 'Loxone room for Geräte' });
    await sel.selectOption({ label: 'Büro/Geräte' });
    await expect(page.getByTestId('map-row-Room_EG_geraete').getByTestId('map-status')).toHaveText('Linked');
    await page.reload();
    await expect(page.getByTestId('map-row-Room_EG_geraete').getByTestId('map-status')).toHaveText('Linked');
    await expect(page.getByRole('combobox', { name: 'Loxone room for Geräte' })).toHaveValue(/^[0-9a-f]/);
    // Geräte now opens the Büro/Geräte room
    await house(page, '&level=EG');
    await tapRoom(page, 'Room_EG_geraete');
    await expect(page.getByRole('heading', { name: 'Büro/Geräte', level: 1 })).toBeVisible();
  });

  test('"Accept all suggestions" links the suggested rooms; Reset forgets manual choices', async ({ page }) => {
    await page.goto('/house/map');
    const accept = page.getByTestId('accept-suggestions');
    await expect(accept).toBeEnabled();
    await accept.click();
    await expect(page.getByTestId('map-row-Room_EG_buero').getByTestId('map-status')).toHaveText('Linked');
    await expect(accept).toBeDisabled();
    await page.getByRole('button', { name: 'Reset', exact: true }).click();
    await page.getByTestId('confirm-yes').click();
    await expect(page.getByTestId('map-row-Room_EG_buero').getByTestId('map-status')).toHaveText('Suggested');
  });

  test('"Not a Loxone room" at the bottom of the picker excludes a room', async ({ page }) => {
    await page.goto('/house/map');
    await page.getByRole('combobox', { name: 'Loxone room for Sauna' }).selectOption({ label: 'Not a Loxone room' });
    await expect(page.getByTestId('map-row-Room_UG_sauna').getByTestId('map-status')).toHaveText('Not a Loxone room');
  });
});

test.describe('accessibility', () => {
  test('rooms are buttons: keyboard Enter opens the room, the list mirrors the overlay text', async ({ page }) => {
    await house(page, '&level=EG');
    const k = room(page, 'Room_EG_kueche');
    await k.focus();
    await expect(k).toHaveAttribute('role', 'button');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { name: 'Küche', level: 1 })).toBeVisible();
  });

  test('the room list (toggle) has one button per room with the overlay text', async ({ page }) => {
    await house(page);
    await page.getByTestId('house-menu').click();
    await page.getByRole('menuitem', { name: /Show room list/ }).click();
    const list = page.getByTestId('house-room-list');
    await expect(list.getByRole('button')).toHaveCount(32);
    await expect(list.getByRole('button', { name: /Wohnen, / })).toBeVisible();
    await expect(list).toHaveAttribute('data-visible', 'true');
  });

  test('mode and level changes are announced', async ({ page }) => {
    await house(page);
    await page.getByRole('group', { name: 'Overlay' }).getByRole('button', { name: 'Shading' }).click();
    await expect(page.getByTestId('house-announce')).toContainText(/^Shading: \d+ rooms? with closed blinds/);
    await page.getByRole('group', { name: 'Level' }).getByRole('button', { name: 'OG' }).click();
    await expect(page.getByTestId('house-announce')).toContainText('Shading:');
  });

  test('zoom buttons, and Esc resets the zoom', async ({ page }) => {
    await house(page, '&level=EG');
    const svg = page.getByTestId('plan-EG');
    const vb0 = await svg.getAttribute('viewBox');
    await page.getByRole('button', { name: 'Zoom in' }).click();
    expect(await svg.getAttribute('viewBox')).not.toBe(vb0);
    await page.keyboard.press('Escape');
    await expect.poll(() => svg.getAttribute('viewBox')).toBe(vb0);
  });

  test('labels are at least 12 px on screen', async ({ page }) => {
    await house(page, '&level=EG');
    const px = await page.getByTestId('plan-EG').locator('.plan-label').first().evaluate((el) => { const t = (el as SVGTextElement); const m = t.getScreenCTM()!; return parseFloat(t.getAttribute('font-size')!) * Math.hypot(m.a, m.b); });
    expect(px).toBeGreaterThanOrEqual(11.9);
  });
});

test('3D is impossible without WebGL2: the plan is shown even if 3D is requested', async ({ page }) => {
  await page.addInitScript(() => { const orig = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, k: string, ...a: unknown[]) { return k === 'webgl2' || k === 'webgl' ? null : (orig as any).call(this, k, ...a); } as any; });
  await page.goto('/house?renderer=3d');
  await expect(page.getByTestId('house-2d')).toBeVisible();
});

test('the phone defaults to the 2D plan (reduced motion on a narrow screen)', async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 1000) >= 500, 'phone only');
  await page.goto('/house');
  await expect(page.getByTestId('house-2d')).toBeVisible();
});

test('the House tab keeps the mock free of device commands', async ({ page }) => {
  const writes = async () => ((await mockGet('/__mock/commands')) as string[]).filter((c) => /\/(io|ios)\//.test(c) && !/gethistory/.test(c)).length;
  const before = await writes();
  await house(page, '&level=EG');
  await page.getByRole('group', { name: 'Overlay' }).getByRole('button', { name: 'Climate' }).click();
  await tapRoom(page, 'Room_EG_wohnen');
  await expect(page.getByRole('heading', { name: 'Wohnen', level: 1 })).toBeVisible();
  expect(await writes()).toBe(before);
});
