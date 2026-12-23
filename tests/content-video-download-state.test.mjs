import assert from 'node:assert/strict';
import test from 'node:test';

import { createVideoDownloadState } from '../src/content/video-download-state.js';
import { desktopConnectionStorageKey } from '../src/shared/desktop-capabilities.js';

const video = { type: 'video' };

function createState({ capabilities = ['video-download-v1'], save } = {}) {
  const failures = [];
  let preferences = { profiles: [{ domain: 'example.test', asset: { videoDownload: 'direct' } }] };
  const state = createVideoDownloadState({
    getLocationHref: () => 'https://www.example.test/watch',
    getPreferences: () => preferences,
    onStorageChanged: null,
    reportFailure: message => failures.push(message),
    save,
    storage: { get: async () => ({ [desktopConnectionStorageKey]: { capabilities } }) },
  });
  return { failures, state, setPreferences: (next) => { preferences = next; } };
}

test('shows the synced choice for videos only', async () => {
  const { state, setPreferences } = createState();
  await state.initialize();
  assert.equal(state.presentationState({ type: 'image' }), null);
  assert.deepEqual(state.presentationState(video), { available: true, mode: 'direct', supported: true });
  setPreferences({ profiles: [] });
  assert.equal(state.presentationState(video).mode, 'auto');
});

test('shows a choice while it saves and restores the saved one after a failure', async () => {
  let reject;
  const requests = [];
  const { failures, state } = createState({ save: request => {
    requests.push(request);
    return new Promise((_resolve, fail) => { reject = fail; });
  } });
  await state.initialize();
  const saving = state.set('yt_dlp_page');
  assert.deepEqual(state.presentationState(video), { available: true, mode: 'yt_dlp_page', saving: true, supported: true });
  await state.set('auto');
  assert.deepEqual(requests, [{ siteDomain: 'example.test', videoDownload: 'yt_dlp_page' }]);
  reject({ code: 'DESKTOP_OFFLINE' });
  await saving;
  assert.equal(state.presentationState(video).mode, 'direct');
  assert.deepEqual(failures, ['Atlas Desktop is offline. The setting was not saved.']);
});

test('an older Desktop shows the choice without letting it change', async () => {
  const { state } = createState({ capabilities: ['close-tab-mode'], save: () => assert.fail('must not save') });
  await state.initialize();
  await state.set('auto');
  const shown = state.presentationState(video);
  assert.equal(shown.supported, false);
  assert.match(shown.unsupportedMessage, /Update Atlas Desktop/);
});
