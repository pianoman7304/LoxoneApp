import { type Page, expect, test } from '@playwright/test';
import { gotoTab, loginDemo, mockGet, mockSet, setMode } from './helpers';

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
  await setMode(page, 'Climate');
  await expect(room(page, 'Room_EG_kueche')).toHaveAttribute('aria-label', /Küche, \d+\.\d degrees/);
  await expect(page.getByTestId('legend')).toContainText('Temperature');
  await setMode(page, 'Air');
  await expect(room(page, 'Room_EG_kueche')).toHaveAttribute('aria-label', /Küche, (\d+ ppm CO2, (fresh|fine|stuffy|poor); )?\d+ percent humidity, (comfortable|a bit|too)/);
  await expect(page.getByTestId('legend')).toContainText('fresh');
  await expect(room(page, 'Room_EG_wohnen')).toHaveAttribute('aria-label', /ppm CO2/);
  await setMode(page, 'Shading');
  await expect(room(page, 'Room_EG_kueche')).toHaveAttribute('aria-label', /blinds \d+ % closed/);
  await setMode(page, 'Security');
  await expect(room(page, 'Room_EG_kueche')).toHaveAttribute('aria-label', /Küche, (1 window open|all windows closed)/);
  await mockSet('Licht Küche', 'activeMoods', '[778]');
});

test('an unlinked room opens the link sheet right on the plan: link it there, or mark it as not a Loxone room (plan-first, P1-6)', async ({ page }) => {
  await house(page, '&level=EG');
  await expect(room(page, 'Room_EG_geraete')).toHaveAttribute('data-mapped', 'false');
  await expect(room(page, 'Room_EG_geraete')).toHaveAttribute('aria-label', 'Geräte, not linked to a Loxone room');
  await tapRoom(page, 'Room_EG_geraete');
  await expect(page.getByTestId('link-sheet')).toContainText('Geräte');
  await page.getByTestId('candidate').filter({ hasText: 'Büro/Geräte' }).first().click(); // many-to-one: Büro and Geräte are one Loxone room
  await expect(page.getByTestId('link-sheet')).toHaveCount(0);
  await expect(room(page, 'Room_EG_geraete')).toHaveAttribute('data-mapped', 'true');
  await tapRoom(page, 'Room_EG_geraete');
  await expect(page.getByRole('heading', { name: 'Büro/Geräte', level: 1 })).toBeVisible();
  await house(page, '&level=EG');
  await page.evaluate(() => { const s = JSON.parse(localStorage.getItem('lox.settings.v1') ?? '{}'); s.house = {}; localStorage.setItem('lox.settings.v1', JSON.stringify(s)); });
  await house(page, '&level=EG');
  await tapRoom(page, 'Room_EG_geraete');
  await page.getByTestId('not-loxone').click();
  await page.goto('/house/map');
  await page.getByTestId('map-excluded').locator('summary').click();
  await expect(page.getByTestId('map-row-Room_EG_geraete')).toHaveAttribute('data-status', 'excluded');
});

test.describe('mapping screen v2 (P1-6)', () => {
  test('needs-attention first, linked and excluded collapsed behind counts, a row opens the bottom sheet, the choice survives a reload', async ({ page }) => {
    await page.goto('/house/map');
    await expect(page.getByTestId('map-summary')).toContainText('of 32 rooms linked');
    await expect(page.getByTestId('map-attention').getByTestId('map-row-Room_EG_buero').getByTestId('map-status')).toHaveText('Suggested');
    await expect(page.getByTestId('map-attention').getByTestId('map-row-Room_EG_geraete')).toBeVisible();
    await expect(page.getByTestId('map-linked')).not.toHaveAttribute('open', '');
    await expect(page.getByTestId('map-linked').locator('summary')).toContainText(/\d+/);
    // the reverse panel (the actionable side) is above the list
    const rev = (await page.getByTestId('map-reverse').boundingBox())!.y, att = (await page.getByTestId('map-attention').boundingBox())!.y;
    expect(rev).toBeLessThan(att);
    await expect(page.getByTestId('map-reverse')).toContainText('Terrasse');
    // a row tap opens the sheet with ranked candidates and a large plan
    await page.getByTestId('map-row-Room_EG_geraete').click();
    await expect(page.getByTestId('link-sheet')).toBeVisible();
    await expect(page.getByTestId('candidate').first()).toBeVisible();
    await expect(page.getByTestId('link-sheet').locator('svg.mini-plan.large')).toBeVisible();
    await page.getByTestId('candidate').filter({ hasText: 'Büro/Geräte' }).first().click();
    await page.getByTestId('map-linked').locator('summary').click();
    await expect(page.getByTestId('map-row-Room_EG_geraete').getByTestId('map-status')).toHaveText('Linked');
    await page.reload();
    await page.getByTestId('map-linked').locator('summary').click();
    await expect(page.getByTestId('map-row-Room_EG_geraete').getByTestId('map-status')).toHaveText('Linked');
    await house(page, '&level=EG');
    await tapRoom(page, 'Room_EG_geraete');
    await expect(page.getByRole('heading', { name: 'Büro/Geräte', level: 1 })).toBeVisible();
  });

  test('"Accept N suggestions" links the suggested rooms; Reset forgets manual choices', async ({ page }) => {
    await page.goto('/house/map');
    const accept = page.getByTestId('accept-suggestions');
    await expect(accept).toBeEnabled();
    await expect(accept).toContainText(/Accept \d+ suggestion/);
    await accept.click();
    await page.getByTestId('map-linked').locator('summary').click();
    await expect(page.getByTestId('map-row-Room_EG_buero').getByTestId('map-status')).toHaveText('Linked');
    await expect(accept).toBeDisabled();
    await page.getByRole('button', { name: 'Reset', exact: true }).click();
    await page.getByTestId('confirm-yes').click();
    await expect(page.getByTestId('map-row-Room_EG_buero').getByTestId('map-status')).toHaveText('Suggested');
  });

  test('"Not a Loxone room" in the sheet excludes a room; "Mark the other N" excludes every room that has no match', async ({ page }) => {
    await page.goto('/house/map');
    await page.getByTestId('map-row-Room_UG_dampfdusche').click();
    await page.getByTestId('not-loxone').click();
    await page.getByTestId('map-excluded').locator('summary').click();
    await expect(page.getByTestId('map-row-Room_UG_dampfdusche').getByTestId('map-status')).toHaveText('Not a Loxone room');
    const rest = page.getByTestId('mark-rest');
    await expect(rest).toBeEnabled();
    const n = Number(/other (\d+)/.exec(await rest.innerText())![1]);
    expect(n).toBeGreaterThan(5);
    await rest.click();
    await page.getByTestId('confirm-yes').click();
    await expect(rest).toBeDisabled();
    await expect(page.getByTestId('map-attention')).not.toContainText('Unmapped');
    await expect(page.getByTestId('map-excluded').locator('summary')).toContainText(String(n + 1));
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
    await setMode(page, 'Shading');
    await expect(page.getByTestId('house-announce')).toContainText(/^Shading: \d+ rooms? with closed blinds/);
    await page.getByRole('group', { name: 'Level' }).getByRole('button', { name: 'OG' }).click();
    await expect(page.getByTestId('house-announce')).toContainText('Shading:');
  });

  test('zoom buttons, and Esc resets the zoom', async ({ page }) => {
    test.skip(await page.evaluate(() => matchMedia('(pointer: coarse)').matches), 'touch devices pinch and double-tap; the zoom pill is for a pointer');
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
  await setMode(page, 'Climate');
  await tapRoom(page, 'Room_EG_wohnen');
  await expect(page.getByRole('heading', { name: 'Wohnen', level: 1 })).toBeVisible();
  expect(await writes()).toBe(before);
});

test.describe('phone layout, labels and picking (P0-6, P1-3, P1-5)', () => {
  test('the stage fits between the controls and the tab bar: no scroll trap, the legend sits inside it', async ({ page }) => {
    await house(page, '&level=EG');
    const stage = (await page.getByTestId('house-2d').boundingBox())!;
    const legend = (await page.getByTestId('legend').boundingBox())!;
    expect(legend.y).toBeGreaterThanOrEqual(stage.y);
    expect(legend.y + legend.height).toBeLessThanOrEqual(stage.y + stage.height + 1);
    const phone = (page.viewportSize()?.width ?? 1000) < 900;
    if (phone) {
      const tab = (await page.locator('.tabbar').boundingBox())!;
      expect(stage.y + stage.height).toBeLessThanOrEqual(tab.y + 1);
      expect(stage.y + stage.height).toBeGreaterThan(tab.y - 24); // and it uses the space: no dead area under the plan
      const over = await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);
      expect(over).toBeLessThanOrEqual(2);
    }
  });

  test('the mode control is a menu on a phone and chips never truncate', async ({ page }) => {
    await house(page);
    const phone = (page.viewportSize()?.width ?? 1000) < 600;
    await expect(page.getByTestId('mode-menu')).toHaveCount(phone ? 1 : 0);
    const cut = await page.locator('.hchip').evaluateAll((els) => els.filter((e) => e.scrollWidth > e.clientWidth + 1 || [...e.querySelectorAll('b, .lbl')].some((c) => c.scrollWidth > c.clientWidth + 1)).length);
    expect(cut).toBe(0);
    if (phone) {
      const box = (await page.getByRole('group', { name: 'Level' }).boundingBox())!;
      expect(box.width).toBeGreaterThan(300);
    }
  });

  for (const lv of ['OG', 'EG', 'UG'] as const) {
    test(`no truncated labels on ${lv}: every name fits its room (nothing ends in an ellipsis)`, async ({ page }) => {
      await house(page, `&level=${lv}`);
      await page.waitForFunction(() => (window as any).__house?.ready);
      await page.waitForTimeout(300);
      const res = await page.evaluate((level) => {
        const out: { id: string; text: string; ok: boolean }[] = [];
        for (const t of document.querySelectorAll<SVGTextElement>(`[data-testid="plan-${level}"] .plan-label`)) {
          const id = t.getAttribute('data-label')!;
          const room = document.querySelector(`[data-room="${id}"]`)!.getBoundingClientRect();
          const b = t.getBoundingClientRect();
          out.push({ id, text: t.textContent ?? '', ok: b.left >= room.left - 1.5 && b.right <= room.right + 1.5 && b.top >= room.top - 1.5 && b.bottom <= room.bottom + 1.5 });
        }
        return { out, rooms: document.querySelectorAll(`[data-testid="plan-${level}"] [data-room]`).length };
      }, lv);
      expect(res.out.filter((l) => l.text.includes('…') || l.text.endsWith('.') && false)).toEqual([]);
      expect(res.out.filter((l) => !l.ok)).toEqual([]);
      expect(res.out.length).toBeGreaterThanOrEqual(Math.ceil(res.rooms * 0.5));
    });
  }

  test('P1-8: a room whose name does not fit gets a marker dot on the plan and a callout with its name on tap', async ({ page }) => {
    await house(page, '&level=UG');
    await page.waitForFunction(() => (window as any).__house?.ready);
    await page.waitForTimeout(300);
    const dropped = await page.locator('[data-dropped]').evaluateAll((els) => els.map((e) => e.getAttribute('data-dropped')!));
    const phone = (page.viewportSize()?.width ?? 1000) < 600;
    if (!phone) { expect(dropped.length).toBeLessThanOrEqual(2); test.skip(dropped.length === 0, 'every name fits on a desktop plan'); }
    expect(dropped.length).toBeGreaterThan(0);
    // every dropped room is reachable by name: the room-list chips under the plan (phone) carry all of them
    if (phone) for (const id of dropped) await expect(page.locator(`[data-room-chip="${id}"]`)).toBeVisible();
    await tapRoom(page, dropped[0]);
    await expect(page.getByTestId('plan-callout')).toBeVisible();
  });

  test('the phone plan uses the stage height: the room chips sit under the plan and the plan is not centred in empty space', async ({ page }) => {
    test.skip((page.viewportSize()?.width ?? 1000) >= 600, 'phone layout');
    await house(page, '&level=EG');
    await page.waitForFunction(() => (window as any).__house?.ready);
    const plan = (await page.getByTestId('plan-EG').boundingBox())!;
    const chips = (await page.getByTestId('plan-chips').boundingBox())!;
    const stage = (await page.getByTestId('house-2d').boundingBox())!;
    expect(chips.y).toBeGreaterThanOrEqual(plan.y + plan.height - 2);
    expect(plan.y - stage.y).toBeLessThan(60); // anchored at the top, no void above
    await expect(page.locator('[data-room-chip]').first()).toBeVisible();
    // P1-4 (R4-09): the chips list only the rooms the plan does NOT name ("Small rooms"), in one scrolling row; none repeats a plan label
    await expect(page.getByTestId('plan-chips-title')).toHaveText('Small rooms');
    const chipIds = await page.locator('[data-room-chip]').evaluateAll((els) => els.map((e) => e.getAttribute('data-room-chip')!));
    for (const id of chipIds) await expect(page.locator(`[data-testid="plan-EG"] [data-label="${id}"]`)).toHaveCount(0);
    await expect(page.locator('[data-room-chip="Room_EG_wohnen"]')).toHaveCount(0);
    const rows = await page.getByTestId('plan-chips').evaluate((el) => ({ wraps: getComputedStyle(el).flexWrap, ox: getComputedStyle(el).overflowX }));
    expect(rows).toEqual({ wraps: 'nowrap', ox: 'auto' });
    // a chip opens its room like a tap on the plan (a linked room opens its page, an unlinked one asks to link it)
    await page.locator('[data-room-chip]').first().click();
    await expect.poll(async () => (await page.getByTestId('link-sheet').count()) > 0 || /\/rooms\//.test(page.url()), { timeout: 5000 }).toBe(true);
  });

  test('a small room shows a callout with its full name before opening; a large room opens at once', async ({ page }) => {
    test.skip((page.viewportSize()?.width ?? 1000) >= 600, 'on a desktop no room is under 44 pt');
    await house(page, '&level=EG');
    await tapRoom(page, 'Room_EG_wc');
    await expect(page.getByTestId('plan-callout')).toContainText('WC · not linked');
    await expect(page.getByTestId('link-sheet')).toBeVisible({ timeout: 5000 }); // after the callout, the room's action opens
  });

  test('a double tap on a small room zooms in on it instead of opening it', async ({ page }) => {
    test.skip((page.viewportSize()?.width ?? 1000) >= 600, 'on a desktop no room is under 44 pt');
    await house(page, '&level=EG');
    await page.waitForFunction(() => (window as any).__house?.ready);
    const p = await page.evaluate(() => (window as any).__house.project('Room_EG_wc'));
    const svg = page.getByTestId('plan-EG');
    const vb0 = await svg.getAttribute('viewBox');
    await page.mouse.click(p.x, p.y); await page.mouse.click(p.x, p.y);
    await expect.poll(() => svg.getAttribute('viewBox')).not.toBe(vb0);
    await page.waitForTimeout(500);
    await expect(page.getByTestId('link-sheet')).toHaveCount(0); // zoomed, not opened
  });

  test('the room page has "Show on plan": it opens the House on that room\'s level with the room highlighted (P1-5e)', async ({ page }) => {
    await gotoTab(page, 'Rooms');
    await page.getByTestId('floor-EG').getByText('Wohnen', { exact: true }).click();
    await page.getByTestId('show-on-plan').click();
    await expect(page).toHaveURL(/\/house\?room=/);
    await page.goto(`${new URL(page.url()).pathname}${new URL(page.url()).search}&e2e=1&renderer=2d`);
    await expect(page.getByRole('group', { name: 'Level' }).getByRole('button', { name: 'EG' })).toHaveAttribute('aria-pressed', 'true');
    await expect(room(page, 'Room_EG_wohnen')).toHaveClass(/is-hl/);
  });

  test('"All" is an overview: a tap on a floor opens that floor instead of a room', async ({ page }) => {
    await house(page);
    await page.waitForFunction(() => (window as any).__house?.ready);
    const p = await page.evaluate(() => (window as any).__house.project('Room_EG_wohnen'));
    await page.mouse.click(p.x, p.y);
    await expect(page.getByRole('group', { name: 'Level' }).getByRole('button', { name: 'EG' })).toHaveAttribute('aria-pressed', 'true');
    await expect(page).toHaveURL(/\/house/);
  });
});
