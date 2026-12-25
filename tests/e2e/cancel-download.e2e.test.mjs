import assert from 'node:assert/strict';
import test from 'node:test';
import { e2eSettings, launchAtlas } from './harness/atlas.mjs';

test('Cancel on the widget stops a mistaken download and clears its reaction', { timeout: 90_000 }, async (t) => {
  const settings = e2eSettings();
  if (settings.desktopUrl) return t.skip('This fixture controls download timing on the isolated Desktop mock.');
  const atlas = await launchAtlas({ name: 'cancel-download', settings, desktopMockOptions: { downloadDelayMs: 4000 } });
  t.after(() => atlas.close());
  await atlas.pair();

  const page = await atlas.context.newPage();
  await page.goto(atlas.fixtures.url('/pages/pattern-detail.html'));
  await page.addStyleTag({ content: 'body { margin: 30px; } img { display: block; width: 215px; height: auto; }' });
  const badge = page.locator('[data-atlas-asset-badge="true"]');
  const cancel = badge.getByRole('button', { name: 'Cancel download' });
  const progress = badge.locator('.atlas-static-progress-text');
  await badge.waitFor();
  assert.equal(await cancel.count(), 0);

  const submitted = atlas.desktop.nextReaction();
  await badge.getByRole('button', { name: 'Favorite' }).click();
  const { file } = await submitted;
  await progress.filter({ hasText: 'downloading' }).waitFor();
  if (settings.artifactDir) await badge.screenshot({ path: `${settings.artifactDir}/cancel-running.png` });
  await cancel.click();
  await progress.filter({ hasText: 'Download canceled' }).waitFor();
  await cancel.waitFor({ state: 'detached' });
  assert.equal(await badge.locator('[data-reaction][aria-pressed="true"]').count(), 0);
  assert.equal(file.reaction, null);
  assert.equal(file.download.status, 'canceled');
  if (settings.artifactDir) await badge.screenshot({ path: `${settings.artifactDir}/cancel-done.png` });

  // The next reaction downloads as usual, without the reaction update dialog.
  const again = atlas.desktop.nextReaction();
  await badge.getByRole('button', { name: 'Like', exact: true }).click();
  assert.equal((await again).file.reaction, 'like');
  await cancel.waitFor();
  assert.deepEqual(atlas.desktop.unexpected, []);
});
