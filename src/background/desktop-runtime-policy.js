import { createDesktopContractError } from '../shared/desktop-contract.js';
import { applySettingsBundle } from '../shared/settings-bundle.js';
import {
  loadDesktopConnectionState,
  patchDesktopConnectionState,
} from './desktop-connection-state.js';
import { saveBatchProviderPreference } from '../content/batch-provider-preferences.js';
import { saveCloseTabModeForSiteDomain } from '../shared/close-tab-preferences.js';
import { saveAssetSourceProfile } from '../shared/asset-source-preferences.js';

export async function syncDesktopRuntimePolicy({
  credentials,
  storage = globalThis.chrome?.storage?.local,
  transport,
}) {
  const data = await transport.runtimePolicy(credentials);
  const revision = normalizeRevision(data?.revision);
  const state = await loadDesktopConnectionState(storage);

  if (
    Number.isInteger(state.runtimePolicyRevision)
    && revision < state.runtimePolicyRevision
  ) {
    throw createDesktopContractError(
      'STALE_RUNTIME_POLICY',
      'Atlas Desktop returned an older runtime policy.',
      true,
      { current_revision: state.runtimePolicyRevision, received_revision: revision },
    );
  }

  await applySettingsBundle(data?.settings, { storage });
  await patchDesktopConnectionState({ runtimePolicyRevision: revision }, storage);

  return {
    revision,
    settings: data.settings,
  };
}

export async function updateDesktopCloseTabMode({
  credentials,
  mode,
  siteDomain,
  storage = globalThis.chrome?.storage?.local,
  transport,
}) {
  const result = await saveWithRevision({ credentials, storage, transport }, (revision) => (
    transport.updateCloseTabMode(credentials, {
      expected_revision: revision,
      mode,
      site_domain: siteDomain,
    })
  ));
  const revision = normalizeRevision(result?.revision);
  await saveCloseTabModeForSiteDomain(siteDomain, result?.mode, storage);
  await patchDesktopConnectionState({ runtimePolicyRevision: revision }, storage);

  return {
    mode: result.mode,
    revision,
    siteDomain: result.site_domain,
  };
}

export async function updateDesktopVideoDownload({
  credentials,
  siteDomain,
  storage = globalThis.chrome?.storage?.local,
  transport,
  videoDownload,
}) {
  const result = await saveWithRevision({ credentials, storage, transport }, (revision) => (
    transport.updateVideoDownload(credentials, {
      expected_revision: revision,
      site_domain: siteDomain,
      video_download: videoDownload,
    })
  ));
  const revision = normalizeRevision(result?.revision);
  // A site without settings has nothing to mirror.
  if (result.profile) await saveAssetSourceProfile(result.profile, storage);
  await patchDesktopConnectionState({ runtimePolicyRevision: revision }, storage);

  return { revision, siteDomain: result.site_domain };
}

export async function updateDesktopBatchProviderPreference({
  credentials,
  enabled,
  provider,
  storage = globalThis.chrome?.storage?.local,
  transport,
}) {
  const result = await saveWithRevision({ credentials, storage, transport }, (revision) => (
    transport.updateBatchProviderPreference(credentials, {
      enabled: enabled === true,
      expected_revision: revision,
      provider,
    })
  ));

  if (result?.provider !== provider || typeof result?.enabled !== 'boolean') {
    throw createDesktopContractError(
      'INVALID_RUNTIME_POLICY',
      'Atlas Desktop returned an invalid batch provider preference.',
      true,
    );
  }

  const revision = normalizeRevision(result.revision);
  await saveBatchProviderPreference(provider, result.enabled, storage);
  await patchDesktopConnectionState({ runtimePolicyRevision: revision }, storage);

  return {
    enabled: result.enabled,
    provider: result.provider,
    revision,
  };
}

// Desktop owns these settings. A save based on an older copy refreshes it and
// tries once more.
async function saveWithRevision({ credentials, storage, transport }, save) {
  const currentRevision = async () => (await loadDesktopConnectionState(storage)).runtimePolicyRevision;

  if (!Number.isInteger(await currentRevision())) {
    await syncDesktopRuntimePolicy({ credentials, storage, transport });
  }

  try {
    return await save(await currentRevision());
  } catch (error) {
    if (error?.code !== 'POLICY_REVISION_CONFLICT') {
      throw error;
    }

    await syncDesktopRuntimePolicy({ credentials, storage, transport });
    return save(await currentRevision());
  }
}

function normalizeRevision(value) {
  const revision = Number(value);

  if (!Number.isInteger(revision) || revision < 0) {
    throw createDesktopContractError(
      'INVALID_RUNTIME_POLICY',
      'Atlas Desktop returned an invalid runtime policy revision.',
      true,
    );
  }

  return revision;
}
