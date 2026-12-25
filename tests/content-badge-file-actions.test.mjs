import assert from 'node:assert/strict';
import test from 'node:test';

import { createBadgeFileActions } from '../src/content/badge-file-actions.js';

test('extracted file actions preserve open and delete behavior', async () => {
  const calls = [];
  const assetsById = new Map([['asset-1', { source: 'https://cdn.example.test/file.jpg' }]]);
  const badgeStatesById = new Map([['asset-1', { file: { id: 42 } }]]);
  const actions = createBadgeFileActions({
    assetsById,
    badgeStatesById,
    deleteFile: async (payload) => calls.push(['delete', payload]),
    forgetAssetSource: (source) => calls.push(['forget', source]),
    openFile: (payload) => calls.push(['open', payload]),
    replaceBadgeState: (id, state) => calls.push(['replace', id, state]),
    resolveFileId: (state) => state?.file?.id ?? null,
    shouldApplyResponse: () => true,
    updateBadgeState: (id, state) => calls.push(['update', id, state]),
  });

  actions.handleOpenFile({ id: 'asset-1' });
  await actions.handleOpenFile({ id: 'asset-1', activate: false });
  await actions.handleDelete({ id: 'asset-1' });

  assert.deepEqual(calls, [
    ['open', { fileId: 42 }],
    ['open', { fileId: 42, activate: false }],
    ['update', 'asset-1', { isDeleting: true }],
    ['delete', { fileId: 42 }],
    ['forget', 'https://cdn.example.test/file.jpg'],
    ['replace', 'asset-1', {}],
  ]);
});

test('canceling a download shows progress, applies the saved result and explains failures', async () => {
  const source = 'https://cdn.example.test/file.jpg';
  const canceled = { file: { id: 42 }, reaction: null, download: { status: 'canceled' } };
  const badgeStatesById = new Map([['asset-1', { file: { id: 42 }, reaction: 'like' }]]);
  const calls = [];
  const update = (id, state) => {
    calls.push(state);
    badgeStatesById.set(id, { ...badgeStatesById.get(id), ...state });
  };
  let cancelDownload = async payload => { calls.push(payload); return canceled; };
  const actions = createBadgeFileActions({
    assetsById: new Map([['asset-1', { source }]]),
    badgeStatesById,
    cancelDownload: payload => cancelDownload(payload),
    markSaved: (...saved) => calls.push(saved),
    resolveFileId: state => state?.file?.id ?? null,
    shouldApplyResponse: () => true,
    updateBadgeState: update,
    updateBadgeStateBySource: (_source, state) => update('asset-1', state),
    reportFailure: message => calls.push(message),
  });

  await Promise.all([actions.handleCancelDownload({ id: 'asset-1' }), actions.handleCancelDownload({ id: 'asset-1' })]);
  assert.deepEqual(calls.splice(0), [
    { isCanceling: true }, { fileId: 42 }, [source, canceled], canceled, { isCanceling: false },
  ]);

  cancelDownload = async () => { throw Object.assign(new Error('This download is no longer running.'), { code: 'DOWNLOAD_NOT_ACTIVE' }); };
  await actions.handleCancelDownload({ id: 'asset-1' });
  assert.deepEqual(calls.splice(0), [{ isCanceling: true }, 'This download is no longer running.', { isCanceling: false }]);

  cancelDownload = async () => { throw new Error('socket closed'); };
  await actions.handleCancelDownload({ id: 'asset-1' });
  assert.equal(calls[1], 'Could not cancel this download. Check Atlas Desktop and try again.');
});
