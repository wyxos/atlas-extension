import assert from 'node:assert/strict';
import test from 'node:test';
import { preserveCompletedDownload } from '../src/background/page-desktop-api.js';

import {
  resolveCurrentReaction,
  resolveDownloadActionForReaction,
} from '../src/content/reaction-download-action.js';

test('detects the current stored reaction state', () => {
  assert.equal(resolveCurrentReaction({ reaction: { type: 'love' } }), 'love');
  assert.equal(resolveCurrentReaction({ reaction: 'like' }), 'like');
  assert.equal(resolveCurrentReaction({ blacklisted_at: '2026-06-27T10:00:00Z' }), 'blacklist');
  assert.equal(resolveCurrentReaction({}), null);
});

test('maps re-reaction dialog choices to download actions', async () => {
  const baseRequest = {
    asset: {
      source: 'https://cdn.example.test/file.jpg',
    },
    currentState: {
      reaction: {
        type: 'like',
      },
    },
    event: {
      type: 'love',
    },
  };

  assert.equal(await resolveDownloadActionForReaction({
    ...baseRequest,
    confirmReactionUpdate: async () => 'update-only',
  }), 'skip');
  assert.equal(await resolveDownloadActionForReaction({
    ...baseRequest,
    confirmReactionUpdate: async () => 'redownload',
  }), 'force');
  assert.equal(await resolveDownloadActionForReaction({
    ...baseRequest,
    confirmReactionUpdate: async () => 'cancel',
  }), null);
  assert.equal(await resolveDownloadActionForReaction({
    ...baseRequest,
    event: { type: 'save' },
    confirmReactionUpdate: async () => {
      throw new Error('a Save keeps the reaction, so no update dialog opens');
    },
  }), undefined);
  assert.equal(await resolveDownloadActionForReaction({
    ...baseRequest,
    currentState: {},
    confirmReactionUpdate: async () => {
      throw new Error('dialog should not open');
    },
  }), undefined);
});

test('blacklist reactions skip the re-reaction dialog for existing states', async () => {
  const requests = [];
  const request = {
    asset: {
      source: 'https://cdn.example.test/file.jpg',
    },
    confirmReactionUpdate: async (dialogRequest) => {
      requests.push(dialogRequest);

      return 'cancel';
    },
    currentState: {
      download: {
        downloaded_at: '2026-07-07T08:00:00Z',
      },
      reaction: {
        type: 'like',
      },
    },
    event: {
      type: 'blacklist',
    },
  };

  assert.equal(await resolveDownloadActionForReaction(request), undefined);
  assert.deepEqual(requests, []);

  assert.equal(await resolveDownloadActionForReaction({
    ...request,
    currentState: {
      blacklisted_at: '2026-07-07T08:01:00Z',
      download: {
        downloaded_at: '2026-07-07T08:00:00Z',
      },
    },
  }), undefined);
  assert.deepEqual(requests, []);
});

test('first reaction skips only a completed individual download', async () => {
  const request = {
    asset: { source: 'https://example.test/file.jpg' },
    event: { type: 'like' },
    confirmReactionUpdate: () => assert.fail('a first reaction should not prompt'),
  };
  const downloaded = { downloaded_at: '2026-07-07T08:00:00Z' };
  for (const download of [downloaded, { status: 'completed' }]) {
    assert.equal(await resolveDownloadActionForReaction({ ...request, currentState: { download } }), 'skip');
    assert.equal(await resolveDownloadActionForReaction({ ...request, currentState: { download, batch: { checked: true } } }), undefined);
    for (const type of ['save', 'blacklist']) {
      assert.equal(await resolveDownloadActionForReaction({ ...request, currentState: { download }, event: { type } }), undefined);
    }
  }
  for (const status of ['queued', 'downloading', 'failed', 'canceled']) {
    assert.equal(await resolveDownloadActionForReaction({
      ...request, currentState: { download: { ...downloaded, status } },
    }), undefined);
  }
});

test('only restores a matching completed file when Desktop omits transfer details', () => {
  const previous = { id: 42, downloadedAt: '2026-07-07T08:00:00Z' };
  const result = { file: { id: 42 }, download: { requested: false, file_id: 42, status: null } };
  assert.deepEqual(preserveCompletedDownload(previous, result).download, {
    ...result.download, downloaded_at: previous.downloadedAt, status: 'completed', progress_percent: 100,
  });
  assert.equal(preserveCompletedDownload({ ...previous, id: 43 }, result), result);
  for (const change of [{ file_id: 43 }, { requested: true }, { status: 'queued' }, { status: 'failed' }, { status: 'completed' }]) {
    const updated = { ...result, download: { ...result.download, ...change } };
    assert.equal(preserveCompletedDownload(previous, updated), updated);
  }
});
