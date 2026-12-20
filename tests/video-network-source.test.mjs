import assert from 'node:assert/strict';
import test from 'node:test';
import { createVideoNetworkSourceObserver, readVideoNetworkSource } from '../src/content/video-network-source.js';
import { createRequestSessionCapture } from '../src/background/request-session-capture.js';
import { withReactionNetworkSource } from '../src/background/reaction-network-source.js';
import { postAssetReaction } from '../src/background/desktop-api.js';

const page = 'https://site.test/feed';
const scope = { tabId: 1, frameId: 0, documentId: 'feed' };

function fixture() {
  let nextId = 0;
  class Response {
    constructor(url, body) { Object.assign(this, { url, body, ok: true }); }
    async blob() { return this.body; }
    async text() { return this.body; }
    async arrayBuffer() { return this.body; }
  }
  class SourceBuffer { appendBuffer() {} }
  class MediaSource { addSourceBuffer() { return new SourceBuffer(); } }
  const window = Object.assign(new globalThis.EventTarget(), {
    CustomEvent: globalThis.CustomEvent, Response, SourceBuffer, MediaSource,
    URL: { createObjectURL: () => `blob:https://site.test/${nextId++}` },
  });
  createVideoNetworkSourceObserver(window);
  return window;
}

function match(capture, candidate, context = scope) {
  return withReactionNetworkSource({ referrerUrl: page, asset: {
    type: 'video', source: page, networkMediaCandidate: candidate,
    matchIdentity: { match_by: 'source', match_url: page },
  } }, capture, context).asset;
}

function observe(capture, url) {
  capture.observe({ ...scope, method: 'GET', requestId: url, url, type: 'xmlhttprequest' });
  capture.complete({ requestId: url, statusCode: 200 });
}

test('a reaction uses its own downloaded Blob even when another video loaded later in the same frame', async () => {
  const window = fixture();
  const capture = createRequestSessionCapture();
  const videos = [];
  for (const id of ['selected', 'other']) {
    const url = `https://cdn.test/${id}.mp4?signature=synthetic`;
    const blob = await new window.Response(url, { type: 'video/mp4' }).blob();
    videos.push({ tagName: 'VIDEO', currentSrc: window.URL.createObjectURL(blob) });
    observe(capture, url);
  }
  const candidate = readVideoNetworkSource(videos[0], window);
  const asset = match(capture, candidate);
  const request = postAssetReaction({ asset, reactionType: 'like', referrerUrl: page,
    transport: { reaction: (_credentials, body) => body } });
  assert.equal(request.asset_url, 'https://cdn.test/selected.mp4?signature=synthetic');
  assert.equal(request.referrer_url, page);
  assert.equal(request.metadata.network_media_kind, 'direct');
  assert.equal(request.match_identity.match_by, 'source');
  assert.equal(request.match_identity.match_url, request.asset_url);
  assert.equal(match(capture, candidate, { ...scope, documentId: 'another' }).source, page);
  assert.equal(match(capture, { url: 'https://cdn.test/unobserved.mp4', kind: 'direct' }).source, page);
});

test('a MediaSource uses the manifest linked to its own appended bytes', async () => {
  const window = fixture();
  const streams = [];
  for (const id of ['selected', 'other']) {
    const url = `https://cdn.test/${id}/master.m3u8`;
    await new window.Response(url, '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=100\nvideo.m3u8').text();
    await new window.Response(new URL('video.m3u8', url).href, '#EXTM3U\n#EXTINF:3,\nchunk.m4s').text();
    const media = new window.MediaSource();
    const video = { tagName: 'VIDEO', currentSrc: window.URL.createObjectURL(media) };
    const buffer = media.addSourceBuffer('video/mp4');
    const bytes = await new window.Response(new URL('chunk.m4s', url).href, new ArrayBuffer(8)).arrayBuffer();
    buffer.appendBuffer(new Uint8Array(bytes));
    streams.push({ video, buffer, url });
  }
  assert.deepEqual(readVideoNetworkSource(streams[0].video, window), { url: streams[0].url, kind: 'manifest' });
  assert.deepEqual(readVideoNetworkSource(streams[1].video, window), { url: streams[1].url, kind: 'manifest' });
  streams[0].buffer.appendBuffer(new ArrayBuffer(16));
  assert.equal(readVideoNetworkSource(streams[0].video, window), undefined);
});

async function repackagedStream(window, id, { segments = 1 } = {}) {
  const url = `https://cdn.test/${id}/master.m3u8`;
  const parts = Array.from({ length: segments }, (_, index) => `#EXTINF:3,\nchunk${index}.ts`).join('\n');
  await new window.Response(url, '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=100\nindex.m3u8').text();
  await new window.Response(new URL('index.m3u8', url).href, `#EXTM3U\n${parts}`).text();
  await new window.Response(new URL('chunk0.ts', url).href, new ArrayBuffer(8)).arrayBuffer();
  return { url, ...openStream(window) };
}

function openStream(window) {
  const media = new window.MediaSource();
  const video = { tagName: 'VIDEO', currentSrc: window.URL.createObjectURL(media) };
  const buffer = media.addSourceBuffer('video/mp4');
  buffer.appendBuffer(new ArrayBuffer(16));
  return { video, buffer };
}

test('a repackaged stream uses the only master playlist on the page, including for long videos', async () => {
  const window = fixture();
  const { url, video } = await repackagedStream(window, 'selected', { segments: 2000 });
  assert.deepEqual(readVideoNetworkSource(video, window), { url, kind: 'manifest' });
});

test('a repackaged stream stays unmatched when another playlist or stream could be its source', async () => {
  const twoPlaylists = fixture();
  const first = await repackagedStream(twoPlaylists, 'selected');
  await new twoPlaylists.Response('https://cdn.test/other/master.m3u8', '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=100\nindex.m3u8').text();
  assert.equal(readVideoNetworkSource(first.video, twoPlaylists), undefined);

  const twoStreams = fixture();
  const second = await repackagedStream(twoStreams, 'selected');
  const unrelated = openStream(twoStreams);
  assert.equal(readVideoNetworkSource(second.video, twoStreams), undefined);
  assert.equal(readVideoNetworkSource(unrelated.video, twoStreams), undefined);

  const otherDownload = fixture();
  const third = await repackagedStream(otherDownload, 'selected');
  third.buffer.appendBuffer(await new otherDownload.Response('https://cdn.test/other.mp4', new ArrayBuffer(8)).arrayBuffer());
  assert.equal(readVideoNetworkSource(third.video, otherDownload), undefined);
});
