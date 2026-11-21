import assert from 'node:assert/strict';
import test from 'node:test';
import { e2eSettings, launchAtlas } from './harness/atlas.mjs';

test('widget saves a draft with its reaction, rates independently, and resets site placement', { timeout: 90_000 }, async (t) => {
  const settings = e2eSettings();
  if (settings.desktopUrl) return t.skip('This fixture asserts requests and stored state from the isolated Desktop mock.');
  const atlas = await launchAtlas({ name: 'widget-controls', settings });
  t.after(() => atlas.close());
  await atlas.pair();

  const page = await atlas.context.newPage();
  await page.goto(atlas.fixtures.url('/pages/pattern-detail.html'));
  await page.addStyleTag({ content: 'body { margin: 30px; } img { display: block; width: 215px; height: auto; }' });
  const badge = page.locator('[data-atlas-asset-badge="true"]');
  const settingsButton = badge.getByRole('button', { name: 'Atlas widget settings' });
  const modal = page.locator('dialog[data-atlas-widget-settings]');
  const dialog = modal.getByRole('dialog', { name: 'Atlas widget settings' });
  const openInAtlas = dialog.getByRole('button', { name: 'Open in Atlas' });
  const deleteFromAtlas = dialog.getByRole('button', { name: 'Delete from Atlas' });
  await badge.waitFor();

  await settingsButton.click();
  await dialog.waitFor();
  assert.equal(await openInAtlas.count(), 0);
  assert.equal(await deleteFromAtlas.count(), 0);
  await dialog.getByRole('button', { name: 'Done' }).click();
  await dialog.waitFor({ state: 'hidden' });

  await badge.getByRole('button', { name: 'Rate Sketchy' }).click();
  await badge.locator('[aria-label="Rate Sketchy"][aria-pressed="true"].atlas-static-rating-draft').waitFor();
  assert.equal(atlas.desktop.reactions().length, 0);
  assert.equal(atlas.desktop.log.filter(entry => entry.method === 'PATCH').length, 0);
  if (settings.artifactDir) await badge.screenshot({ path: `${settings.artifactDir}/widget-draft.png` });

  const submitted = atlas.desktop.nextReaction();
  const downloaded = atlas.desktop.nextDownload();
  await badge.getByRole('button', { name: 'Favorite' }).click();
  const { file } = await submitted;
  assert.equal(file.content_rating, 'sketchy');
  const sketchy = badge.locator('[aria-label="Rate Sketchy"][aria-pressed="true"]:not(.atlas-static-rating-draft)');
  await assertFill(sketchy, 'rgb(161, 92, 7)');
  await page.mouse.move(310, 25);
  await assertFill(badge.locator('[data-reaction="love"][aria-pressed="true"]'), 'rgb(153, 27, 27)');
  await downloaded;

  await modal.evaluate(element => {
    element.dataset.opacityTransitions = '0';
    element.addEventListener('transitionend', event => {
      if (event.target === element && event.propertyName === 'opacity') {
        element.dataset.opacityTransitions = String(Number(element.dataset.opacityTransitions) + 1);
      }
    });
  });
  await settingsButton.click();
  await dialog.waitFor();
  await page.locator('dialog[data-opacity-transitions="1"]').waitFor();
  assert.ok((await dialog.boundingBox()).width > (await badge.boundingBox()).width);
  assert.equal(await badge.getByRole('button', { name: /open in atlas|delete/i }).count(), 0);
  await openInAtlas.waitFor();
  await deleteFromAtlas.waitFor();
  await atlas.screenshot(page, 'widget-settings.png');
  await dialog.getByRole('button', { name: 'After download queues' }).click();
  await dialog.locator('button[aria-pressed="true"]').filter({ hasText: 'After download queues' }).waitFor();
  await dialog.getByRole('button', { name: 'Done' }).click();
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(await modal.getAttribute('data-opacity-transitions'), '2');
  assert.equal(await settingsButton.evaluate(button => button === button.getRootNode().activeElement), true);

  await badge.getByRole('button', { name: 'Rate NSFW' }).click();
  await page.mouse.move(310, 25);
  await assertFill(badge.locator('[aria-label="Rate NSFW"][aria-pressed="true"]'), 'rgb(153, 27, 27)');
  assert.equal(file.content_rating, 'nsfw');
  await badge.getByRole('button', { name: 'Rate SFW' }).click();
  await page.mouse.move(310, 25);
  await assertFill(badge.locator('[aria-label="Rate SFW"][aria-pressed="true"]'), 'rgb(20, 124, 83)');
  assert.equal(file.content_rating, 'sfw');
  assert.equal(atlas.desktop.reactions().length, 1);
  assert.equal(atlas.desktop.log.filter(entry => entry.method === 'PATCH' && entry.path === `/v1/files/${file.id}/content-rating`).length, 2);
  assert.equal(page.isClosed(), false);
  if (settings.artifactDir) await badge.screenshot({ path: `${settings.artifactDir}/widget-saved.png` });

  const start = await badge.boundingBox();
  await badge.getByRole('button', { name: 'Move Atlas widget' }).press('Shift+ArrowRight');
  await page.setViewportSize({ width: 360, height: 650 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await settingsButton.click();
  await dialog.waitFor();
  assert.equal(await modal.evaluate(element => globalThis.getComputedStyle(element).transitionDuration), '0s');
  const phone = await dialog.boundingBox();
  assert.ok(phone.x >= 0 && phone.x + phone.width <= 360);
  await dialog.locator('button[aria-disabled="false"]').filter({ hasText: 'Reset position' }).waitFor();
  assert.ok(Math.abs((await badge.boundingBox()).x - start.x) > 5);
  await atlas.screenshot(page, 'widget-settings-narrow.png');
  if (settings.artifactDir) await dialog.screenshot({ path: `${settings.artifactDir}/cog-panel.png` });
  await dialog.getByRole('button', { name: 'Reset position' }).click();
  await dialog.locator('button[aria-disabled="true"]').filter({ hasText: 'Reset position' }).waitFor();
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  const end = await badge.boundingBox();
  assert.ok(Math.abs(end.x - start.x) < 1 && Math.abs(end.y - start.y) < 1);
  const placements = atlas.desktop.log.filter(entry => entry.path === '/v1/runtime-policy/widget-placement');
  assert.deepEqual(placements.at(-1).body, { site_domain: '127.0.0.1', placement: null });

  await settingsButton.click();
  await deleteFromAtlas.click();
  await dialog.getByRole('group', { name: 'File actions' }).waitFor({ state: 'hidden' });
  assert.equal(atlas.desktop.files.has(file.id), false);
  assert.equal(await dialog.getByRole('button', { name: 'Done' }).evaluate(button => button.getRootNode().activeElement === button), true);
  assert.deepEqual(atlas.desktop.unexpected, []);
});

async function assertFill(locator, expected) {
  await locator.waitFor();
  const fill = await locator.evaluate(async button => {
    const style = globalThis.getComputedStyle(button);
    // Resolve style before reading the transition list and wait for the final fill.
    const current = style.backgroundColor;
    const animations = button.getAnimations();
    if (!animations.length) return current;
    await Promise.allSettled(animations.map(animation => animation.finished));
    return style.backgroundColor;
  });
  assert.equal(fill, expected);
}
