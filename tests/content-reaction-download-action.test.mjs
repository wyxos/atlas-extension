import assert from 'node:assert/strict';
import test from 'node:test';
import { preserveCompletedDownload } from '../src/background/page-desktop-api.js';

import {
  resolveCurrentReaction,
  resolveDownloadActionForReaction,
} from '../src/content/reaction-download-action.js';
import { reactionPrompt, reactionPromptText } from '../src/content/reaction-prompt.js';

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

test('asks before reacting to a downloaded or failed file, with or without a reaction', async () => {
  const asset = { source: 'https://example.test/file.jpg' };
  const ask = async (currentState, choice, type = 'like') => {
    let prompt = null;
    const action = await resolveDownloadActionForReaction({
      asset, currentState, event: { type },
      confirmReactionUpdate: async request => { prompt = request; return choice; },
    });
    return { action, kind: prompt?.kind ?? null };
  };
  const downloaded = { downloaded_at: '2026-07-07T08:00:00Z' };
  for (const [download, kind] of [[downloaded, 'downloaded'], [{ status: 'completed' }, 'downloaded'], [{ ...downloaded, status: 'failed' }, 'failed']]) {
    for (const reaction of [null, 'love']) {
      assert.deepEqual(await ask({ download, reaction }, 'update-only'), { action: 'skip', kind });
      assert.deepEqual(await ask({ download, reaction }, 'redownload'), { action: 'force', kind });
      assert.deepEqual(await ask({ download, reaction }, 'cancel'), { action: null, kind });
    }
    for (const type of ['save', 'blacklist']) {
      assert.deepEqual(await ask({ download }, 'cancel', type), { action: undefined, kind: null });
    }
    assert.deepEqual(await ask({ download, batch: { checked: true } }, 'cancel'), { action: undefined, kind: null });
  }
  for (const status of ['queued', 'downloading', 'canceled']) {
    assert.deepEqual(await ask({ download: { ...downloaded, status } }, 'cancel'), { action: undefined, kind: null });
  }
});

test('names what happened and what the download button does', () => {
  const now = new Date('2026-12-30T12:00:00Z');
  const text = (state, currentReaction = null) => reactionPromptText(reactionPrompt({
    assetUrl: 'https://example.test/file.jpg', currentReaction, nextReaction: 'like', state,
  }), now);
  const downloaded = { status: 'completed', downloaded_at: '2026-12-29T12:00:00Z' };
  assert.deepEqual(text({ download: downloaded }), {
    title: 'Already downloaded', description: 'Downloaded on 29 December.', reactOnly: 'React only', download: 'Download again',
  });
  assert.equal(text({ download: { ...downloaded, transfer_id: 7 } }).description,
    'Downloaded on 29 December. Downloading again replaces its entry in Downloads.');
  assert.equal(text({ download: { ...downloaded, downloaded_at: '2025-12-29T12:00:00Z' } }).description, 'Downloaded on 29 December 2025.');
  assert.deepEqual(text({ download: { status: 'failed', error: 'The connection was interrupted.', progress_percent: 18, resumable: true } }), {
    title: 'Download failed', description: 'The connection was interrupted. It stopped at 18%.', reactOnly: 'React only', download: 'Resume',
  });
  assert.equal(text({ download: { status: 'failed', error: 'Access denied (HTTP 403)' } }).description, 'Access denied (HTTP 403).');
  assert.equal(text({ download: { status: 'failed' } }).download, 'Restart');
  assert.match(text({ download: downloaded }, 'love').description, /Your reaction changes from \S+ to Like\./);
  assert.equal(text({}, 'love').download, 'React + redownload');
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
