import assert from 'node:assert/strict';
import test from 'node:test';
import { createStatusCheckQueue } from '../src/content/status-checks.js';

import {
  hasAtlasReferrerState,
  normalizeComparableReferrerUrl,
  resolveReferrerBadgeState,
  shouldConfirmReferrerOpen,
} from '../src/content/referrer-state.js';

test('normalizes only comparable non-root HTTP URLs for tab state', () => {
  assert.equal(normalizeComparableReferrerUrl('https://example.test/post#one'), 'https://example.test/post#one');
  assert.equal(normalizeComparableReferrerUrl('https://example.test/'), null);
  assert.equal(normalizeComparableReferrerUrl('mailto:test@example.test'), null);
});

test('detects Atlas referrer reaction and blacklist states', () => {
  assert.equal(hasAtlasReferrerState({ reaction: { type: 'love' } }), true);
  assert.equal(hasAtlasReferrerState({ blacklisted_at: '2026-06-26T10:00:00Z' }), true);
  assert.equal(hasAtlasReferrerState({ reaction: null }), false);
});

test('prioritizes Atlas reaction over current-page and open-tab indicators', () => {
  assert.deepEqual(
    resolveReferrerBadgeState({
      atlasState: { reaction: { type: 'love' } },
      currentPageUrl: 'https://example.test/post#one',
      openCounts: { 'https://example.test/post#one': 2 },
      referrerUrl: 'https://example.test/post#one',
    }),
    { reaction: { type: 'love' } },
  );
});

test('uses a current-page indicator before opened-elsewhere state', () => {
  assert.deepEqual(
    resolveReferrerBadgeState({
      atlasState: {},
      currentPageUrl: 'https://example.test/post#one',
      openCounts: { 'https://example.test/post#one': 2 },
      referrerUrl: 'https://example.test/post#one',
    }),
    { referrerStatus: 'current-page' },
  );
});

test('uses opened-elsewhere state only when no reaction or current-page match exists', () => {
  assert.deepEqual(
    resolveReferrerBadgeState({
      atlasState: {},
      currentPageUrl: 'https://example.test/feed',
      openCounts: { 'https://example.test/post#one': 1 },
      referrerUrl: 'https://example.test/post#one',
    }),
    { referrerStatus: 'opened-elsewhere' },
  );

  assert.equal(
    resolveReferrerBadgeState({
      atlasState: {},
      currentPageUrl: 'https://example.test/feed',
      openCounts: {},
      referrerUrl: 'https://example.test/post#one',
    }),
    null,
  );
});

test('a saved link gets a download indicator without a reacted-link prompt', () => {
  const download = { status: 'completed', file_id: 41 };
  const request = { atlasState: { download, reaction: null },
    currentPageUrl: 'https://example.test/feed', openCounts: {}, referrerUrl: 'https://example.test/post' };
  assert.deepEqual(resolveReferrerBadgeState(request), { ...request.atlasState, referrerStatus: 'downloaded' });
  assert.equal(shouldConfirmReferrerOpen(request), null);
  const reacted = { ...request.atlasState, reaction: 'like' };
  assert.deepEqual(resolveReferrerBadgeState({ ...request, atlasState: reacted }), reacted);
  assert.equal(resolveReferrerBadgeState({ ...request, atlasState: { download: { status: 'queued' } } }), null);
});

test('live download and open-tab badges survive a delayed status response', async () => {
  const link = 'https://example.test/post';
  const file = 'https://example.test/media.jpg';
  const updates = [];
  let finish;
  let flush;
  const queue = createStatusCheckQueue({
    applyAssetState: () => updates.push('stale asset'),
    applyReferrerState: () => updates.push('stale referrer'),
    clearAssetState: () => updates.push('cleared asset'),
    clearReferrerState: () => updates.push('cleared referrer'),
    applyOpenCounts: (urls, counts) => { for (const url of urls) updates.push(counts[url]); },
    fetchAssetStatuses: () => new Promise(resolve => { finish = resolve; }),
    fetchOpenCounts: async () => ({ counts: {} }), delayMs: 0, windowRef: { setTimeout(callback) { flush = callback; return 1; } },
  });
  queue.queueReferrerStatusCheck(link);
  queue.queueAssetStatusCheck(file);
  flush();
  queue.applyPushedOpenCounts([link], { [link]: 1 });
  const saved = { download: { status: 'completed' }, reaction: 'like' };
  queue.markAssetSourceChecked(file, saved);
  queue.markReferrerUrlChecked(link, saved);
  finish({ referrers: {}, assets: {} });
  await new Promise(resolve => globalThis.setImmediate(resolve));
  assert.deepEqual(updates, [1]);
});
