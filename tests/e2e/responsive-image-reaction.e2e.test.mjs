import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import test from 'node:test';
import { e2eSettings, launchAtlas } from './harness/atlas.mjs';

test('a lightbox reaction waits for the highest image policy and downloads the selected bytes', { timeout: 45_000 }, async t => {
  const settings = e2eSettings();
  if (settings.desktopUrl) return t.skip('This fixture delays browser resolution in the isolated Desktop mock.');
  const policyRequested = Promise.withResolvers();
  const lightboxPolicy = Promise.withResolvers();
  const atlas = await launchAtlas({
    name: 'responsive-image-reaction', settings,
    desktopMockOptions: { async resolveBrowserPage({ url }) {
      if (!url.endsWith('#lightbox')) return null;
      policyRequested.resolve();
      return lightboxPolicy.promise;
    } },
  });
  t.after(async () => {
    lightboxPolicy.resolve();
    await atlas.close();
  });
  await atlas.pair();

  const page = await atlas.context.newPage();
  const small = atlas.fixtures.url('/media/poster.png');
  const large = atlas.fixtures.url('/media/test-pattern.png');
  await page.goto(atlas.fixtures.url('/pages/pattern-detail.html'));
  await page.evaluate(({ small, large }) => {
    const image = document.querySelector('img');
    image.width = 280;
    image.src = small;
    image.srcset = `${small} 320w, ${large} 480w`;
    image.sizes = '160px';
    globalThis.location.hash = 'lightbox';
  }, { small, large });
  await policyRequested.promise;
  const badge = page.locator('[data-atlas-asset-badge="true"]');
  assert.equal(await badge.getAttribute('data-atlas-asset-source'), small);
  await badge.getByRole('button', { name: 'Rate Sketchy' }).click();

  const reaction = atlas.desktop.nextReaction();
  const download = atlas.desktop.nextDownload();
  await badge.getByRole('button', { name: 'Favorite' }).click();
  lightboxPolicy.resolve({ imageSource: 'srcset-highest' });

  const accepted = await reaction;
  assert.equal(accepted.body.asset_url, large);
  assert.equal(accepted.body.content_rating, 'sketchy');
  const downloaded = await fs.readFile((await download).stored.path);
  const expected = await fs.readFile(new URL('./fixtures/media/test-pattern.png', import.meta.url));
  assert.deepEqual(downloaded, expected);
  assert.equal(atlas.desktop.reactions().length, 1);
});
