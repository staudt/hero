import { expect, test, type Page } from '@playwright/test';

declare global {
  interface Window {
    __hero: any;
  }
}

async function boot(page: Page, seed = 42) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.goto(`/?test=1&seed=${seed}`);
  await page.waitForFunction(() => !!window.__hero, null, { timeout: 30000 });
  await page.evaluate(() => window.__hero.pause());
  return errors;
}

test('boots without errors and renders the cave', async ({ page }) => {
  const errors = await boot(page);
  const state = await page.evaluate(() => window.__hero.getState());
  expect(state.seed).toBe(42);
  expect(state.status).toBe('playing');
  expect(state.cages.length).toBe(3);
  const stats = await page.evaluate(() => window.__hero.debugStats());
  expect(stats.triangles).toBeGreaterThan(1000);
  await page.evaluate(() => window.__hero.resume());
  await page.waitForTimeout(800);
  await page.screenshot({ path: 'test-results/boot.png' });
  expect(errors).toEqual([]);
});

test('propeller flight: no lift before spin-up, then climbs', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => window.__hero.godMode(true));
  const y0 = await page.evaluate(() => window.__hero.step(60).player.pos.y);
  await page.evaluate(() => window.__hero.setInput({ prop: true }));
  const yEarly = await page.evaluate(() => window.__hero.step(20).player.pos.y);
  expect(yEarly).toBeLessThanOrEqual(y0 + 0.05);
  const yLate = await page.evaluate(() => window.__hero.step(60).player.pos.y);
  expect(yLate).toBeGreaterThan(y0 + 0.5);
});

test('dynamite thrown at a dirt plug blasts a passage', async ({ page }) => {
  await boot(page, 42);
  await page.evaluate(() => window.__hero.godMode(true));
  const result = await page.evaluate(() => {
    const h = window.__hero;
    const s = h.getState();
    const plug = s.plugs[0];
    const above = { x: plug.pos.x, y: plug.pos.y + 3.5, z: plug.pos.z };
    const below = { x: plug.pos.x, y: plug.pos.y - 3.5, z: plug.pos.z };
    const before = h.rayClear(above, below);
    // Hover above the plug, look down, throw.
    h.teleport({ x: plug.pos.x + 1.5, y: plug.pos.y + 4, z: plug.pos.z });
    h.aimAt({ x: plug.pos.x, y: plug.pos.y + 1, z: plug.pos.z });
    h.setInput({ prop: true });
    h.step(30);
    h.setInput({ throwHeld: true });
    h.step(5);
    h.setInput({ throwHeld: false, prop: true });
    h.step(3);
    const thrown = h.getState().dynamites.length;
    h.step(150);
    const after = h.rayClear(above, below);
    return { before, after, thrown, blasts: h.getState().stats.blasts, threat: h.getState().threat.value };
  });
  expect(result.before).toBe(false);
  expect(result.thrown).toBe(1);
  expect(result.blasts).toBe(1);
  expect(result.after).toBe(true);
  expect(result.threat).toBeGreaterThanOrEqual(15);
  await page.evaluate(() => window.__hero.resume());
  await page.waitForTimeout(500);
  await page.screenshot({ path: 'test-results/blast.png' });
});

test('rescuing all miners and reaching the lift wins', async ({ page }) => {
  await boot(page, 42);
  const status = await page.evaluate(() => {
    const h = window.__hero;
    h.godMode(true);
    for (const c of h.getState().cages) {
      h.teleport({ x: c.pos.x, y: c.pos.y + 1, z: c.pos.z });
      h.step(2);
    }
    const lift = h.getState().lift;
    h.teleport({ x: lift.x, y: lift.y + 1, z: lift.z });
    h.step(2);
    return h.getState().status;
  });
  expect(status).toBe('won');
});
