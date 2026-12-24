import {
  closeTabModes,
  loadCloseTabModeForSiteDomain,
  normalizeSiteDomain,
} from '../shared/close-tab-preferences.js';
import { isCompletedDownload } from '../shared/completed-download.js';
import { armDownloadCloseIntentViaBackground } from './background-api.js';

export async function armCloseTabForReaction(payload, {
  loadModeForSiteDomain = loadCloseTabModeForSiteDomain,
  locationContext = globalThis.location,
  reactionType = null,
  sendIntent = armDownloadCloseIntentViaBackground,
  signal,
  canAutoClose = () => true,
  flipCloseTab = false,
} = {}) {
  const queuedAssetUrls = queuedAssetUrlsFromReactionPayload(payload);
  // With nothing queued, a blacklist or an already downloaded file has no
  // download to wait for, so the saved reaction alone closes the tab.
  const nothingQueued = queuedAssetUrls.length === 0;
  const assetUrls = nothingQueued
    ? reactionAssetUrlsFromPayload(payload, (item) => (
      reactionType === 'blacklist' || isCompletedDownload(item?.download)
    ))
    : queuedAssetUrls;
  const siteDomain = normalizeSiteDomain(locationContext?.href);

  if (signal?.aborted || !canAutoClose() || assetUrls.length === 0 || siteDomain === null) {
    return null;
  }

  const siteMode = await loadModeForSiteDomain(siteDomain);
  const mode = flipCloseTab === true ? flippedCloseTabMode(siteMode) : siteMode;

  if (signal?.aborted || !canAutoClose() || mode === closeTabModes.off) {
    return null;
  }

  const intent = {
    assetUrls,
    mode,
    siteDomain,
    ...(nothingQueued ? { waitForDownloads: false } : {}),
  };

  const closeResult = await sendIntent(intent);

  return {
    ...intent,
    closeResult,
  };
}

export function flippedCloseTabMode(mode) {
  return mode === closeTabModes.off ? closeTabModes.afterQueue : closeTabModes.off;
}

export function queuedAssetUrlsFromReactionPayload(payload) {
  return reactionAssetUrlsFromPayload(payload, (item) => (
    item?.download?.requested === true
    || item?.download?.status === 'queued'
  ));
}

function reactionAssetUrlsFromPayload(payload, includes) {
  const items = Array.isArray(payload?.items) ? payload.items : [payload];

  return [...new Set(items
    .filter(includes)
    .map(reactionAssetUrl)
    .filter((assetUrl) => assetUrl !== null))];
}

function reactionAssetUrl(item) {
  for (const value of [item?.file?.url, item?.asset_url]) {
    if (typeof value === 'string' && value.trim() !== '') {
      return value.trim();
    }
  }

  return null;
}
