import assert from 'node:assert/strict';
import test from 'node:test';

import { closeTabModes } from '../src/shared/close-tab-preferences.js';
import {
  armCloseTabForReaction,
  flippedCloseTabMode,
  queuedAssetUrlsFromReactionPayload,
} from '../src/content/close-tab-reactions.js';

test('extracts only queued download asset urls from single and batch reactions', () => {
  assert.deepEqual(queuedAssetUrlsFromReactionPayload({
    asset_url: 'https://cdn.example.test/original.jpg',
    download: { requested: true },
    file: { url: 'https://cdn.example.test/canonical.jpg' },
  }), ['https://cdn.example.test/canonical.jpg']);

  assert.deepEqual(queuedAssetUrlsFromReactionPayload({
    items: [
      {
        asset_url: 'https://cdn.example.test/file-1.jpg',
        download: { requested: true },
      },
      {
        asset_url: 'https://cdn.example.test/file-2.jpg',
        download: { requested: false },
        file: { url: 'https://cdn.example.test/canonical-2.jpg' },
      },
      {
        download: { requested: true },
      },
    ],
  }), ['https://cdn.example.test/file-1.jpg']);
});

test('recognizes Desktop queued download responses while retaining Web compatibility', () => {
  assert.deepEqual(queuedAssetUrlsFromReactionPayload({
    asset_url: 'https://cdn.example.test/desktop-video.mp4',
    download: { file_id: 42, status: 'queued' },
    file: { url: 'https://cdn.example.test/desktop-video.mp4' },
  }), ['https://cdn.example.test/desktop-video.mp4']);

  assert.deepEqual(queuedAssetUrlsFromReactionPayload({
    items: [
      {
        asset_url: 'https://cdn.example.test/desktop-queued.jpg',
        download: { status: 'queued' },
      },
      {
        asset_url: 'https://cdn.example.test/desktop-skipped.jpg',
        download: { status: null },
      },
      {
        asset_url: 'https://cdn.example.test/web-queued.jpg',
        download: { requested: true },
      },
    ],
  }), [
    'https://cdn.example.test/desktop-queued.jpg',
    'https://cdn.example.test/web-queued.jpg',
  ]);
});

test('arms close intents using the page site domain and configured mode', async () => {
  const intents = [];

  await armCloseTabForReaction({
    asset_url: 'https://cdn.example.test/video.mp4',
    download: { requested: true },
    file: { url: 'https://cdn.example.test/video.mp4' },
  }, {
    async loadModeForSiteDomain(siteDomain) {
      assert.equal(siteDomain, 'x.com');

      return closeTabModes.afterQueue;
    },
    locationContext: {
      href: 'https://www.x.com/user/status/123',
    },
    sendIntent(intent) {
      intents.push(intent);
      return { closed: true };
    },
  });

  assert.deepEqual(intents, [{
    assetUrls: ['https://cdn.example.test/video.mp4'],
    mode: closeTabModes.afterQueue,
    siteDomain: 'x.com',
  }]);
});

test('closes without waiting when every reacted file is already downloaded', async () => {
  const downloaded = {
    asset_url: 'https://cdn.example.test/downloaded.jpg',
    download: { requested: false, status: 'completed', downloaded_at: '2026-12-24T08:00:00Z' },
  };

  for (const mode of [closeTabModes.afterQueue, closeTabModes.onComplete]) {
    for (const payload of [downloaded, { items: [downloaded] }]) {
      const intents = [];
      await armCloseTabForReaction(payload, {
        loadModeForSiteDomain: async () => mode,
        locationContext: { href: 'https://example.test/post/1' },
        reactionType: 'love',
        sendIntent: (intent) => { intents.push(intent); },
      });

      assert.deepEqual(intents, [{
        assetUrls: ['https://cdn.example.test/downloaded.jpg'],
        mode,
        siteDomain: 'example.test',
        waitForDownloads: false,
      }]);
    }
  }
});

test('a gallery with downloaded and queued files waits only for the queued ones', async () => {
  const intents = [];
  await armCloseTabForReaction({
    items: [
      { asset_url: 'https://cdn.example.test/downloaded.jpg', download: { requested: false, status: 'completed' } },
      { asset_url: 'https://cdn.example.test/queued.jpg', download: { requested: true, status: 'queued' } },
    ],
  }, {
    loadModeForSiteDomain: async () => closeTabModes.onComplete,
    locationContext: { href: 'https://example.test/post/1' },
    reactionType: 'love',
    sendIntent: (intent) => { intents.push(intent); },
  });

  assert.deepEqual(intents, [{
    assetUrls: ['https://cdn.example.test/queued.jpg'],
    mode: closeTabModes.onComplete,
    siteDomain: 'example.test',
  }]);
});

test('does not arm close intents when mode is off or the file is neither queued nor downloaded', async () => {
  const intents = [];

  await armCloseTabForReaction({
    asset_url: 'https://cdn.example.test/video.mp4',
    download: { requested: false },
  }, {
    async loadModeForSiteDomain() {
      return closeTabModes.onComplete;
    },
    locationContext: {
      href: 'https://www.youtube.com/watch?v=1',
    },
    sendIntent(intent) {
      intents.push(intent);
    },
  });

  await armCloseTabForReaction({
    asset_url: 'https://cdn.example.test/video.mp4',
    download: { requested: true },
  }, {
    async loadModeForSiteDomain() {
      return closeTabModes.off;
    },
    locationContext: {
      href: 'https://www.youtube.com/watch?v=1',
    },
    sendIntent(intent) {
      intents.push(intent);
    },
  });

  assert.deepEqual(intents, []);
});

test('arms blacklist close intents without queued downloads', async () => {
  const intents = [];

  await armCloseTabForReaction({
    blacklisted_at: '2026-07-07T08:00:00Z',
    download: { requested: false },
    file: { url: 'https://cdn.example.test/video.mp4' },
  }, {
    async loadModeForSiteDomain() {
      return closeTabModes.onComplete;
    },
    locationContext: {
      href: 'https://www.x.com/user/status/123',
    },
    reactionType: 'blacklist',
    sendIntent(intent) {
      intents.push(intent);
    },
  });

  assert.deepEqual(intents, [{
    assetUrls: ['https://cdn.example.test/video.mp4'],
    mode: closeTabModes.onComplete,
    siteDomain: 'x.com',
    waitForDownloads: false,
  }]);
});

test('does not close the tab when another reaction arrives during close preference lookup', async () => {
  let waiting = false;
  const result = await armCloseTabForReaction({
    asset_url: 'https://cdn.example.test/video.mp4',
    download: { requested: true },
  }, {
    canAutoClose: () => !waiting,
    locationContext: { href: 'https://example.test/post' },
    async loadModeForSiteDomain() {
      waiting = true;
      return closeTabModes.afterQueue;
    },
    sendIntent() { assert.fail('Another reaction still needs the tab'); },
  });
  assert.equal(result, null);
});

test('a flipped reaction keeps the tab open on a site that closes it', async () => {
  const intents = [];

  for (const reactionType of ['love', 'blacklist']) {
    const result = await armCloseTabForReaction({
      asset_url: 'https://cdn.example.test/image.jpg',
      download: { requested: true },
    }, {
      flipCloseTab: true,
      async loadModeForSiteDomain() {
        return closeTabModes.afterQueue;
      },
      locationContext: {
        href: 'https://www.example.test/post/1',
      },
      reactionType,
      sendIntent(intent) {
        intents.push(intent);
      },
    });

    assert.equal(result, null);
  }

  assert.deepEqual(intents, []);
});

test('a flipped reaction closes the tab after queueing on a site set to Off', async () => {
  const intents = [];
  const result = await armCloseTabForReaction({
    asset_url: 'https://cdn.example.test/image.jpg',
    download: { requested: true },
  }, {
    flipCloseTab: true,
    async loadModeForSiteDomain() {
      return closeTabModes.off;
    },
    locationContext: { href: 'https://www.example.test/post/1' },
    reactionType: 'love',
    sendIntent(intent) {
      intents.push(intent);
      return { closed: true };
    },
  });

  assert.deepEqual(intents, [{
    assetUrls: ['https://cdn.example.test/image.jpg'],
    mode: closeTabModes.afterQueue,
    siteDomain: 'example.test',
  }]);
  assert.equal(result.closeResult.closed, true);
});

test('a flipped reaction still closes nothing when the file is neither queued nor downloaded on a site set to Off', async () => {
  const result = await armCloseTabForReaction({
    asset_url: 'https://cdn.example.test/image.jpg',
    download: { requested: false },
  }, {
    flipCloseTab: true,
    async loadModeForSiteDomain() {
      return closeTabModes.off;
    },
    locationContext: { href: 'https://www.example.test/post/1' },
    reactionType: 'love',
    sendIntent() { assert.fail('Nothing was queued or downloaded'); },
  });

  assert.equal(result, null);
});

test('flipping turns every closing mode off and Off into after queue', () => {
  assert.equal(flippedCloseTabMode(closeTabModes.off), closeTabModes.afterQueue);
  assert.equal(flippedCloseTabMode(closeTabModes.afterQueue), closeTabModes.off);
  assert.equal(flippedCloseTabMode(closeTabModes.onComplete), closeTabModes.off);
});

test('a Save closes the tab like a positive reaction once its download queues', async () => {
  const intents = [];
  const options = {
    loadModeForSiteDomain: async () => closeTabModes.afterQueue,
    locationContext: { href: 'https://example.test/post/1' },
    reactionType: 'save',
    sendIntent: async (intent) => {
      intents.push(intent);
      return { ok: true };
    },
  };

  await armCloseTabForReaction({
    asset_url: 'https://cdn.example.test/saved.jpg',
    download: { requested: true, status: 'queued' },
    reaction: null,
  }, options);
  await armCloseTabForReaction({
    asset_url: 'https://cdn.example.test/already-saved.jpg',
    download: { requested: false, status: null },
    reaction: null,
  }, options);

  assert.equal(intents.length, 1);
  assert.deepEqual(intents[0].assetUrls, ['https://cdn.example.test/saved.jpg']);
  assert.equal(intents[0].waitForDownloads, undefined);
});
