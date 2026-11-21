import assert from 'node:assert/strict';
import test from 'node:test';

import {
  stateWithoutAtlasAssetStatus,
  stateForSyncedAsset,
  shouldApplyAssetResponse,
} from '../src/content/asset-state.js';
import { refreshReactionImage } from '../src/content/assets.js';
import { browserPageContext } from '../src/content/browser-page-context.js';

test('clearing missing Atlas asset status preserves local batch state', () => {
  assert.deepEqual(stateWithoutAtlasAssetStatus({
    batch: {
      available: true,
      checked: true,
    },
    download: {
      downloaded_at: '2026-06-25T12:00:00Z',
      status: 'completed',
    },
    file: {
      id: 123,
    },
    reaction: { type: 'love' },
  }), {
    batch: {
      available: true,
      checked: true,
    },
  });
});

test('resets badge state when a reused asset element changes source', () => {
  const currentState = {
    download: {
      downloaded_at: '2026-06-25T12:00:00Z',
      status: 'completed',
    },
    reaction: { type: 'like' },
  };

  assert.equal(
    stateForSyncedAsset(
      { source: 'https://media.example.test/reel/current', type: 'video' },
      { source: 'https://media.example.test/reel/next', type: 'video' },
      currentState,
    ),
    null,
  );

  assert.equal(
    stateForSyncedAsset(
      { source: 'https://media.example.test/reel/current', type: 'video' },
      { source: 'https://media.example.test/reel/current', type: 'video' },
      currentState,
    ),
    currentState,
  );
});

test('ignores async responses for asset elements recycled to another source', () => {
  const reactedAsset = { source: 'https://media.example.test/reel/current', type: 'video' };

  assert.equal(
    shouldApplyAssetResponse(reactedAsset, { source: 'https://media.example.test/reel/next', type: 'video' }),
    false,
  );

  assert.equal(
    shouldApplyAssetResponse(reactedAsset, { source: 'https://media.example.test/reel/current', type: 'video' }),
    true,
  );

  assert.equal(shouldApplyAssetResponse(reactedAsset, undefined), false);
});

test('keeps only the draft rating when moving between responsive sources of the same image', () => {
  const preview = 'https://media.example.test/preview.png';
  const original = 'https://media.example.test/original.png';
  const unrelated = 'https://media.example.test/next.png';
  const image = { tagName: 'IMG', src: preview, srcset: `${preview} 320w, ${original} 480w` };
  const state = { draftRating: 'sketchy', file: { id: 123 }, isBusy: true };
  assert.deepEqual(stateForSyncedAsset({ source: preview }, { source: original }, state, image), { draftRating: 'sketchy' });
  assert.equal(stateForSyncedAsset({ source: preview }, { source: unrelated }, state, image), null);
});

test('a reaction waiting for image policy cannot apply to a replacement lightbox image', async t => {
  const originalChrome = globalThis.chrome;
  t.after(() => {
    globalThis.chrome = originalChrome;
    browserPageContext.invalidate();
  });
  const response = Promise.withResolvers();
  globalThis.chrome = { runtime: { sendMessage(_message, callback) { response.promise.then(callback); } } };
  const location = new URL('https://example.test/post#lightbox');
  const element = {
    isConnected: true,
    tagName: 'IMG',
    ownerDocument: { location },
    src: 'https://example.test/preview.jpg',
    srcset: 'https://example.test/full.jpg 1200w',
  };
  const reaction = refreshReactionImage(element, assert.fail);
  element.srcset = 'https://example.test/next.jpg 1200w';
  response.resolve({ ok: true, payload: { pages: [{ url: location.href, imageSource: 'srcset-highest' }] } });
  assert.equal(await reaction, false);
});
