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
  expect(state.run.seed).toBe(42);
  expect(state.run.layer).toBe(0);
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

test('full run: clear 3 layers with lift-ride upgrades and carry-over', async ({ page }) => {
  const errors = await boot(page, 7);
  const r = await page.evaluate(() => {
    const h = window.__hero;
    h.godMode(true);
    const log: any[] = [];
    let s = h.getState();
    log.push({ layer: s.run.layer, biome: s.run.biome, depth: s.depth });
    // Layer 1 -> lift ride
    h.detonate({ x: s.lift.x, y: s.lift.y + 6, z: s.lift.z }); // raise threat
    s = h.completeLayer();
    const choices1 = s.run.choices;
    const threatBefore = s.threat.value;
    s = h.pickUpgrade(0);
    log.push({ layer: s.run.layer, biome: s.run.biome, items: s.run.items, threat: s.threat.value, depth: s.depth });
    // Layer 2 -> lift ride
    s = h.completeLayer();
    const choices2 = s.run.choices;
    s = h.pickUpgrade(1);
    log.push({ layer: s.run.layer, biome: s.run.biome, items: s.run.items });
    // Final layer -> run complete
    s = h.completeLayer();
    return { log, choices1, choices2, threatBefore, final: s.status, finalChoices: s.run.choices, rescued: s.run.stats.rescued };
  });
  expect(r.log[0]).toMatchObject({ layer: 0, biome: 'mines' });
  expect(r.choices1).toHaveLength(3);
  expect(r.log[1]).toMatchObject({ layer: 1, biome: 'caverns' });
  expect(Object.keys(r.log[1].items)).toHaveLength(1);
  expect(r.log[1].threat).toBeCloseTo(r.threatBefore, 0);
  expect(r.log[1].depth).toBeGreaterThan(r.log[0].depth + 100);
  expect(r.choices2).toHaveLength(3);
  expect(r.log[2]).toMatchObject({ layer: 2, biome: 'caverns' });
  expect(r.final).toBe('won');
  expect(r.finalChoices).toHaveLength(0); // last lift ends the run, no pick
  expect(r.rescued).toBe(6);
  await page.waitForTimeout(1200);
  await expect(page.getByText('Workers Rescued!')).toBeVisible();
  await page.screenshot({ path: 'test-results/run-complete.png' });
  expect(errors).toEqual([]);
});

test('upgrade screen renders 3 clickable cards', async ({ page }) => {
  await boot(page, 3);
  await page.evaluate(() => window.__hero.completeLayer());
  const cards = page.locator('.upg-card');
  await expect(cards).toHaveCount(3);
  await page.waitForTimeout(900);
  await page.screenshot({ path: 'test-results/upgrade.png' });
  await cards.first().click();
  const s = await page.evaluate(() => window.__hero.getState());
  expect(s.run.layer).toBe(1);
  // Look down the caverns shaft for a visual check of the second biome
  await page.evaluate(() => {
    const h = window.__hero;
    h.godMode(true);
    const sh = h.world.layout.shaft;
    h.teleport({ x: sh[1].pos.x + 2, y: sh[1].pos.y + 1, z: sh[1].pos.z + 2 });
    h.aimAt({ x: sh[4].pos.x, y: sh[4].pos.y, z: sh[4].pos.z });
    h.setInput({ prop: true });
    h.step(30);
  });
  await page.waitForTimeout(1200);
  await page.screenshot({ path: 'test-results/caverns.png' });
  await expect(cards).toHaveCount(3); // DOM kept, but hidden
  await expect(page.locator('.upg')).toBeHidden();
});

test('crystals from fallen creatures pay for a reroll at the lift', async ({ page }) => {
  const errors = await boot(page, 5);
  const r = await page.evaluate(() => {
    const h = window.__hero;
    h.godMode(true);
    const p = h.getState().player.pos;
    // Kill a few creatures next to the hero and let the shards fly in
    for (let i = 0; i < 6; i++) {
      const id = h.spawn('spider', { x: p.x + 1.5, y: p.y + 0.3, z: p.z }, false);
      const e = h.world.enemies.find((x: any) => x.id === id);
      e.hurt(9999, e.pos, h.world.enemyCtx);
    }
    h.step(180);
    const crystals = h.getState().player.crystals;
    let s = h.completeLayer();
    const before = s.run.choices.join(',');
    const rr = h.rerollUpgrade();
    return { crystals, before, after: rr.state.run.choices.join(','), ok: rr.ok, left: rr.state.player.crystals };
  });
  expect(r.crystals).toBeGreaterThanOrEqual(12);
  expect(r.ok).toBe(true);
  expect(r.left).toBe(r.crystals - 10);
  expect(r.after.split(',')).toHaveLength(3);
  await expect(page.locator('.upg-reroll')).toBeVisible();
  expect(errors).toEqual([]);
});
