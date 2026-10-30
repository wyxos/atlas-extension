import assert from 'node:assert/strict';
import test from 'node:test';

import {
  acknowledgeGallerySegmentViaBackground,
  deleteAtlasFileViaBackground,
  armDownloadCloseIntentViaBackground,
  fetchAssetStatusesViaBackground,
  fetchOpenReferrerCountsViaBackground,
  openAtlasFileViaBackground,
  openReferrerInTabViaBackground,
  postAssetReactionBatchViaBackground,
  postAssetReactionViaBackground,
  sendBackgroundRequest,
  updateBatchProviderPreferenceViaBackground,
  updateCloseTabModeViaBackground,
} from '../src/content/background-api.js';

test('requests asset statuses through the background worker', async () => {
  const messages = [];
  const payload = await fetchAssetStatusesViaBackground({
    assetUrls: ['https://cdn.example.test/art.jpg'],
    referrerUrls: ['https://www.example.test/post/123'],
    runtime: {
      sendMessage(message, callback) {
        messages.push(message);
        callback({
          ok: true,
          payload: {
            assets: {
              'https://cdn.example.test/art.jpg': {
                reaction: { type: 'like' },
              },
            },
          },
        });
      },
    },
  });

  assert.deepEqual(messages, [{
    assetUrls: ['https://cdn.example.test/art.jpg'],
    referrerUrls: ['https://www.example.test/post/123'],
    type: 'atlas-extension.asset-statuses',
  }]);
  assert.equal(payload.assets['https://cdn.example.test/art.jpg'].reaction.type, 'like');
});

test('posts asset reactions through the background worker', async () => {
  const messages = [];
  const payload = await postAssetReactionViaBackground({
    asset: {
      source: 'https://cdn.example.test/video.mp4',
      type: 'video',
    },
    downloadAction: 'skip',
    reactionType: 'love',
    referrerUrl: 'https://www.example.test/post/123',
    runtime: {
      sendMessage(message, callback) {
        messages.push(message);
        callback({
          ok: true,
          payload: {
            reaction: { type: 'love' },
          },
        });
      },
    },
    source: 'example.test',
  });

  assert.deepEqual(messages, [{
    asset: {
      source: 'https://cdn.example.test/video.mp4',
      type: 'video',
    },
    downloadAction: 'skip',
    reactionType: 'love',
    referrerUrl: 'https://www.example.test/post/123',
    source: 'example.test',
    type: 'atlas-extension.asset-reaction',
    requestId: messages[0].requestId,
  }]);
  assert.match(messages[0].requestId, /^[0-9a-f-]{36}$/);
  assert.equal(payload.reaction.type, 'love');
});

test('posts batch asset reactions through the background worker', async () => {
  const messages = [];
  const payload = await postAssetReactionBatchViaBackground({
    items: [
      {
        asset: {
          source: 'https://cdn.example.test/file-1.jpg',
          type: 'image',
        },
        referrerUrl: 'https://www.example.test/post/123?file=1',
        source: 'example.test',
      },
      {
        asset: {
          source: 'https://cdn.example.test/file-2.jpg',
          type: 'image',
        },
        referrerUrl: 'https://www.example.test/post/123?file=2',
        source: 'example.test',
      },
    ],
    downloadAction: 'force',
    reactionType: 'love',
    runtime: {
      sendMessage(message, callback) {
        messages.push(message);
        callback({
          ok: true,
          payload: {
            items: [
              { reaction: { type: 'love' } },
              { reaction: { type: 'love' } },
            ],
          },
        });
      },
    },
  });

  assert.deepEqual(messages, [{
    items: [
      {
        asset: {
          source: 'https://cdn.example.test/file-1.jpg',
          type: 'image',
        },
        referrerUrl: 'https://www.example.test/post/123?file=1',
        source: 'example.test',
      },
      {
        asset: {
          source: 'https://cdn.example.test/file-2.jpg',
          type: 'image',
        },
        referrerUrl: 'https://www.example.test/post/123?file=2',
        source: 'example.test',
      },
    ],
    downloadAction: 'force',
    reactionType: 'love',
    type: 'atlas-extension.asset-reaction-batch',
    requestId: messages[0].requestId,
  }]);
  assert.match(messages[0].requestId, /^[0-9a-f-]{36}$/);
  assert.equal(payload.items.length, 2);
});

test('forwards a stable batch chunk identity on retries and keeps different chunks separate', async () => {
  const messages = [];
  const runtime = { sendMessage(message, callback) {
    messages.push(message);
    callback({ ok: true, payload: { items: [] } });
  } };
  for (const idempotencyKey of ['operation:0', 'operation:0', 'operation:1']) {
    await postAssetReactionBatchViaBackground({ items: [], reactionType: 'like', idempotencyKey, runtime });
  }
  assert.deepEqual(messages.map((message) => message.idempotencyKey), ['operation:0', 'operation:0', 'operation:1']);
});

test('acknowledges accepted segments and carries a previous lost acknowledgement on the next chunk', async () => {
  const messages = [];
  const runtime = { sendMessage(message, callback) {
    messages.push(message);
    callback({ ok: true, payload: { acknowledged: true } });
  } };
  await acknowledgeGallerySegmentViaBackground({ idempotencyKey: 'gallery:0', runtime });
  await postAssetReactionBatchViaBackground({ idempotencyKey: 'gallery:1', acknowledgedIdempotencyKey: 'gallery:0', items: [], runtime });
  assert.deepEqual(messages[0], { type: 'atlas-extension.gallery-segment-acknowledged', idempotencyKey: 'gallery:0' });
  assert.equal(messages[1].idempotencyKey, 'gallery:1');
  assert.equal(messages[1].acknowledgedIdempotencyKey, 'gallery:0');
});

test('deletes Atlas files through the background worker', async () => {
  const messages = [];
  const payload = await deleteAtlasFileViaBackground({
    fileId: 123,
    runtime: {
      sendMessage(message, callback) {
        messages.push(message);
        callback({
          ok: true,
          payload: {
            deleted: true,
            file_id: 123,
          },
        });
      },
    },
  });

  assert.deepEqual(messages, [{
    fileId: 123,
    type: 'atlas-extension.file-delete',
  }]);
  assert.equal(payload.deleted, true);
});

test('opens downloaded files through the background-owned Desktop command', async () => {
  const messages = [];
  const payload = await openAtlasFileViaBackground({
    fileId: 123,
    runtime: {
      sendMessage(message, callback) {
        messages.push(message);
        callback({ ok: true, payload: { opened: true } });
      },
    },
  });

  assert.deepEqual(messages, [{
    fileId: 123,
    type: 'atlas-extension.desktop.open-file',
  }]);
  assert.equal(payload.opened, true);
});

test('background file opens retain activation intent in the worker message', async () => {
  const messages = [];
  await openAtlasFileViaBackground({ fileId: 123, activate: false, runtime: {
    sendMessage(message, callback) { messages.push(message); callback({ ok: true, payload: { opened: true } }); },
  } });
  assert.deepEqual(messages, [{ fileId: 123, activate: false, type: 'atlas-extension.desktop.open-file' }]);
});

test('requests open referrer counts through the background worker', async () => {
  const messages = [];
  const payload = await fetchOpenReferrerCountsViaBackground({
    referrerUrls: ['https://www.example.test/post/123'],
    runtime: {
      sendMessage(message, callback) {
        messages.push(message);
        callback({
          ok: true,
          payload: {
            counts: {
              'https://www.example.test/post/123': 1,
            },
          },
        });
      },
    },
  });

  assert.deepEqual(messages, [{
    referrerUrls: ['https://www.example.test/post/123'],
    type: 'atlas-extension.open-referrer-counts',
  }]);
  assert.equal(payload.counts['https://www.example.test/post/123'], 1);
});

test('opens confirmed referrers through the background worker', async () => {
  const messages = [];
  const payload = await openReferrerInTabViaBackground({
    runtime: {
      sendMessage(message, callback) {
        messages.push(message);
        callback({
          ok: true,
          payload: {
            opened: true,
          },
        });
      },
    },
    url: 'https://www.example.test/post/123',
  });

  assert.deepEqual(messages, [{
    type: 'atlas-extension.open-referrer-url',
    url: 'https://www.example.test/post/123',
  }]);
  assert.equal(payload.opened, true);
});

test('arms download close intents through the background worker', async () => {
  const messages = [];
  const payload = await armDownloadCloseIntentViaBackground({
    assetUrls: ['https://cdn.example.test/video.mp4'],
    mode: 'after_queue',
    runtime: {
      sendMessage(message, callback) {
        messages.push(message);
        callback({
          ok: true,
          payload: {
            armed: true,
          },
        });
      },
    },
    siteDomain: 'x.com',
  });

  assert.deepEqual(messages, [{
    assetUrls: ['https://cdn.example.test/video.mp4'],
    mode: 'after_queue',
    siteDomain: 'x.com',
    type: 'atlas-extension.download-close-intent',
  }]);
  assert.equal(payload.armed, true);
});

test('passes non-download close intent mode through the background worker', async () => {
  const messages = [];
  const payload = await armDownloadCloseIntentViaBackground({
    assetUrls: ['https://cdn.example.test/video.mp4'],
    mode: 'on_complete',
    runtime: {
      sendMessage(message, callback) {
        messages.push(message);
        callback({
          ok: true,
          payload: {
            armed: true,
            closed: true,
          },
        });
      },
    },
    siteDomain: 'x.com',
    waitForDownloads: false,
  });

  assert.deepEqual(messages, [{
    assetUrls: ['https://cdn.example.test/video.mp4'],
    mode: 'on_complete',
    siteDomain: 'x.com',
    type: 'atlas-extension.download-close-intent',
    waitForDownloads: false,
  }]);
  assert.equal(payload.closed, true);
});

test('sends close tab preference changes to the Desktop-owned policy path', async () => {
  const messages = [];
  await updateCloseTabModeViaBackground({
    mode: 'after_queue',
    runtime: {
      sendMessage(message, callback) {
        messages.push(message);
        callback({ ok: true, payload: { mode: 'after_queue', revision: 7 } });
      },
    },
    siteDomain: 'deviantart.com',
  });

  assert.deepEqual(messages, [{
    mode: 'after_queue',
    siteDomain: 'deviantart.com',
    type: 'atlas-extension.desktop.update-close-tab-mode',
  }]);
});

test('sends batch provider changes to the Desktop-owned policy path', async () => {
  const messages = [];
  await updateBatchProviderPreferenceViaBackground({
    enabled: true,
    provider: 'deviantart',
    runtime: {
      sendMessage(message, callback) {
        messages.push(message);
        callback({
          ok: true,
          payload: { enabled: true, provider: 'deviantart', revision: 7 },
        });
      },
    },
  });

  assert.deepEqual(messages, [{
    enabled: true,
    provider: 'deviantart',
    type: 'atlas-extension.desktop.update-batch-provider-preference',
  }]);
});

test('rejects failed background responses', async () => {
  await assert.rejects(
    () => sendBackgroundRequest({
      type: 'atlas-extension.asset-statuses',
    }, {
      runtime: {
        sendMessage(_message, callback) {
          callback({
            error: 'Atlas rejected the request.',
            ok: false,
          });
        },
      },
    }),
    /Atlas rejected the request/,
  );
});

test('preserves structured Desktop error semantics', async () => {
  await assert.rejects(
    () => sendBackgroundRequest({ type: 'atlas-extension.desktop.open-file' }, {
      runtime: {
        sendMessage(_message, callback) {
          callback({
            error: { code: 'DESKTOP_OFFLINE', message: 'Desktop is offline.', retryable: true },
            ok: false,
          });
        },
      },
    }),
    (error) => error.code === 'DESKTOP_OFFLINE' && error.retryable === true,
  );
});

test('times out missing background responses', async () => {
  await assert.rejects(
    () => sendBackgroundRequest({
      type: 'atlas-extension.asset-statuses',
    }, {
      runtime: {
        sendMessage() {},
      },
      timeoutMs: 1,
    }),
    /timed out/,
  );
});
