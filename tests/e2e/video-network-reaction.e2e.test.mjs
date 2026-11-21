import assert from 'node:assert/strict';
import test from 'node:test';
import { e2eSettings, launchAtlas } from './harness/atlas.mjs';

test('reacting to a video on a listing sends its network source after a second video loads', { timeout: 90_000 }, async (t) => {
  const settings = e2eSettings();
  if (settings.desktopUrl) return t.skip('This test checks requests against an isolated Desktop mock.');
  const atlas = await launchAtlas({ name: 'video-network-reaction', settings });
  t.after(() => atlas.close());
  await atlas.pair();

  const page = await atlas.context.newPage();
  const listing = atlas.fixtures.url('/video-listing');
  await page.route(listing, route => route.fulfill({ contentType: 'text/html', body: `
    <style>body{display:flex;gap:40px;margin:30px} video{width:300px;height:180px;background:#111}</style>
    <video id="selected" muted preload="metadata"></video><video id="other" muted preload="metadata"></video>
    <script>
      (async () => {
        const first = await fetch('/media/clip.webm');
        document.querySelector('#selected').src = URL.createObjectURL(await first.blob());
        const second = await fetch('/media/bars.webm');
        document.querySelector('#other').src = URL.createObjectURL(await second.blob());
      })();
    </script>` }));
  await page.goto(listing);
  await page.waitForFunction(() => [...document.querySelectorAll('video')].every(video => video.readyState >= 1));
  const badges = page.locator('[data-atlas-asset-badge="true"]');
  await badges.nth(1).waitFor();
  const boxes = await Promise.all([badges.nth(0).boundingBox(), badges.nth(1).boundingBox()]);
  const first = badges.nth(boxes[0].x < boxes[1].x ? 0 : 1);
  const second = badges.nth(boxes[0].x < boxes[1].x ? 1 : 0);
  const submitted = atlas.desktop.nextReaction();
  await first.getByRole('button', { name: 'Favorite' }).click();
  const { body } = await submitted;
  assert.equal(body.asset_url, atlas.fixtures.url('/media/clip.webm'));
  assert.equal(body.referrer_url, listing);
  assert.equal(body.metadata.network_media_kind, 'direct');
  await first.locator('[data-reaction="love"][aria-pressed="true"]').waitFor();
  assert.equal(await second.getByRole('button', { name: 'Favorite' }).getAttribute('aria-pressed'), 'false');
});
