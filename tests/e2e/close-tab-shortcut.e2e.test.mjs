import assert from 'node:assert/strict';
import test from 'node:test';
import { e2eSettings, launchAtlas } from './harness/atlas.mjs';

test('Alt + Ctrl reacts without closing the tab, while Alt still closes it', { timeout: 90_000 }, async (t) => {
  const settings = e2eSettings();
  if (settings.desktopUrl) return t.skip('This fixture asserts tab closing against the isolated Desktop mock.');
  const atlas = await launchAtlas({ name: 'close-tab-shortcut', settings });
  t.after(() => atlas.close());
  await atlas.pair();

  const kept = await openFixture(atlas, '/media/test-pattern.png');
  const badge = kept.locator('[data-atlas-asset-badge="true"]');
  await badge.getByRole('button', { name: 'Widget options' }).click();
  const dialog = kept.locator('dialog[data-atlas-widget-settings]').getByRole('dialog', { name: 'Widget options' });
  const closeTab = dialog.locator('.atlas-widget-close-tab');
  await closeTab.getByRole('radio', { name: 'After download queues' }).check();
  await closeTab.locator('input[value="after_queue"]:checked:not([aria-disabled])').waitFor();
  await dialog.getByRole('button', { name: 'Close widget options' }).click();
  await dialog.waitFor({ state: 'hidden' });

  const keptReaction = atlas.desktop.nextReaction();
  await kept.locator('img').click({ modifiers: ['Alt', 'Control'] });
  assert.equal((await keptReaction).body.type, 'love');
  await badge.locator('[aria-pressed="true"]').first().waitFor();

  const closed = await openFixture(atlas, '/media/mandelbrot.png');
  const closedReaction = atlas.desktop.nextReaction();
  const closing = closed.waitForEvent('close');
  await closed.locator('img').click({ modifiers: ['Alt'] });
  assert.equal((await closedReaction).body.type, 'love');
  await closing;

  assert.equal(kept.isClosed(), false);
  if (settings.artifactDir) await kept.screenshot({ path: `${settings.artifactDir}/close-tab-shortcut-kept.png` });
});

// Each tab reacts to its own image so both reactions queue a download.
async function openFixture(atlas, image) {
  const page = await atlas.context.newPage();
  await page.goto(atlas.fixtures.url('/pages/pattern-detail.html'));
  await page.addStyleTag({ content: 'body { margin: 30px; } img { display: block; width: 215px; height: auto; }' });
  await page.locator('img').evaluate((element, source) => { element.src = source; }, atlas.fixtures.url(image));
  await page.locator('[data-atlas-asset-badge="true"]').waitFor();
  return page;
}
