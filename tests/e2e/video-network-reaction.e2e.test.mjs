import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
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

test('a streamed video saved on one page shows its saved state on another page', { timeout: 90_000 }, async (t) => {
  const settings = e2eSettings();
  if (settings.desktopUrl) return t.skip('This test checks requests against an isolated Desktop mock.');
  const atlas = await launchAtlas({ name: 'video-network-status', settings });
  t.after(() => atlas.close());
  await atlas.pair();

  const listing = (path, clips) => {
    const url = atlas.fixtures.url(path);
    return [url, route => route.fulfill({ contentType: 'text/html', body: `
      <style>body{display:flex;gap:40px;margin:30px} video{width:300px;height:180px;background:#111}</style>
      ${clips.map(clip => `<video data-clip="${clip}" muted preload="metadata"></video>`).join('')}
      <script>
        (async () => {
          for (const video of document.querySelectorAll('video')) {
            const response = await fetch('/media/' + video.dataset.clip);
            video.src = URL.createObjectURL(await response.blob());
          }
        })();
      </script>` })];
  };
  const page = await atlas.context.newPage();
  const [original, originalRoute] = listing('/video-original', ['clip.webm']);
  const [quote, quoteRoute] = listing('/video-quote', ['bars.webm', 'clip.webm']);
  await page.route(original, originalRoute);
  await page.route(quote, quoteRoute);
  const loaded = () => page.waitForFunction(() => [...document.querySelectorAll('video')].every(video => video.readyState >= 1));

  await page.goto(original);
  await loaded();
  const submitted = atlas.desktop.nextReaction();
  await page.locator('[data-atlas-asset-badge="true"]').first().getByRole('button', { name: 'Favorite' }).click();
  assert.equal((await submitted).body.asset_url, atlas.fixtures.url('/media/clip.webm'));

  await page.goto(quote);
  await loaded();
  const badges = page.locator('[data-atlas-asset-badge="true"]');
  await badges.nth(1).waitFor();
  const boxes = await Promise.all([badges.nth(0).boundingBox(), badges.nth(1).boundingBox()]);
  const [bars, clip] = boxes[0].x < boxes[1].x ? [badges.nth(0), badges.nth(1)] : [badges.nth(1), badges.nth(0)];
  await clip.locator('[data-reaction="love"][aria-pressed="true"]').waitFor();
  assert.equal(await bars.getByRole('button', { name: 'Favorite' }).getAttribute('aria-pressed'), 'false');
});

test('reacting to a video its player downloads in ranges and repackages sends the original file', { timeout: 90_000 }, async (t) => {
  const settings = e2eSettings();
  if (settings.desktopUrl) return t.skip('This test checks requests against an isolated Desktop mock.');
  const atlas = await launchAtlas({ name: 'video-ranges-reaction', settings });
  t.after(() => atlas.close());
  await atlas.pair();

  // The page receives the repackaged tracks inline, like the output of a
  // player's own demuxer. Only the original files are requested.
  const track = async name => (await fs.readFile(new URL(`./fixtures/media/${name}.mp4`, import.meta.url))).toString('base64');
  const clips = await Promise.all([1, 2].map(async id => ({
    url: `/media/whole-${id}.mp4`, tracks: [await track(`whole-${id}.v`), await track(`whole-${id}.a`)],
  })));
  const page = await atlas.context.newPage();
  const listing = atlas.fixtures.url('/video-ranges');
  await page.route(listing, route => route.fulfill({ contentType: 'text/html', body: `
    <style>body{display:flex;gap:40px;margin:30px} video{width:300px;height:180px;background:#111}</style>
    <video muted></video><video muted></video>
    <script>
      const clips = ${JSON.stringify(clips)};
      const types = ['video/mp4; codecs="vp09.00.10.08"', 'audio/mp4; codecs="opus"'];
      const once = (target, name) => new Promise(resolve => target.addEventListener(name, resolve, { once: true }));
      async function download(url) {
        for (let start = 0, size = 30000, got = size; got === size; start += size) {
          const response = await fetch(url, { headers: { Range: 'bytes=' + start + '-' + (start + size - 1) } });
          const reader = response.body.getReader();
          got = 0;
          for (let part = await reader.read(); !part.done; part = await reader.read()) got += part.value.length;
        }
      }
      (async () => {
        // Both files arrive before either video plays.
        for (const clip of clips) await download(clip.url);
        for (const [index, video] of document.querySelectorAll('video').entries()) {
          const source = new MediaSource();
          video.src = URL.createObjectURL(source);
          await once(source, 'sourceopen');
          const buffers = types.map(type => source.addSourceBuffer(type));
          for (const [track, buffer] of buffers.entries()) {
            buffer.appendBuffer(Uint8Array.from(atob(clips[index].tracks[track]), value => value.charCodeAt(0)));
            await once(buffer, 'updateend');
          }
          source.endOfStream();
        }
        document.body.dataset.ready = 'true';
      })();
    </script>` }));
  await page.goto(listing);
  await page.locator('body[data-ready="true"]').waitFor();
  await page.waitForFunction(() => [...document.querySelectorAll('video')].every(video => video.readyState >= 2));
  const badges = page.locator('[data-atlas-asset-badge="true"]');
  await badges.nth(1).waitFor();
  const boxes = await Promise.all([badges.nth(0).boundingBox(), badges.nth(1).boundingBox()]);
  const first = badges.nth(boxes[0].x < boxes[1].x ? 0 : 1);
  const submitted = atlas.desktop.nextReaction();
  await first.getByRole('button', { name: 'Favorite' }).click();
  const { body } = await submitted;
  assert.equal(body.asset_url, atlas.fixtures.url('/media/whole-1.mp4'));
  assert.equal(body.referrer_url, listing);
  assert.equal(body.metadata.network_media_kind, 'direct');
  await first.locator('[data-reaction="love"][aria-pressed="true"]').waitFor();
});
