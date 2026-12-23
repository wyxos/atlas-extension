import assert from 'node:assert/strict';
import test from 'node:test';

import { desktopConnectionStorageKey } from '../src/background/desktop-connection-state.js';
import {
  syncDesktopRuntimePolicy,
  updateDesktopBatchProviderPreference,
  updateDesktopCloseTabMode,
  updateDesktopVideoDownload,
} from '../src/background/desktop-runtime-policy.js';
import { assetSourcePreferencesKey } from '../src/shared/asset-source-preferences.js';
import { batchProviderPreferencesKey } from '../src/content/batch-provider-preferences.js';
import { closeTabModes, closeTabPreferencesKey } from '../src/shared/close-tab-preferences.js';
import { createDesktopContractError } from '../src/shared/desktop-contract.js';

test('applies a monotonic read-only Desktop runtime policy', async () => {
  const storage = createStorage({
    [desktopConnectionStorageKey]: {
      channel: 'dev',
      clientId: 'client',
      clientToken: 'token',
      runtimePolicyRevision: 2,
    },
  });
  const result = await syncDesktopRuntimePolicy({
    credentials: storage.values()[desktopConnectionStorageKey],
    storage,
    transport: {
      runtimePolicy: async () => ({
        revision: 3,
        settings: {
          schemaVersion: 1,
          settings: {
            assetSourcePreferences: { domains: ['reddit.com'], version: 3 },
          },
        },
      }),
    },
  });

  assert.equal(result.revision, 3);
  assert.deepEqual(storage.values()[assetSourcePreferencesKey].domains, ['reddit.com']);
  assert.equal(storage.values()[desktopConnectionStorageKey].clientToken, 'token');
  assert.equal(storage.values()[desktopConnectionStorageKey].runtimePolicyRevision, 3);
});

test('rejects policy rollback', async () => {
  const storage = createStorage({
    [desktopConnectionStorageKey]: { channel: 'dev', runtimePolicyRevision: 5 },
  });

  await assert.rejects(syncDesktopRuntimePolicy({
    credentials: {},
    storage,
    transport: { runtimePolicy: async () => ({ revision: 4, settings: {} }) },
  }), (error) => error.code === 'STALE_RUNTIME_POLICY');
});

test('resyncs and retries one close tab mutation after a revision conflict', async () => {
  const storage = createStorage({
    [desktopConnectionStorageKey]: {
      channel: 'dev', clientId: 'client', clientToken: 'token', runtimePolicyRevision: 2,
    },
  });
  const expectedRevisions = [];
  const result = await updateDesktopCloseTabMode({
    credentials: storage.values()[desktopConnectionStorageKey],
    mode: closeTabModes.afterQueue,
    siteDomain: 'deviantart.com',
    storage,
    transport: {
      runtimePolicy: async () => ({
        revision: 3,
        settings: { schemaVersion: 1, settings: {} },
      }),
      async updateCloseTabMode(_credentials, body) {
        expectedRevisions.push(body.expected_revision);
        if (expectedRevisions.length === 1) {
          throw createDesktopContractError(
            'POLICY_REVISION_CONFLICT', 'Policy changed.', true,
          );
        }
        return { mode: body.mode, revision: 4, site_domain: body.site_domain };
      },
    },
  });

  assert.deepEqual(expectedRevisions, [2, 3]);
  assert.equal(result.revision, 4);
  assert.equal(
    storage.values()[closeTabPreferencesKey].modesBySiteDomain['deviantart.com'],
    closeTabModes.afterQueue,
  );
  assert.equal(storage.values()[desktopConnectionStorageKey].runtimePolicyRevision, 4);
});

test('mirrors the website profile Desktop saved for a video download choice', async () => {
  const storage = createStorage({
    [assetSourcePreferencesKey]: { profiles: [{ domain: 'other.test' }], version: 3 },
    [desktopConnectionStorageKey]: {
      channel: 'dev', clientId: 'client', clientToken: 'token', runtimePolicyRevision: 2,
    },
  });
  const profile = { domain: 'example.test', asset: { imageSourcePreference: 'srcset-highest', videoDownload: 'direct' } };
  let body;
  const save = (result) => updateDesktopVideoDownload({
    credentials: storage.values()[desktopConnectionStorageKey],
    siteDomain: 'example.test',
    storage,
    transport: { updateVideoDownload: async (_credentials, next) => { body = next; return result; } },
    videoDownload: 'direct',
  });

  await save({ profile, revision: 3, site_domain: 'example.test' });
  assert.deepEqual(body, { expected_revision: 2, site_domain: 'example.test', video_download: 'direct' });
  const saved = storage.values()[assetSourcePreferencesKey];
  assert.deepEqual(saved.domains, ['example.test', 'other.test']);
  assert.equal(saved.profiles[0].asset.videoDownload, 'direct');
  // The site's images must keep the source Desktop resolved for it.
  assert.equal(saved.profiles[0].asset.imageSourcePreference, 'srcset-highest');
  assert.equal(storage.values()[desktopConnectionStorageKey].runtimePolicyRevision, 3);

  await save({ profile: null, revision: 3, site_domain: 'example.test' });
  assert.deepEqual(storage.values()[assetSourcePreferencesKey], saved);
});

test('resyncs and retries one batch provider mutation before mirroring Desktop state', async () => {
  const storage = createStorage({
    [batchProviderPreferencesKey]: {},
    [desktopConnectionStorageKey]: {
      channel: 'dev', clientId: 'client', clientToken: 'token', runtimePolicyRevision: 2,
    },
  });
  const expectedRevisions = [];
  const result = await updateDesktopBatchProviderPreference({
    credentials: storage.values()[desktopConnectionStorageKey],
    enabled: true,
    provider: 'deviantart',
    storage,
    transport: {
      runtimePolicy: async () => ({
        revision: 3,
        settings: { schemaVersion: 1, settings: { batchProviderPreferences: {} } },
      }),
      async updateBatchProviderPreference(_credentials, body) {
        expectedRevisions.push(body.expected_revision);
        if (expectedRevisions.length === 1) {
          throw createDesktopContractError(
            'POLICY_REVISION_CONFLICT', 'Policy changed.', true,
          );
        }
        return { enabled: body.enabled, provider: body.provider, revision: 4 };
      },
    },
  });

  assert.deepEqual(expectedRevisions, [2, 3]);
  assert.deepEqual(result, { enabled: true, provider: 'deviantart', revision: 4 });
  assert.deepEqual(storage.values()[batchProviderPreferencesKey], { deviantart: true });
  assert.equal(storage.values()[desktopConnectionStorageKey].runtimePolicyRevision, 4);
});

test('does not mirror an invalid batch provider response into local storage', async () => {
  const storage = createStorage({
    [batchProviderPreferencesKey]: {},
    [desktopConnectionStorageKey]: {
      channel: 'dev', clientId: 'client', clientToken: 'token', runtimePolicyRevision: 2,
    },
  });

  await assert.rejects(updateDesktopBatchProviderPreference({
    credentials: storage.values()[desktopConnectionStorageKey],
    enabled: true,
    provider: 'deviantart',
    storage,
    transport: {
      async updateBatchProviderPreference() {
        return { enabled: true, provider: 'reddit', revision: 3 };
      },
    },
  }), (error) => error.code === 'INVALID_RUNTIME_POLICY');

  assert.deepEqual(storage.values()[batchProviderPreferencesKey], {});
  assert.equal(storage.values()[desktopConnectionStorageKey].runtimePolicyRevision, 2);
});

function createStorage(initial) {
  const values = globalThis.structuredClone(initial);
  return {
    async get(key) { return { [key]: values[key] }; },
    async set(next) { Object.assign(values, globalThis.structuredClone(next)); },
    values: () => globalThis.structuredClone(values),
  };
}
