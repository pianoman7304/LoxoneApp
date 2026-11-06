import { expect, test } from '@playwright/test';
import { card, gotoTab, loginDemo, mockGet, mockSet, openDevice, settledChartMarks } from './helpers';

test.beforeEach(async () => {
  await mockSet('Licht Wohnen', 'activeMoods', '[778]');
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
  const c = card(page, 'Licht Wohnen');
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
  const c = card(page, 'Licht Wohnen');
  await expect(c.getByTestId('card-value')).toHaveText('Off');
  await mockSet('Licht Wohnen', 'activeMoods', '[2]');
  await expect(c.getByTestId('card-value')).toHaveText('Gemütlich');
});

test('rooms are grouped by floor with live summaries', async ({ page }) => {
  await loginDemo(page);
  await gotoTab(page, 'Rooms');
  await expect(page.getByRole('heading', { name: 'Rooms', level: 1 })).toBeVisible();
  const order = await page.locator('[data-testid^="floor-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')));
  expect(order).toEqual(['floor-OG', 'floor-EG', 'floor-UG', 'floor-AUSSEN', 'floor-OTHER']);
  await expect(page.getByTestId('floor-UG').getByText('Hallenbad')).toBeVisible();
  await expect(page.getByTestId('floor-EG').getByText('Wohnen')).toBeVisible();
  await expect(page.getByTestId('floor-OG').getByText('Eltern')).toBeVisible();
  // live summary: temperature chip on a room row
  await expect(page.getByTestId('floor-EG').getByTestId('room-row').first().locator('.chip').first()).toContainText('°');
  await page.getByTestId('floor-EG').getByText('Wohnen').click();
  await expect(page.getByRole('heading', { name: 'Wohnen', level: 1 })).toBeVisible();
  await expect(card(page, 'Licht Wohnen')).toBeVisible();
});

test('sensor detail renders a chart from Miniserver statistics', async ({ page }) => {
  await loginDemo(page);
  await gotoTab(page, 'Search');
  await page.getByTestId('search-input').fill('Temperatur Wohnen');
  await page.getByTestId('search-result').first().click();
  await expect(page.getByRole('heading', { name: 'Temperatur Wohnen', level: 1 })).toBeVisible();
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
  await card(page, 'Licht Wohnen').locator('.card-main').click();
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
  await mockGet('/__mock/initial-delay?ms=3500'); // keeps the cached data "stale" for a few seconds after the reload
  try {
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Bramasole Maienfeld' })).toBeVisible({ timeout: 20_000 });
    // P1-2d: cached cards are dimmed, say "last known" and do not send commands
    const c = card(page, 'Licht Wohnen');
    await expect(c).toHaveAttribute('data-offline', 'true');
    await expect(c.getByTestId('last-known')).toContainText(/last known · /);
    expect(await c.evaluate((el) => Number(getComputedStyle(el).opacity))).toBeLessThan(0.8);
    const controls = async () => ((await mockGet('/__mock/commands')) as string[]).filter((l) => /\/sps\/ios?\//.test(l) && !/gethistory/.test(l)).length;
    const before = await controls();
    await c.locator('.card-main').click();
    await expect(page.locator('.toast').first()).toContainText(/Offline/);
    expect(await controls()).toBe(before);
    await expect(c).not.toHaveAttribute('data-offline', 'true', { timeout: 15_000 });
  } finally { await mockGet('/__mock/initial-delay?ms=20'); }
});

test.describe('Home v2 (P1-2)', () => {
  test('the house title is never cut, the status tiles wrap inside the screen, and cards are compact', async ({ page }) => {
    await loginDemo(page);
    const h1 = page.getByTestId('page-head').locator('h1');
    expect(await h1.evaluate((el) => el.scrollWidth <= el.clientWidth + 1 && getComputedStyle(el).textOverflow !== 'ellipsis')).toBe(true);
    const vw = page.viewportSize()!.width;
    const tiles = await page.locator('.status-chip').evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return [r.left, r.right]; }));
    expect(tiles.length).toBeGreaterThanOrEqual(3);
    for (const [l, r] of tiles) { expect(l).toBeGreaterThanOrEqual(0); expect(r).toBeLessThanOrEqual(vw + 0.5); }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    if (vw < 600) {
      // about 8 to 10 devices on the first screen of a phone
      const vh = page.viewportSize()!.height;
      const visible = await page.getByTestId('favourites').getByTestId('device-card').evaluateAll((els, h) => els.filter((e) => e.getBoundingClientRect().bottom <= h - 70).length, vh);
      expect(visible).toBeGreaterThanOrEqual(6);
    }
    // names are trimmed everywhere on Home: no "EG Wohnen "
    await expect(page.getByTestId('room-tile').filter({ hasText: 'EG ' })).toHaveCount(0);
    const text = await page.locator('main').innerText();
    expect(text).not.toMatch(/\bEG [A-ZÄÖÜ]/);
  });

  test('central controls and favourite moods are real controls of the structure', async ({ page }) => {
    await loginDemo(page);
    await expect(page.getByTestId('central')).toContainText('Zentral Beleuchtung');
    await expect(page.getByTestId('central')).toContainText('Zentral Beschattung');
    const moods = page.getByTestId('moods');
    await expect(moods).toBeVisible();
    await expect(moods.getByRole('button')).not.toHaveCount(0);
    await expect(moods).not.toContainText('Hell · Hell'); // room · mood
  });
});

test.describe('command semantics (P0-1, P0-2, P0-3)', () => {
  test('thermostat +/- sends a temporary setComfortModeTemp from the comfort setpoint, never the permanent one', async ({ page }) => {
    for (const [st, v] of [['comfortTemperature', 21.5], ['comfortTemperatureOffset', 0], ['activeMode', 0], ['tempTarget', 17], ['overrideEntries', '[]']] as const) await mockSet('Raumregler Wohnen', st, v);
    await loginDemo(page);
    await openDevice(page, 'Raumregler Wohnen');
    await expect(page.getByTestId('target-temp')).toHaveText('21.5°');
    await expect(page.getByTestId('irc-mode')).toHaveText('Eco');
    await page.getByTestId('irc-plus').click();
    await expect(page.getByTestId('target-temp')).toHaveText('22.0°');
    await expect.poll(async () => ((await mockGet('/__mock/commands')) as string[]).some((l) => l.endsWith('/setComfortModeTemp/22.0'))).toBeTruthy();
    const log: string[] = await mockGet('/__mock/commands');
    expect(log.some((l) => /setComfortTemperature/i.test(l))).toBeFalsy();
    await expect(page.getByTestId('irc-note')).toContainText('until the end of the comfort period');
    await page.getByTestId('irc-mode-1').click(); // Comfort, for the default 2 h
    await expect(page.getByTestId('irc-stop-override')).toBeVisible();
    await expect(page.getByTestId('irc-timer')).toContainText(/Comfort until \d\d:\d\d/);
    await expect(page.getByTestId('irc-timer')).toContainText(/in (1 h 5\d|2 h|1 h 59) ?(min)?/);
    await page.getByTestId('irc-stop-override').click();
    await expect(page.getByTestId('irc-stop-override')).toHaveCount(0);
    const log2: string[] = await mockGet('/__mock/commands');
    expect(log2.some((l) => /\/override\/1\/\d+$/.test(l))).toBeTruthy();
    expect(log2.some((l) => l.endsWith('/stopOverride'))).toBeTruthy();
    for (const [st, v] of [['comfortTemperatureOffset', 0], ['activeMode', 1], ['tempTarget', 21.5]] as const) await mockSet('Raumregler Wohnen', st, v);
  });

  test('only toggle controls toggle on tap; blinds open their detail without moving', async ({ page }) => {
    await loginDemo(page);
    await page.goto('/rooms');
    await page.getByTestId('floor-EG').getByText('Wohnen').click();
    const blind = card(page, 'Beschattung Süd');
    await expect(blind).toHaveAttribute('data-nav', 'true');
    await expect(blind.locator('.chevron')).toBeVisible();
    await expect(card(page, 'Licht Wohnen').locator('.chevron')).toHaveCount(0);
    const before: string[] = await mockGet('/__mock/commands');
    await blind.locator('.card-main').click();
    await expect(page).toHaveURL(/\/device\//);
    await expect(page.getByRole('heading', { name: 'Beschattung Süd', level: 1 })).toBeVisible();
    const after: string[] = await mockGet('/__mock/commands');
    const writes = (l: string[]) => l.filter((x) => !/gethistory|getStatistic|binstatisticdata/.test(x));
    expect(writes(after).length).toBe(writes(before).length);
  });

  test('a second tap while a command is pending is ignored (no double toggle)', async ({ page }) => {
    await loginDemo(page);
    const c = card(page, 'Licht Wohnen');
    await expect(c.getByTestId('card-value')).toHaveText('Off');
    const before: string[] = await mockGet('/__mock/commands');
    await mockGet('/__mock/latency?ms=1200');
    try {
      await c.locator('.card-main').click();
      await expect(c).toHaveAttribute('data-pending', 'true');
      await c.locator('.card-main').click({ force: true });
      await expect(c.getByTestId('card-value')).toHaveText('Hell', { timeout: 8000 });
      await expect(c).not.toHaveAttribute('data-pending', 'true');
    } finally { await mockGet('/__mock/latency?ms=0'); }
    const after: string[] = await mockGet('/__mock/commands');
    expect(after.slice(before.length).filter((l) => l.includes('changeTo')).length).toBe(1);
  });
});

test.describe('pending/ack on device pages (P0-2, R2-04)', () => {
  test('thermostat +: three quick taps accumulate to +1.5 and send ONE command; the pending target shows at once (P1-1a)', async ({ page }) => {
    for (const [st, v] of [['comfortTemperature', 21.5], ['comfortTemperatureOffset', 0], ['activeMode', 1], ['tempTarget', 21.5], ['overrideEntries', '[]']] as const) await mockSet('Raumregler Wohnen', st, v);
    await loginDemo(page);
    await openDevice(page, 'Raumregler Wohnen');
    const before: string[] = await mockGet('/__mock/commands');
    await mockGet('/__mock/latency?ms=1500');
    try {
      for (let i = 0; i < 3; i++) await page.getByTestId('irc-plus').click();
      await expect(page.getByTestId('target-temp')).toHaveText('23.0°');
      await expect(page.getByTestId('target-temp')).toHaveAttribute('data-pending', 'true');
      await expect(page.getByTestId('irc-pending')).toHaveText('Setting 23.0°…');
      await expect(page.getByTestId('irc-plus')).toBeEnabled(); // taps are never dropped: the stepper is not locked
      await expect(page.getByTestId('target-temp')).not.toHaveAttribute('data-pending', 'true', { timeout: 10_000 });
      await expect(page.getByTestId('target-temp')).toHaveText('23.0°');
    } finally { await mockGet('/__mock/latency?ms=0'); }
    const after: string[] = await mockGet('/__mock/commands');
    const sent = after.slice(before.length).filter((l) => l.includes('setComfortModeTemp'));
    expect(sent.length).toBe(1);
    expect(sent[0]).toMatch(/setComfortModeTemp\/23\.0$/);
    await mockSet('Raumregler Wohnen', 'comfortTemperatureOffset', 0);
  });

  test('gate: Open and Close are locked together while a command is in flight (secured path)', async ({ page }) => {
    await mockSet('Garagentor', 'position', 0);
    await loginDemo(page);
    await openDevice(page, 'Garagentor');
    const before: string[] = await mockGet('/__mock/commands');
    await page.getByTestId('gate-open').click();
    await expect(page.getByTestId('visu-sheet')).toBeVisible();
    await page.getByTestId('visu-input').fill('visu');
    await page.getByTestId('visu-submit').click();
    await expect(page.getByTestId('visu-sheet')).toHaveCount(0);
    await expect(page.getByTestId('gate-bar')).toBeVisible();
    // the gate moves for ~6 s: its state changes (ack) so the lock is gone, and exactly one secured command was sent
    await expect(page.getByTestId('detail-value')).not.toHaveText('Closed', { timeout: 8000 });
    const log: string[] = await mockGet('/__mock/commands');
    expect(log.slice(before.length).filter((l) => /jdev\/sps\/ios\/[0-9a-f]+\/[0-9a-f-]+\/open$/.test(l)).length).toBe(1);
    await expect(page.getByTestId('gate-close')).toBeEnabled({ timeout: 10_000 });
    await page.getByTestId('gate-close').click(); // cached password (same host+user): no sheet
    await expect(page.getByTestId('visu-sheet')).toHaveCount(0);
    await mockSet('Garagentor', 'position', 0);
  });
});

test.describe('confirm before opening (P0-3) and sheet interaction (P1-9)', () => {
  test('an unsecured door/gate pushbutton asks first; Cancel sends nothing, Open sends one pulse', async ({ page }) => {
    await loginDemo(page);
    await openDevice(page, 'Garagentor Taster');
    const c = page.getByTestId('push');
    const before: string[] = await mockGet('/__mock/commands');
    await c.click();
    await expect(page.getByRole('alertdialog', { name: /Open Garagentor Taster/ })).toBeVisible();
    await page.getByTestId('confirm-no').click();
    await expect(page.getByTestId('confirm-yes')).toHaveCount(0);
    expect(((await mockGet('/__mock/commands')) as string[]).length).toBe(before.length);
    await c.click();
    await page.getByTestId('confirm-yes').click();
    await expect.poll(async () => ((await mockGet('/__mock/commands')) as string[]).slice(before.length).filter((l) => l.endsWith('/pulse')).length).toBe(1);
  });

  test('P0-5: a Switch called "Steckdose Garage" is not an opener (no sheet); "Always ask" in Expert details makes it ask; a lost connection cancels the send', async ({ page }) => {
    await loginDemo(page);
    const cmds = async () => (await mockGet('/__mock/commands')) as string[];
    const toggled = async (since: number) => (await cmds()).slice(since).filter((l) => /\/(on|off)$/.test(l)).length;
    await openDevice(page, 'Steckdose Garage');
    const turn = page.getByRole('button', { name: /^Turn (on|off)$/ });
    let n = (await cmds()).length;
    await turn.click();
    await expect(page.getByTestId('confirm-yes')).toHaveCount(0);
    await expect.poll(() => toggled(n)).toBe(1);
    // Expert details on, then "Always"
    await page.goto('/settings');
    await page.getByTestId('expert-switch').click();
    await openDevice(page, 'Steckdose Garage');
    await page.getByTestId('override-ask').click();
    await expect(page.getByTestId('override-ask')).toHaveAttribute('aria-pressed', 'true');
    n = (await cmds()).length;
    await turn.click();
    await expect(page.getByRole('alertdialog', { name: /Send to Steckdose Garage/ })).toBeVisible();
    await page.getByTestId('confirm-no').click();
    expect(await toggled(n)).toBe(0);
    // the link drops while the sheet is open: "Send" refuses and sends nothing
    await turn.click();
    await expect(page.getByTestId('confirm-yes')).toBeVisible();
    await mockGet('/__mock/kick?code=1006');
    await expect(page.getByTestId('connection-banner')).toContainText(/reconnect|offline|connecting|lost/i, { timeout: 10_000 });
    await page.getByTestId('confirm-yes').click();
    await expect(page.locator('.toast').filter({ hasText: /Nothing was sent|Not connected/ }).first()).toBeVisible();
    expect(await toggled(n)).toBe(0);
    await page.getByTestId('override-never').click();
    await expect(page.getByTestId('override-never')).toHaveAttribute('aria-pressed', 'true');
  });

  test('a doorbell is not an opener: no confirmation', async ({ page }) => {
    await loginDemo(page);
    await openDevice(page, 'Türklingel Gong');
    const before: string[] = await mockGet('/__mock/commands');
    await expect(page.getByTestId('detail-value')).toHaveText('Ready'); // P1-7: not the verb "Push"
    await page.getByTestId('push').click();
    await expect.poll(async () => ((await mockGet('/__mock/commands')) as string[]).slice(before.length).filter((l) => l.endsWith('/pulse')).length).toBe(1);
    await expect(page.getByTestId('confirm-yes')).toHaveCount(0);
    await expect(page.getByTestId('last-pulse')).toContainText(/Last pushed \d{1,2}:\d{2}/);
  });

  test('a double tap on a secured button keeps the password sheet open (backdrop taps right after opening are ignored)', async ({ page }) => {
    await mockSet('Garagentor', 'position', 0);
    await loginDemo(page);
    await openDevice(page, 'Garagentor');
    await page.getByTestId('gate-open').dblclick({ delay: 80 });
    await expect(page.getByTestId('visu-sheet')).toBeVisible();
    await page.waitForTimeout(600);
    await page.getByTestId('visu-back').click({ position: { x: 4, y: 4 } }); // a deliberate backdrop tap, after the guard time, cancels
    await expect(page.getByTestId('visu-sheet')).toHaveCount(0);
  });

  test('P1-9: the secured button shows a busy state (aria-busy, disabled) while the sheet is open and while the command is in flight', async ({ page }) => {
    await mockGet('/__mock/stop-anims');
    await mockSet('Garagentor', 'position', 0);
    await loginDemo(page);
    await openDevice(page, 'Garagentor');
    const open = page.getByTestId('gate-open');
    await mockGet('/__mock/latency?ms=1500');
    try {
      await open.click();
      await expect(page.getByTestId('visu-sheet')).toBeVisible();
      await expect(open).toBeDisabled(); // locked while the password sheet is open
      await page.getByTestId('visu-input').fill('visu');
      await page.getByTestId('visu-submit').click();
      await expect(page.getByTestId('visu-sheet')).toHaveCount(0, { timeout: 10_000 });
      await expect(open).toHaveAttribute('aria-busy', 'true'); // in flight
      await expect(page.getByTestId('gate-close')).toBeDisabled();
    } finally { await mockGet('/__mock/latency?ms=0'); }
    await expect(page.getByTestId('gate-bar')).toContainText(/Opening|open/i, { timeout: 15_000 });
    await mockGet('/__mock/stop-anims');
    await mockSet('Garagentor', 'position', 0);
  });

  test('the gate shows its position bar; Stop is disabled while it stands still', async ({ page }) => {
    await mockGet('/__mock/stop-anims'); // an earlier test may have left the gate moving
    await mockSet('Garagentor', 'position', 0.4);
    await loginDemo(page);
    await openDevice(page, 'Garagentor');
    await expect(page.getByTestId('gate-bar')).toContainText('40% open');
    await expect(page.getByTestId('gate-stop')).toBeDisabled();
    await mockSet('Garagentor', 'preventOpen', 1);
    await expect(page.getByTestId('gate-open')).toBeDisabled();
    await expect(page.getByTestId('gate-blocked')).toContainText('Opening is blocked');
    await mockSet('Garagentor', 'preventOpen', 0);
    await mockSet('Garagentor', 'position', 0);
  });

  test('the blind page has a position slider, slats and Auto with its real state; Stop is a plain button', async ({ page }) => {
    await loginDemo(page);
    await openDevice(page, 'Beschattung Süd');
    await expect(page.getByTestId('blind-glyph')).toBeVisible();
    await expect(page.getByTestId('slider-position')).toBeVisible();
    await expect(page.getByTestId('slider-shadePosition')).toBeVisible();
    // P1-7: Auto | Shade | Manual is one segmented control; Auto shows its real state
    await expect(page.getByTestId('blind-auto')).toHaveAttribute('aria-pressed', 'true');
    const stop = page.getByTestId('blind-stop');
    expect(await stop.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(await page.getByTestId('blind-open').evaluate((el) => getComputedStyle(el).backgroundColor));
    await page.getByTestId('blind-manual').click();
    await expect(page.getByTestId('blind-auto')).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByTestId('blind-manual')).toHaveAttribute('aria-pressed', 'true');
    await page.getByTestId('blind-auto').click();
    await expect(page.getByTestId('blind-auto')).toHaveAttribute('aria-pressed', 'true');
  });

  test('a light has circuit dimmers under its moods', async ({ page }) => {
    await loginDemo(page);
    await openDevice(page, 'Licht Wohnen');
    await expect(page.getByTestId('circuits').getByTestId('circuit')).toHaveCount(3);
    const first = page.getByTestId('circuit').first();
    await first.getByTestId('circuit-switch').click();
    await expect(first.getByTestId('circuit-switch')).toHaveAttribute('aria-checked', 'true');
    await mockSet('Licht Wohnen', 'activeMoods', '[778]');
  });

  test('expert details: type names and raw STATES only when switched on', async ({ page }) => {
    await loginDemo(page);
    await openDevice(page, 'Beschattung Süd');
    await expect(page.getByTestId('states-table')).toHaveCount(0);
    await expect(page.getByTestId('expert-type')).toHaveCount(0);
    await expect(page.getByText('Jalousie')).toHaveCount(0);
    await page.goto('/settings');
    await page.getByTestId('expert-switch').click();
    await openDevice(page, 'Beschattung Süd');
    await expect(page.getByTestId('states-table')).toBeVisible();
    await expect(page.getByTestId('expert-type')).toHaveText('Jalousie');
  });

  test('the alarm offers the arm modes of the structure file (delayedon/1, on/0, on/1)', async ({ page }) => {
    await mockSet('Alarmanlage', 'armed', 0);
    await loginDemo(page);
    await openDevice(page, 'Alarmanlage');
    await expect(page.getByTestId('alarm-arm')).toBeVisible();
    await expect(page.getByTestId('alarm-arm-home')).toBeVisible();
    await expect(page.getByTestId('alarm-arm-now')).toBeVisible();
  });
});

test.describe('secured controls and sign-out (P0-4, P0-10)', () => {
  test('three wrong passwords start a 30 s cooldown with a countdown; the submit button is disabled', async ({ page }) => {
    await loginDemo(page);
    await openDevice(page, 'Alarmanlage');
    await page.getByTestId('alarm-arm').click();
    for (let i = 0; i < 3; i++) {
      await page.getByTestId('visu-input').fill(`wrong${i}`);
      await page.getByTestId('visu-submit').click();
      if (i < 2) await expect(page.getByTestId('visu-error')).toContainText(/incorrect.*(2|1) (tries|try) left/i);
    }
    await expect(page.getByTestId('visu-cooldown')).toContainText(/try again in (29|30|28) s/i);
    await page.getByTestId('visu-input').fill('visu');
    await expect(page.getByTestId('visu-submit')).toBeDisabled();
    const log: string[] = await mockGet('/__mock/commands');
    expect(log.filter((l) => /checkuservisupwd/.test(l)).length).toBeLessThanOrEqual(3 + 20); // nothing more is sent during the cooldown
    await page.getByRole('button', { name: 'Cancel' }).click();
  });

  test('alarm needs the visualization password: wrong is rejected, right works, then it is cached in memory only', async ({ page }) => {
    await mockSet('Alarmanlage', 'armed', 0);
    await loginDemo(page);
    await openDevice(page, 'Alarmanlage');
    await expect(page.getByTestId('secured-note')).toBeVisible();
    const logStart = ((await mockGet('/__mock/commands')) as string[]).length; // the mock's log spans all tests
    await page.getByTestId('alarm-arm').click();
    await expect(page.getByTestId('visu-sheet')).toBeVisible();
    await page.getByTestId('visu-input').fill('nope');
    await page.getByTestId('visu-submit').click();
    await expect(page.getByTestId('visu-error')).toContainText(/incorrect/i);
    await page.getByTestId('visu-input').fill('visu');
    await page.getByTestId('visu-submit').click();
    await expect(page.getByTestId('visu-sheet')).toHaveCount(0);
    await expect(page.getByTestId('detail-value')).toHaveText('Armed');
    const log: string[] = ((await mockGet('/__mock/commands')) as string[]).slice(logStart);
    expect(log.some((l) => /jdev\/sps\/ios\/[0-9a-f]+\/[0-9a-f-]+\/delayedon\/1$/.test(l))).toBeTruthy();
    expect(log.some((l) => /jdev\/sps\/io\/[0-9a-f-]+\/(delayed)?on/.test(l))).toBeFalsy();
    // second action within 5 minutes: no prompt
    await page.getByTestId('alarm-disarm').click(); // secured: the password was the confirmation, no second sheet
    await expect(page.getByTestId('confirm-yes')).toHaveCount(0);
    await expect(page.getByTestId('detail-value')).toHaveText('Disarmed');
    await expect(page.getByTestId('visu-sheet')).toHaveCount(0);
    // never persisted anywhere
    const dump = await page.evaluate(async () => {
      const dbs = (await indexedDB.databases?.()) ?? [];
      return JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }) + JSON.stringify(dbs);
    });
    expect(dump).not.toContain('visu');
  });

  test('cancelling the password sheet sends nothing', async ({ page }) => {
    await loginDemo(page);
    await openDevice(page, 'Garagentor');
    const before: string[] = await mockGet('/__mock/commands');
    await page.getByRole('button', { name: 'Open', exact: true }).click();
    await expect(page.getByTestId('visu-sheet')).toBeVisible();
    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect(page.getByTestId('visu-sheet')).toHaveCount(0);
    const after: string[] = await mockGet('/__mock/commands');
    expect(after.filter((l) => /\/ios?\//.test(l)).length).toBe(before.filter((l) => /\/ios?\//.test(l)).length);
  });

  test('sign-out kills the token on the Miniserver', async ({ page }) => {
    await loginDemo(page);
    const before = (await mockGet('/__mock/tokens')).count as number;
    await page.goto('/settings');
    await expect(page.getByTestId('conn-info')).toContainText(/State\s*connected/); // killtoken needs a live session
    await page.getByTestId('sign-out').click();
    await expect(page.getByTestId('login-form')).toBeVisible();
    await expect.poll(async () => (await mockGet('/__mock/tokens')).count as number, { timeout: 8000 }).toBeLessThan(before);
  });
});

test.describe('real room names and floors (P0-7)', () => {
  test('floors come from the house model first: the Entrée is in the basement although its name says EG', async ({ page }) => {
    await loginDemo(page);
    await gotoTab(page, 'Rooms');
    await expect(page.getByTestId('floor-UG').getByText('Entrée')).toBeVisible();
    await expect(page.getByTestId('floor-EG').getByText('Entrée')).toHaveCount(0);
    await expect(page.getByTestId('floor-EG').getByText('Wohnen', { exact: true })).toBeVisible();
    await expect(page.getByTestId('floor-OG').getByText('Zimmer 1')).toBeVisible();
    await expect(page.getByTestId('floor-AUSSEN').getByText('Terrasse')).toBeVisible();
  });

  test('rooms nobody can place get the "Assign floors" sheet instead of a silent Other', async ({ page }) => {
    await loginDemo(page, { floorsPrompt: true });
    await gotoTab(page, 'Rooms');
    const sheet = page.getByTestId('assign-floors');
    await expect(sheet).toBeVisible();
    await expect(sheet.getByText('Abstellraum')).toBeVisible();
    await sheet.getByRole('group', { name: 'Floor for Abstellraum' }).getByRole('button', { name: 'UG' }).click();
    await page.getByTestId('assign-done').click();
    await expect(sheet).toHaveCount(0);
    await expect(page.getByTestId('floor-UG').getByText('Abstellraum')).toBeVisible();
    await expect(page.getByTestId('assign-floors-cta')).toHaveCount(0);
    await page.reload();
    await expect(page.getByTestId('floor-UG').getByText('Abstellraum')).toBeVisible();
    await expect(page.getByTestId('assign-floors')).toHaveCount(0); // not shown again
  });

  test('room names do not break per character on a phone', async ({ page }) => {
    await loginDemo(page);
    await gotoTab(page, 'Rooms');
    const title = page.getByTestId('floor-OG').getByText('Zimmer 1').first();
    const box = await title.boundingBox();
    expect(box!.height).toBeLessThan(30); // one line
  });
});

test.describe('stats for all sensors (P0-8) and Insights v2 (P1-1)', () => {
  test('one card per room per quantity, an overview table first, the setpoint is never a card of its own', async ({ page }) => {
    await loginDemo(page);
    await gotoTab(page, 'Insights');
    await expect(page.getByTestId('overview')).toBeVisible();
    const rows = page.locator('[data-testid="overview-row"]:not([hidden])');
    const cards = page.locator('[data-testid="chart-card"]:not([hidden])');
    // series without data are folded away once they are known to be empty: the table and the cards agree
    await expect.poll(async () => (await rows.count()) - (await cards.count()), { timeout: 15_000 }).toBe(0);
    const n = await rows.count();
    expect(n).toBeGreaterThan(5);
    expect(n).toBeLessThanOrEqual(18);
    const titles = await cards.locator('header .t').allTextContents();
    expect(new Set(titles).size).toBe(titles.length); // no room twice (R2-02)
    expect(titles.every((t) => t === t.trim() && !/^(EG|OG|UG) /.test(t))).toBe(true);
    // no setpoint card
    expect(await page.locator('[data-testid="chart-card"][data-series$=":local:tempTarget"]').count()).toBe(0);
    // the overview comes first on the page
    const tableY = (await page.getByTestId('overview').boundingBox())!.y;
    const cardY = (await cards.first().boundingBox())!.y;
    expect(tableY).toBeLessThan(cardY);
    // a row shows now, a 24 h range and a trend
    await expect(rows.first().getByTestId('ov-now')).not.toHaveText('–', { timeout: 15_000 });
  });

  test('the overview sorts, a row opens its chart, the shared scale toggles, compare overlays up to four rooms', async ({ page }) => {
    await loginDemo(page);
    await gotoTab(page, 'Insights');
    await expect(page.getByTestId('overview-row').first()).toBeVisible();
    const names = async () => page.getByTestId('overview-row').evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.room));
    const byRoom = await names();
    await page.getByTestId('sort-room').click(); // already ascending: now descending
    expect(await names()).toEqual([...byRoom].reverse());
    await page.getByTestId('sort-now').click();
    expect(await names()).toHaveLength(byRoom.length);
    await expect(page.getByTestId('shared-y')).toHaveAttribute('aria-pressed', 'true'); // on by default (P1-3e)
    await page.getByTestId('shared-y').click();
    await expect(page.getByTestId('shared-y')).toHaveAttribute('aria-pressed', 'false');
    await page.getByTestId('shared-y').click();
    await expect(page.getByTestId('shared-y')).toHaveAttribute('aria-pressed', 'true');
    await page.getByTestId('compare-toggle').click();
    const boxes = page.getByRole('checkbox');
    await boxes.nth(0).check(); await boxes.nth(1).check(); await boxes.nth(2).check(); await boxes.nth(3).check();
    await expect(boxes.nth(4)).toBeDisabled(); // at most four
    await expect(page.getByTestId('compare-card')).toBeVisible();
    await expect(page.getByTestId('compare-card').getByRole('list', { name: 'Legend' }).getByRole('listitem')).toHaveCount(4);
    await page.getByTestId('compare-toggle').click();
    await page.getByRole('button', { name: /^Open the chart of/ }).first().click();
    await expect(page.locator('[data-testid="chart-card"][data-highlight="true"]')).toHaveCount(1);
  });

  test('P1-3: the table follows the range, its "now" is the card\'s "now", targets have a legend, rows are tappable', async ({ page }) => {
    await loginDemo(page);
    await gotoTab(page, 'Insights');
    await expect(page.getByTestId('overview-row').first()).toBeVisible();
    await expect(page.getByTestId('ov-range-head')).toHaveText(/24 h/);
    await page.getByTestId('range').getByRole('button', { name: '7D' }).click();
    await expect(page.getByTestId('ov-range-head')).toHaveText(/7 d/);
    const row = page.getByTestId('overview-row').first();
    const room = (await row.getAttribute('data-room'))!;
    const card = page.getByTestId('chart-card').filter({ has: page.locator('header .t', { hasText: new RegExp(`^${room}$`) }) }).first();
    await card.scrollIntoViewIfNeeded();
    await expect(card.locator('canvas')).toBeVisible({ timeout: 30_000 });
    await expect(card.getByTestId('readout-value')).toBeVisible();
    const tableNow = (await row.getByTestId('ov-now').innerText()).trim();
    await expect.poll(async () => (await card.getByTestId('readout-value').innerText()).trim()).toBe(tableNow);
    // one language: the quantity, not the Loxone state name
    await expect(card.locator('header .s')).toHaveCount(1);
    expect(await card.locator('header .s').innerText()).toBe('Temperature');
    // a setpoint is explained by a legend entry
    const withTarget = page.getByTestId('chart-card').filter({ has: page.locator('header .t', { hasText: /^(Bad|Büro\/Geräte)$/ }) }).first();
    await withTarget.scrollIntoViewIfNeeded();
    await expect(withTarget.getByTestId('chart-legend')).toContainText('Target', { timeout: 30_000 });
    // the whole row is the tap target and shows a chevron; a tap highlights the card
    await expect(row.locator('.ov-go')).toBeVisible();
    await row.getByTestId('ov-now').click();
    await expect(page.locator('[data-testid="chart-card"][data-highlight="true"]')).toHaveCount(1);
    // no horizontal overflow of the table on a phone
    const overflow = await page.getByTestId('overview').evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  });

  test('P1-4: the Energy page has totals marked "so far", self-sufficiency, one production/consumption chart, decimals and semantic colours', async ({ page }) => {
    await loginDemo(page);
    await gotoTab(page, 'Insights');
    await page.getByRole('button', { name: /^Energy/ }).click();
    const energy = page.getByTestId('energy');
    await expect(energy.getByTestId('energy-today')).toContainText(/Today[\s\S]*so far/);
    await expect(energy.getByTestId('energy-month')).toContainText(/This month[\s\S]*so far/);
    await expect(energy.getByTestId('energy-today').locator('b')).toHaveText(/^\d+\.\d{1,2} kWh$/, { timeout: 30_000 });
    await expect(energy.getByTestId('energy-self')).toContainText(/about \d+ %/, { timeout: 30_000 });
    // P1-8: the three tiles name their time base
    await expect(energy.getByTestId('energy-self')).toContainText('Range 24H');
    const chart = energy.getByTestId('energy-chart');
    await expect(chart.locator('canvas')).toBeVisible({ timeout: 30_000 });
    // production = yellow-green, consumption = blue: not the same blue for both (F14)
    const [pv, cons] = await chart.locator('.legend-chips .lg-line').evaluateAll((els) => els.map((e) => getComputedStyle(e).backgroundColor));
    expect(pv).not.toBe(cons);
    // the chart actually draws something in those colours
    const marks = await chart.locator('canvas').evaluate((cv) => { const c = cv as HTMLCanvasElement; const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 200 && (d[i] + d[i + 1] + d[i + 2]) % 765 !== 0) n++; return n; });
    expect(marks).toBeGreaterThan(50);
    // 24 H: the latest hourly bar is the running hour
    await expect(energy.getByTestId('energy-sofar')).toContainText('so far');
    await expect(chart).toContainText('kWh per hour');
  });

  test('humidity, light and activity: per-room cards and timelines collected on this device', async ({ page }) => {
    await loginDemo(page);
    await gotoTab(page, 'Insights');
    await page.getByRole('button', { name: 'Humidity' }).click();
    expect(await page.getByTestId('chart-card').count()).toBeGreaterThan(3);
    await page.getByRole('button', { name: 'Light' }).click();
    await expect(page.locator('[data-testid="chart-card"][data-series$=":local:value"]').first()).toBeAttached(); // lux sensor without Miniserver statistics
    await page.getByRole('button', { name: 'Activity' }).click();
    // timelines, not 37 charts: one card per room with a lane per series
    await expect(page.getByTestId('timeline-card').first()).toBeVisible();
    expect(await page.getByTestId('chart-card').count()).toBe(0);
    await page.getByTestId('timeline-card').filter({ hasText: 'Küche' }).scrollIntoViewIfNeeded();
    await expect(page.getByTestId('timeline-card').filter({ hasText: 'Küche' }).getByTestId('lane').first()).toBeVisible({ timeout: 40_000 });
    await expect(page.getByTestId('timeline-card').filter({ hasText: 'Küche' })).toContainText('Licht Küche');
  });

  test('the thermostat page shows its history', async ({ page }) => {
    await loginDemo(page);
    await openDevice(page, 'Raumregler Küche');
    const cards = page.getByTestId('chart-card');
    await expect(cards).toHaveCount(2); // temperature (with the target as a dashed overlay), humidity: the setpoint is not a card of its own
    await expect(cards.first().locator('canvas')).toBeVisible({ timeout: 40_000 });
    // the chart label is shown once (not "Temperature / Temperature")
    await expect(cards.first().locator('header .t')).toHaveText('Temperature');
    // the thermostat has no statistics of its own: the chart comes from the room's sensor and says so (P0-4d)
    await expect(cards.first().locator('header .s')).toContainText('Temperatur');
  });

  test('P0-1: the x axis is exactly the requested window, whatever the data covers (no multi-year axis)', async ({ page }) => {
    await loginDemo(page);
    await openDevice(page, 'Raumregler Küche');
    const first = page.getByTestId('chart-card').first();
    // before two samples exist the card explains itself instead of drawing an empty grid ...
    await expect(first.getByTestId('chart-collecting').or(first.locator('canvas'))).toBeVisible({ timeout: 10_000 });
    // ... and once a chart is drawn its x axis spans exactly 24 h, ending now
    const host = first.getByTestId('chart');
    await expect(host).toBeVisible({ timeout: 40_000 });
    const [min, max] = await host.evaluate((el) => [Number((el as HTMLElement).dataset.xMin), Number((el as HTMLElement).dataset.xMax)]);
    expect(max - min).toBe(86400);
    expect(Math.abs(max - Date.now() / 1000)).toBeLessThan(120);
    for (const r of ['1H', '7D', '30D', '1Y'] as const) {
      await page.getByTestId('range').getByRole('button', { name: r }).click();
      const sec = { '1H': 3600, '7D': 7 * 86400, '30D': 30 * 86400, '1Y': 365 * 86400 }[r];
      const span = async () => first.getByTestId('chart').evaluate((el) => Number((el as HTMLElement).dataset.xMax) - Number((el as HTMLElement).dataset.xMin)).catch(() => 0);
      await expect.poll(span, { message: r, timeout: 15_000 }).toBe(sec);
      const [a, b] = await first.getByTestId('chart').evaluate((el) => [Number((el as HTMLElement).dataset.xMin), Number((el as HTMLElement).dataset.xMax)]);
      // never a year before last year or after this one
      const yr = new Date().getFullYear();
      expect(new Date(a * 1000).getFullYear()).toBeGreaterThanOrEqual(yr - 1);
      expect(new Date(b * 1000).getFullYear()).toBeLessThanOrEqual(yr);
    }
  });
});

test('Settings shows how the token was exchanged (P0-3)', async ({ page }) => {
  await loginDemo(page);
  await page.getByRole('link', { name: 'Settings' }).first().click(); // in-app: a reload would use the stored token, not exchange a new one
  await expect(page.getByTestId('token-exchange')).toHaveText('encrypted');
});

test('P0-2: when fenc does not work the app asks once, remembers the answer per host and shows it in Settings', async ({ page }) => {
  await mockGet('/__mock/fenc?mode=unsupported');
  try {
    await page.addInitScript(() => { try { if (!localStorage.getItem('lox.settings.v1')) localStorage.setItem('lox.settings.v1', JSON.stringify({ floorsPromptDismissed: true })); } catch { /* ignore */ } });
    await page.goto('/');
    await page.getByTestId('use-demo').click();
    await page.getByTestId('login-submit').click();
    await expect(page.getByTestId('fenc-prompt')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('fenc-prompt')).toContainText('unencrypted on your local network');
    expect(await mockGet('/__mock/tokens')).toEqual({ count: expect.any(Number) });
    await page.getByTestId('fenc-approve').click();
    await expect(page.getByRole('heading', { name: 'Bramasole Maienfeld' })).toBeVisible({ timeout: 20_000 });
    await page.getByRole('link', { name: 'Settings' }).first().click();
    await expect(page.getByTestId('token-exchange')).toContainText('not encrypted');
    await expect(page.getByTestId('fenc-fallback')).toContainText('Approved');
    await page.getByTestId('fenc-revoke').click();
    await expect(page.getByTestId('fenc-fallback')).toContainText('Not needed so far');
  } finally { await mockGet('/__mock/fenc?mode=body'); }
});

test.describe('edge swipe scope (P0-8)', () => {
  const swipe = (page: import('@playwright/test').Page, selector?: string) => page.evaluate((sel) => {
    const target = (sel ? document.querySelector(sel) : null) ?? document.body;
    const mk = (type: string, x: number, y: number) => {
      const t = new Touch({ identifier: 1, target, clientX: x, clientY: y });
      target.dispatchEvent(new TouchEvent(type, { touches: type === 'touchend' ? [] : [t], changedTouches: [t], bubbles: true }));
    };
    mk('touchstart', 6, 400); mk('touchmove', 60, 405); mk('touchend', 150, 410);
  }, selector);

  test('tab links replace the history entry, so Back is never a jump to another tab', async ({ page }) => {
    await loginDemo(page);
    await gotoTab(page, 'Rooms');
    await gotoTab(page, 'Insights');
    await gotoTab(page, 'House');
    expect(await page.evaluate(() => window.history.state?.idx ?? 0)).toBe(0);
  });

  test('a left-edge swipe on a root tab does nothing', async ({ page }) => {
    await loginDemo(page);
    test.skip(!(await page.evaluate(() => 'ontouchstart' in window)), 'touch only');
    await gotoTab(page, 'Rooms');
    await gotoTab(page, 'Insights');
    await swipe(page);
    await page.waitForTimeout(300);
    await expect(page).toHaveURL(/\/insights$/);
  });

  test('a swipe that starts on a chip row, the House stage or a canvas never navigates back, even on a pushed route', async ({ page }) => {
    await loginDemo(page);
    test.skip(!(await page.evaluate(() => 'ontouchstart' in window)), 'touch only');
    await gotoTab(page, 'Rooms');
    await page.getByTestId('floor-EG').getByText('Wohnen', { exact: true }).click();
    await expect(page).toHaveURL(/\/rooms\/.+/);
    // mark an element as an exclusion zone and start the swipe on it
    await page.evaluate(() => { const d = document.createElement('div'); d.className = 'chips-scroll'; d.id = 'zone'; d.style.height = '40px'; document.body.appendChild(d); });
    await swipe(page, '#zone');
    await page.waitForTimeout(300);
    await expect(page).toHaveURL(/\/rooms\/.+/);
    await swipe(page); // the same swipe elsewhere goes back
    await expect(page).toHaveURL(/\/rooms$/);
  });
});

test.describe('phone layout (P0-5, P0-6)', () => {
  test('no screen scrolls sideways', async ({ page }) => {
    await loginDemo(page);
    for (const path of ['/', '/rooms', '/insights', '/search', '/settings', '/house']) {
      await page.goto(path);
      await page.waitForTimeout(300);
      const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(over, path).toBeLessThanOrEqual(1);
    }
  });

  test('settings text stays inside its cards and floors use a full-width picker', async ({ page }) => {
    await loginDemo(page);
    await page.goto('/settings');
    const card = page.locator('.panel').nth(1); // Safety
    await expect(card).toContainText('Read-only mode');
    const cb = await card.boundingBox();
    const meta = await card.locator('.meta').first().boundingBox();
    expect(meta!.x + meta!.width).toBeLessThanOrEqual(cb!.x + cb!.width + 1);
    await expect(page.locator('select')).toHaveCount(0);
    await expect(page.getByRole('group', { name: 'Floor for Küche' })).toBeVisible();
  });

  test('detail pages keep the back link on screen while scrolling and have no duplicate Back button', async ({ page }) => {
    await loginDemo(page);
    await openDevice(page, 'Licht Wohnen');
    await expect(page.getByRole('button', { name: 'Back', exact: true })).toHaveCount(0);
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.waitForTimeout(200);
    const back = page.getByTestId('page-head').getByRole('link', { name: /back/i });
    await expect(back).toBeInViewport();
    await back.click();
    await expect(page).toHaveURL(/\/rooms\//);
  });

  test('links are not underlined', async ({ page }) => {
    await loginDemo(page);
    const deco = await page.getByRole('link', { name: 'Settings' }).first().evaluate((el) => getComputedStyle(el).textDecorationLine);
    expect(deco).toBe('none');
  });

  test('the offline banner is sticky and the page header sits below it', async ({ page }) => {
    await loginDemo(page);
    await mockGet('/__mock/kick?code=4007');
    const banner = page.getByTestId('connection-banner');
    await expect(banner).toBeVisible({ timeout: 10_000 });
    expect(await banner.evaluate((el) => getComputedStyle(el).position)).toBe('sticky');
    const h = await banner.evaluate((el) => el.getBoundingClientRect().height);
    const top = await page.getByTestId('page-head').evaluate((el) => parseFloat(getComputedStyle(el).top));
    expect(Math.abs(top - h)).toBeLessThan(2);
  });

  test('an edge swipe from the left edge goes back (fallback gesture)', async ({ page }) => {
    await loginDemo(page);
    test.skip(!(await page.evaluate(() => 'ontouchstart' in window)), 'touch only');
    await gotoTab(page, 'Rooms');
    await page.getByTestId('floor-EG').getByText('Wohnen', { exact: true }).click();
    await expect(page).toHaveURL(/\/rooms\/.+/);
    await page.evaluate(() => {
      const mk = (type: string, x: number, y: number) => {
        const t = new Touch({ identifier: 1, target: document.body, clientX: x, clientY: y });
        window.dispatchEvent(new TouchEvent(type, { touches: type === 'touchend' ? [] : [t], changedTouches: [t], bubbles: true }));
      };
      mk('touchstart', 6, 400); mk('touchmove', 60, 405); mk('touchend', 150, 410);
    });
    await expect(page).toHaveURL(/\/rooms$/);
  });
});

test.describe('chart honesty (P0-4)', () => {
  const probe = (marks: { series: string; marks: number; collecting: boolean }[]) => {
    expect(marks.length).toBeGreaterThan(0);
    for (const m of marks) {
      // a card either draws a visible mark (line, bars or at least the last-point dot) or says plainly that it has no data yet
      if (m.marks === -1) expect(m.collecting, `${m.series} draws nothing and does not say why`).toBe(true);
      else expect(m.marks, `${m.series} has an empty plot`).toBeGreaterThanOrEqual(8);
    }
  };

  test('Insights: every card draws a visible mark (24 H)', async ({ page }) => {
    await loginDemo(page);
    await gotoTab(page, 'Insights');
    await expect(page.getByTestId('chart-card').first()).toBeVisible();
    probe(await settledChartMarks(page));
  });

  test('P1-5: chart axes and readouts use a 24-hour clock and dd.MM. dates (no am/pm, no 10/19/26)', async ({ page }) => {
    await loginDemo(page);
    await gotoTab(page, 'Insights');
    const host = page.getByTestId('chart').first();
    await expect(host).toBeVisible({ timeout: 30_000 });
    await expect.poll(async () => (await host.getAttribute('data-x-labels')) ?? '').not.toBe('');
    const labels = ((await host.getAttribute('data-x-labels')) ?? '').split('|').filter(Boolean);
    for (const l of labels) expect(l, l).toMatch(/^(\d\d:\d\d|\d\d\.\d\d\.)$/);
    const readout = await page.getByTestId('chart-card').first().locator('.readout span').innerText().catch(() => '');
    expect(readout).not.toMatch(/\b(am|pm)\b/i);
    expect(readout).not.toMatch(/\d\/\d/);
  });

  test('thermostat, gate and blind pages: no grid without a mark, even with seconds of local data', async ({ page }) => {
    await loginDemo(page);
    await page.waitForTimeout(13_000); // the collector's first sample (8 s) and its flush: a few samples a few seconds apart
    for (const name of ['Raumregler Wohnen', 'Garagentor', 'Beschattung Süd']) {
      await openDevice(page, name);
      await expect(page.getByTestId('chart-card').first()).toBeVisible();
      probe(await settledChartMarks(page, 4));
    }
  });
});

test('P0-6: before the first states arrive nothing shows a default as a fact; the banner never says "from never"', async ({ page }) => {
  await mockGet('/__mock/initial-delay?ms=8000');
  try {
    await page.addInitScript(() => { try { if (!localStorage.getItem('lox.settings.v1')) localStorage.setItem('lox.settings.v1', JSON.stringify({ floorsPromptDismissed: true })); } catch { /* ignore */ } });
    await page.goto('/');
    await page.getByTestId('use-demo').click();
    await page.getByTestId('login-submit').click();
    await expect(page.getByRole('heading', { name: 'Bramasole Maienfeld' })).toBeVisible({ timeout: 20_000 });
    // structure is known, values are not yet
    await expect(page.getByTestId('status-strip')).toHaveAttribute('data-ready', 'false');
    await expect(page.getByTestId('status-strip')).not.toContainText(/Disarmed|closed|all off/i);
    await expect(page.getByTestId('connection-banner')).not.toContainText('from never');
    const first = page.getByTestId('favourites').getByTestId('device-card').first();
    await expect(first.getByTestId('card-value')).toHaveText('–');
    // ... and once they arrive the real values show
    await expect(page.getByTestId('status-strip')).not.toHaveAttribute('data-ready', 'false', { timeout: 25_000 });
    await expect(first.getByTestId('card-value')).not.toHaveText('–');
  } finally { await mockGet('/__mock/initial-delay?ms=20'); }
});

test('P1-6: search is ranked, grouped by room with trimmed names, shows human kinds, and has Rooms and Scenes', async ({ page }) => {
  await loginDemo(page);
  await gotoTab(page, 'Search');
  await page.getByTestId('search-input').fill('wohnen');
  await expect(page.getByTestId('search-rooms')).toContainText('Wohnen');
  await expect(page.getByTestId('search-group').first()).toBeVisible();
  const text = await page.getByTestId('search-results').innerText();
  expect(text).not.toMatch(/LightControllerV2|Jalousie|IRoomController|InfoOnly/);
  expect(text).not.toMatch(/EG Wohnen/);
  await expect(page.getByTestId('search-result').first().locator('.meta')).toHaveText(/^(Light|Blind|Thermostat|Temperature|Dimmer|Switch|Humidity|CO₂|Brightness|Window|Sensor)/);
  await page.getByTestId('search-input').fill('gemüt');
  await expect(page.getByTestId('search-scenes')).toContainText('Gemütlich');
  await page.getByTestId('search-input').fill('licht wohnen');
  await expect(page.getByTestId('search-result').first()).toContainText('Licht Wohnen');
});

test('P0-1: with the light and mood states 2 s late, no light card says "Off" and the Lights tile says "–" until they arrive', async ({ page }) => {
  await mockGet('/__mock/light-delay?ms=2000');
  try {
    await page.addInitScript(() => { try { if (!localStorage.getItem('lox.settings.v1')) localStorage.setItem('lox.settings.v1', JSON.stringify({ floorsPromptDismissed: true })); } catch { /* ignore */ } });
    await page.goto('/');
    await page.getByTestId('use-demo').click();
    await page.getByTestId('login-submit').click();
    await expect(page.getByRole('heading', { name: 'Bramasole Maienfeld' })).toBeVisible({ timeout: 20_000 });
    const lightCards = page.getByTestId('favourites').locator('[data-testid="device-card"][data-type="LightControllerV2"]');
    expect(await lightCards.count()).toBeGreaterThan(0);
    // the other states arrived (the Outside tile or a sensor has a value) while the light states have not
    const tiles = page.getByTestId('status-strip');
    await expect(tiles).not.toHaveAttribute('data-ready', 'false', { timeout: 10_000 });
    const early = await page.evaluate(() => ({
      cards: [...document.querySelectorAll('[data-testid=device-card][data-type=LightControllerV2] [data-testid=card-value]')].map((e) => e.textContent),
      lights: [...document.querySelectorAll('.status-chip')].find((e) => /Lights/.test(e.textContent ?? ''))?.textContent ?? '',
      t: performance.now(),
    }));
    // (if the machine was slow and the late frame is already in, the check below still holds: it only forbids a false "Off")
    for (const v of early.cards) expect(v).not.toBe('Off');
    expect(early.lights).not.toMatch(/all off/);
    // ... and then the real values show
    await expect(lightCards.first().getByTestId('card-value')).not.toHaveText('–', { timeout: 10_000 });
    await expect(page.locator('.status-chip').filter({ hasText: 'Lights' })).not.toContainText('–');
  } finally { await mockGet('/__mock/light-delay?ms=0'); }
});

test('P0-2: on every card the header "now" equals the summary "now"; collecting cards print no min/max/average; the target is a labelled dashed line', async ({ page }) => {
  await loginDemo(page);
  await gotoTab(page, 'Insights');
  const rows: { value: string; stamp: string; summary: string; collecting: boolean }[] = [];
  for (const g of ['Temperature', 'Humidity', 'CO₂']) {
    await page.getByTestId('groups').getByRole('button', { name: new RegExp(`^${g}`) }).click();
    await settledChartMarks(page, 20);
    await expect(page.getByTestId('readout-value')).not.toHaveCount(0, { timeout: 20_000 });
    await page.waitForTimeout(1500);
    rows.push(...await page.getByTestId('chart-card').evaluateAll((cards) => cards.filter((c) => !(c as HTMLElement).hidden).map((c) => ({
      value: c.querySelector('[data-testid=readout-value]')?.textContent ?? '',
      stamp: c.querySelector('[data-testid=readout-stamp]')?.textContent ?? '',
      summary: c.querySelector('[data-testid=chart-summary]')?.textContent ?? '',
      collecting: !!c.querySelector('[data-testid=chart-collecting]'),
    }))));
    if (g === 'Temperature') {
      await expect(page.getByTestId('target-toggle')).toBeVisible();
      const label = page.getByTestId('target-label').first();
      if (await label.count()) await expect(label).toContainText(/Target( now)? \d/);
    }
  }
  const judged = rows.filter((r) => r.value && r.summary);
  expect(judged.length).toBeGreaterThanOrEqual(5);
  for (const r of judged) {
    // never the live value with a stale clock time: a live value says "now", otherwise a clock time
    expect(r.stamp).toMatch(/^(now|\d{1,2}:\d{2})$/);
    if (r.stamp === 'now') expect(r.summary).toContain(`now ${r.value}`);
    else expect(r.summary).toContain(`latest ${r.value} at ${r.stamp}`);
    if (r.collecting) expect(r.summary).not.toMatch(/min |max |average/);
  }
});
