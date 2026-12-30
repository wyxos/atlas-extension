import assert from 'node:assert/strict';
import test from 'node:test';
import { e2eSettings, launchAtlas } from './harness/atlas.mjs';

test('Alt + Ctrl flips the close tab setting and the widgets say what it will do', { timeout: 90_000 }, async (t) => {
  const settings = e2eSettings();
  if (settings.desktopUrl) return t.skip('This fixture asserts tab closing against the isolated Desktop mock.');
  const atlas = await launchAtlas({ name: 'close-tab-shortcut', settings });
  t.after(() => atlas.close());
  await atlas.pair();

  // Off: holding Ctrl + Alt says the tab closes, and the flipped reaction closes it.
  const flipped = await openFixture(atlas, '/media/poster.png');
  const flippedChip = await holdFlipKeys(flipped);
  assert.equal((await flippedChip.textContent()).trim(), 'Closes tab');
  if (settings.artifactDir) await flipped.screenshot({ path: `${settings.artifactDir}/close-tab-shortcut-closes-hint.png` });
  await releaseFlipKeys(flipped, flippedChip);
  const flippedReaction = atlas.desktop.nextReaction();
  const flippedClosing = flipped.waitForEvent('close');
  await flipped.locator('img').click({ modifiers: ['Alt', 'Control'] });
  assert.equal((await flippedReaction).body.type, 'love');
  await flippedClosing;

  const kept = await openFixture(atlas, '/media/test-pattern.png');
  const badge = kept.locator('[data-atlas-asset-badge="true"]');
  await badge.getByRole('button', { name: 'Widget options' }).click();
  const dialog = kept.locator('dialog[data-atlas-widget-settings]').getByRole('dialog', { name: 'Widget options' });
  const closeTab = dialog.locator('.atlas-widget-close-tab');
  await closeTab.getByRole('radio', { name: 'After download queues' }).check();
  await closeTab.locator('input[value="after_queue"]:checked:not([aria-disabled])').waitFor();
  await dialog.getByRole('button', { name: 'Close widget options' }).click();
  await dialog.waitFor({ state: 'hidden' });

  const keptChip = await holdFlipKeys(kept);
  assert.equal((await keptChip.textContent()).trim(), 'Stays open');
  if (settings.artifactDir) await kept.screenshot({ path: `${settings.artifactDir}/close-tab-shortcut-stays-hint.png` });
  await releaseFlipKeys(kept, keptChip);

  const keptReaction = atlas.desktop.nextReaction();
  await kept.locator('img').click({ modifiers: ['Alt', 'Control'] });
  assert.equal((await keptReaction).body.type, 'love');
  await badge.locator('[aria-pressed="true"]').first().waitFor();

  const closed = await openFixture(atlas, '/media/mandelbrot.png');
  const closedReaction = atlas.desktop.nextReaction();
  const downloaded = atlas.desktop.nextDownload(file => file.url.endsWith('/media/mandelbrot.png'));
  const closing = closed.waitForEvent('close');
  await closed.locator('img').click({ modifiers: ['Alt'] });
  assert.equal((await closedReaction).body.type, 'love');
  await closing;

  // Downloaded but unreacted: nothing queues, and the saved reaction closes the tab.
  (await downloaded).reaction = null;
  const owned = await openFixture(atlas, '/media/mandelbrot.png');
  await owned.locator('[data-atlas-asset-badge="true"] .atlas-static-progress-text').filter({ hasText: 'completed' }).waitFor();
  const ownedReaction = atlas.desktop.nextReaction();
  const ownedClosing = owned.waitForEvent('close');
  await owned.locator('img').click({ modifiers: ['Alt'] });
  await owned.getByRole('alertdialog', { name: 'Already downloaded' }).getByRole('button', { name: 'React only', exact: true }).click();
  assert.equal((await ownedReaction).data.download.requested, false);
  await ownedClosing;

  assert.equal(kept.isClosed(), false);
  if (settings.artifactDir) await kept.screenshot({ path: `${settings.artifactDir}/close-tab-shortcut-kept.png` });
});

async function holdFlipKeys(page) {
  await page.locator('img').hover();
  await page.keyboard.down('Control');
  await page.keyboard.down('Alt');
  await page.locator('[data-atlas-asset-badge="true"][data-flip-close-held]').waitFor();
  const chip = page.locator('[data-atlas-asset-badge="true"] .atlas-flip-close-chip');
  await page.waitForFunction(element => globalThis.getComputedStyle(element).opacity === '1', await chip.elementHandle());
  return chip;
}

async function releaseFlipKeys(page, chip) {
  await page.keyboard.up('Alt');
  await page.keyboard.up('Control');
  await page.locator('[data-atlas-asset-badge="true"][data-flip-close-held]').waitFor({ state: 'detached' });
  await page.waitForFunction(element => globalThis.getComputedStyle(element).opacity === '0', await chip.elementHandle());
}

// Each tab reacts to its own image so both reactions queue a download.
async function openFixture(atlas, image) {
  const page = await atlas.context.newPage();
  await page.goto(atlas.fixtures.url('/pages/pattern-detail.html'));
  await page.addStyleTag({ content: 'body { margin: 30px; } img { display: block; width: 215px; height: auto; }' });
  await page.locator('img').evaluate((element, source) => { element.src = source; }, atlas.fixtures.url(image));
  await page.locator('[data-atlas-asset-badge="true"]').waitFor();
  return page;
}
