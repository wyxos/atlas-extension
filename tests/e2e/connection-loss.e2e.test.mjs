import assert from 'node:assert/strict';
import test from 'node:test';
import { e2eSettings, launchAtlas } from './harness/atlas.mjs';

test('only the active tab gets one dismissible toast per Desktop disconnect', { timeout: 60_000 }, async (t) => {
  const settings = e2eSettings();
  if (settings.desktopUrl) return t.skip('This test controls connection loss through the isolated Desktop mock.');
  const atlas = await launchAtlas({ name: 'connection-loss', settings });
  t.after(() => atlas.close());
  await atlas.pair();

  const url = atlas.fixtures.url('/pages/pattern-detail.html');
  const background = await atlas.context.newPage();
  const active = await atlas.context.newPage();
  for (const page of [background, active]) {
    await page.goto(url);
    await page.locator('[data-atlas-asset-badge="true"]').first().waitFor();
  }
  await active.bringToFront();

  const toast = (page) => page.locator('.atlas-operation-error');
  atlas.desktop.setOffline(true);
  await toast(active).filter({ hasText: 'Atlas Desktop disconnected' }).waitFor();
  assert.equal(await toast(active).count(), 1);
  assert.equal(await toast(background).count(), 0);
  await atlas.screenshot(active, 'connection-lost-active-tab.png');
  await toast(active).getByRole('button', { name: 'Dismiss' }).click();
  await toast(active).waitFor({ state: 'hidden' });

  // Reload both pages to force fresh library lookups during the same outage.
  for (const page of [active, background]) {
    await page.bringToFront();
    await page.reload();
    await page.locator('[data-atlas-asset-badge="true"]').first().waitFor();
  }
  const reconnected = atlas.desktop.connected();
  atlas.desktop.setOffline(false);
  await reconnected;
  assert.equal(await toast(active).count(), 0);
  assert.equal(await toast(background).count(), 0);

  await background.setViewportSize({ width: 360, height: 650 });
  await background.emulateMedia({ reducedMotion: 'reduce' });
  atlas.desktop.setOffline(true);
  await toast(background).filter({ hasText: 'Atlas Desktop disconnected' }).waitFor();
  assert.equal(await toast(active).count(), 0);
  const bounds = await toast(background).boundingBox();
  assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 360);
  await atlas.screenshot(background, 'connection-lost-narrow.png');
  await toast(background).getByRole('button', { name: 'Dismiss' }).click();
  await toast(background).waitFor({ state: 'hidden' });
});
