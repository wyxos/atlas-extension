import assert from 'node:assert/strict';
import test from 'node:test';
import { e2eSettings, launchAtlas } from './harness/atlas.mjs';

const altModifier = 1;

test('Alt + side button saves without a reaction and keeps the page from navigating', { timeout: 90_000 }, async (t) => {
  const settings = e2eSettings();
  if (settings.desktopUrl) return t.skip('This fixture asserts the stored reaction from the isolated Desktop mock.');
  const atlas = await launchAtlas({ name: 'save-shortcut', settings });
  t.after(() => atlas.close());
  await atlas.pair();

  const page = await atlas.context.newPage();
  await page.goto(atlas.fixtures.url('/pages/about.html'));
  const detailUrl = atlas.fixtures.url('/pages/pattern-detail.html');
  await page.goto(detailUrl);
  await page.addStyleTag({ content: 'body { margin: 30px; } img { display: block; width: 215px; height: auto; }' });
  const badge = page.locator('[data-atlas-asset-badge="true"]');
  await badge.waitFor();
  const cdp = await atlas.context.newCDPSession(page);
  const box = await page.locator('img').boundingBox();
  const point = { x: box.x + 20, y: box.y + 20 };

  const saved = atlas.desktop.nextReaction();
  const downloaded = atlas.desktop.nextDownload();
  // Alt is released before the button, as it often is by hand.
  await sideButton(cdp, point, 'back', { pressModifiers: altModifier, releaseModifiers: 0 });
  const { body, file } = await saved;
  assert.equal(body.type, 'save');
  assert.equal(file.reaction, null);
  await downloaded;
  await badge.locator('.atlas-static-progress-text').filter({ hasText: 'completed' }).waitFor();
  assert.equal(await badge.locator('[data-reaction][aria-pressed="true"]').count(), 0);
  assert.equal(page.url(), detailUrl);
  if (settings.artifactDir) await badge.screenshot({ path: `${settings.artifactDir}/save-shortcut-saved.png` });

  // The widget itself takes the side button the same way.
  const kind = await badge.locator('.atlas-static-asset-kind').boundingBox();
  const savedAgain = atlas.desktop.nextReaction();
  await sideButton(cdp, { x: kind.x + kind.width / 2, y: kind.y + kind.height / 2 }, 'back', {
    pressModifiers: altModifier, releaseModifiers: altModifier,
  });
  assert.equal((await savedAgain).body.type, 'save');
  await badge.locator('[data-reaction]:not([disabled])').first().waitFor();
  assert.equal(page.url(), detailUrl);

  // Without Alt the side button is the browser's again.
  const navigated = page.waitForURL(atlas.fixtures.url('/pages/about.html'));
  await sideButton(cdp, point, 'back', { pressModifiers: 0, releaseModifiers: 0 });
  await navigated;
  assert.equal(atlas.desktop.reactions().length, 2);
});

async function sideButton(cdp, { x, y }, button, { pressModifiers, releaseModifiers }) {
  const buttons = button === 'back' ? 8 : 16;
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, modifiers: pressModifiers });
  await cdp.send('Input.dispatchMouseEvent', {
    type: 'mousePressed', x, y, button, buttons, clickCount: 1, modifiers: pressModifiers,
  });
  await cdp.send('Input.dispatchMouseEvent', {
    type: 'mouseReleased', x, y, button, buttons: 0, clickCount: 1, modifiers: releaseModifiers,
  });
}
