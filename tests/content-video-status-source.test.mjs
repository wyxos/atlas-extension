import assert from 'node:assert/strict';
import test from 'node:test';

import { statusMatchItemForAsset } from '../src/content/asset-match-runtime.js';
import { createStatusCheckQueue } from '../src/content/status-checks.js';
import {
  createVideoNetworkSourceObserver,
  videoNetworkChangeEvent,
  withVideoStatusSource,
} from '../src/content/video-network-source.js';

const page = 'https://site.test/post/2';
const stream = 'https://cdn.test/clip/master.m3u8?tag=1';

function queueWith(assets, matches = {}) {
  const applied = [];
  const cleared = [];
  const requests = [];
  const queue = createStatusCheckQueue({
    applyAssetState: (source, state) => applied.push({ source, state }),
    applyOpenCounts: () => {},
    applyReferrerState: () => {},
    clearAssetState: (source) => cleared.push(source),
    clearReferrerState: () => {},
    delayMs: 0,
    fetchAssetStatuses: async (request) => {
      requests.push(request);
      return { assets, matches, referrers: {} };
    },
    fetchOpenCounts: async () => ({ counts: {} }),
    windowRef: globalThis,
  });
  return { applied, cleared, queue, requests };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 10));

test('a streamed video is found by its own URL, and the page URL is asked as a fallback', async () => {
  const { applied, queue, requests } = queueWith({
    [stream]: { reaction: 'love', file: { id: 7 } },
    [page]: { reaction: 'dislike', file: { id: 3 } },
  }, { 'asset:page-identity': { reaction: 'funny', file: { id: 4 } } });

  queue.queueAssetStatusCheck(stream, {
    fallbackSource: page,
    matchItem: { lookup_id: 'asset:page-identity', match_by: 'source', match_url: page },
  });
  await flush();

  assert.deepEqual(requests[0].assetUrls, [stream, page]);
  assert.deepEqual(applied, [{ source: stream, state: { reaction: 'love', file: { id: 7 } } }]);
});

test('a streamed video saved before network matching still shows its page-URL save', async () => {
  const { applied, cleared, queue } = queueWith({ [page]: { reaction: 'like', file: { id: 3 } } });

  queue.queueAssetStatusCheck(stream, { fallbackSource: page });
  await flush();

  assert.deepEqual(applied, [{ source: stream, state: { reaction: 'like', file: { id: 3 } } }]);
  assert.deepEqual(cleared, []);
});

test('a streamed video uses its resolved URL as its status key and match lookup', () => {
  const video = { tagName: 'VIDEO', currentSrc: 'blob:https://site.test/1', ownerDocument: { location: { href: page } } };
  const window = new globalThis.EventTarget();
  window.CustomEvent = globalThis.CustomEvent;
  window.addEventListener('atlas-extension-video-network-query', () => {
    window.dispatchEvent(new window.CustomEvent('atlas-extension-video-network-result', {
      detail: JSON.stringify({ blobUrl: video.currentSrc, source: { url: `${stream}#t=3`, kind: 'manifest' } }),
    }));
  });
  const previous = globalThis.window;
  globalThis.window = window;
  try {
    const asset = withVideoStatusSource({
      type: 'video', source: page, matchIdentity: { match_by: 'source', match_url: page },
    }, video);
    assert.equal(asset.statusSource, stream);
    assert.equal(asset.source, page);
    const other = statusMatchItemForAsset({ ...asset, statusSource: 'https://cdn.test/other.m3u8' }, 'asset');
    assert.notEqual(statusMatchItemForAsset(asset, 'asset').lookup_id, other.lookup_id);
  } finally {
    globalThis.window = previous;
  }
});

test('the page announces a stream once when its source becomes known', async () => {
  class Response {
    constructor(url, body) { Object.assign(this, { url, body, ok: true }); }
    async text() { return this.body; }
    async arrayBuffer() { return this.body; }
  }
  class SourceBuffer { appendBuffer() {} }
  class MediaSource { addSourceBuffer() { return new SourceBuffer(); } }
  const window = Object.assign(new globalThis.EventTarget(), {
    CustomEvent: globalThis.CustomEvent, Response, SourceBuffer, MediaSource,
    URL: { createObjectURL: () => 'blob:https://site.test/stream' },
  });
  const announced = [];
  window.addEventListener(videoNetworkChangeEvent, (event) => announced.push(event.detail));
  createVideoNetworkSourceObserver(window);

  await new window.Response('https://cdn.test/clip/master.m3u8', '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=100\nvideo.m3u8').text();
  await new window.Response('https://cdn.test/clip/video.m3u8', '#EXTM3U\n#EXTINF:3,\na.m4s\n#EXTINF:3,\nb.m4s').text();
  const media = new window.MediaSource();
  const url = window.URL.createObjectURL(media);
  const buffer = media.addSourceBuffer('video/mp4');
  assert.deepEqual(announced, []);
  for (const part of ['a.m4s', 'b.m4s']) {
    buffer.appendBuffer(new Uint8Array(await new window.Response(`https://cdn.test/clip/${part}`, new ArrayBuffer(8)).arrayBuffer()));
  }
  assert.deepEqual(announced, [url]);
});
