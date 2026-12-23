import assert from 'node:assert/strict';
import test from 'node:test';
import { e2eSettings, launchAtlas } from './harness/atlas.mjs';

test('a website video download choice saves to Desktop, follows it, and goes with reactions', { timeout: 90_000 }, async (t) => {
  const settings = e2eSettings();
  if (settings.desktopUrl) return t.skip('This fixture changes the setting inside the isolated Desktop mock.');
  const atlas = await launchAtlas({ name: 'video-download-setting', settings });
  t.after(() => atlas.close());
  await atlas.pair();

  const page = await atlas.context.newPage();
  await page.goto(atlas.fixtures.url('/media.html'));
  const badge = page.locator('[data-atlas-asset-badge="true"][data-atlas-asset-source$="/clip.webm"]');
  await badge.waitFor({ timeout: 10_000 });
  const dialog = page.getByRole('dialog', { name: 'Widget options' });
  await badge.getByRole('button', { name: 'Widget options' }).click();
  await dialog.waitFor();
  const group = dialog.locator('.atlas-widget-video-download');
  const row = group.getByRole('button', { name: 'Video download' });
  const current = row.locator('.atlas-widget-option-current');
  const settled = value => group.locator(`input[value="${value}"]:checked:not([aria-disabled])`).waitFor({ state: 'attached' });
  assert.equal(await current.textContent(), 'Automatic');
  await row.click();
  await group.getByRole('radio', { name: 'Direct file' }).check();
  await settled('direct');
  const saves = () => atlas.desktop.log.filter(entry => entry.path === '/v1/runtime-policy/video-download').map(entry => entry.body);
  assert.deepEqual(saves().map(body => [body.site_domain, body.video_download]), [['127.0.0.1', 'direct']]);
  await atlas.screenshot(page, 'video-download.png');

  // A change made in Desktop reaches the open dialog without a reload.
  atlas.desktop.setVideoDownload('127.0.0.1', 'yt_dlp_page');
  await settled('yt_dlp_page');
  assert.equal(saves().length, 1);
  await page.setViewportSize({ width: 360, height: 650 });
  await dialog.waitFor();
  const box = await dialog.boundingBox();
  assert.ok(box.x >= 0 && box.x + box.width <= 360);
  await atlas.screenshot(page, 'video-download-narrow.png');
  await page.setViewportSize({ width: 1280, height: 800 });
  await dialog.getByRole('button', { name: 'Close widget options' }).click();

  const react = async () => {
    const reaction = atlas.desktop.nextReaction();
    await badge.getByRole('button', { name: 'Like', exact: true }).click();
    return (await reaction).body;
  };
  const body = await react();
  assert.equal(body.metadata.asset_type, 'video');
  assert.equal(body.metadata.video_download, 'yt_dlp_page');
  assert.deepEqual(atlas.desktop.unexpected, []);
});
