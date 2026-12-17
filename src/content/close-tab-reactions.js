import {
  closeTabModes,
  loadCloseTabModeForSiteDomain,
  normalizeSiteDomain,
} from '../shared/close-tab-preferences.js';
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
  const isBlacklistReaction = reactionType === 'blacklist';
  const assetUrls = queuedAssetUrls.length > 0
    ? queuedAssetUrls
    : (isBlacklistReaction ? reactionAssetUrlsFromPayload(payload) : []);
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
    ...(queuedAssetUrls.length === 0 && isBlacklistReaction ? { waitForDownloads: false } : {}),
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
  if (Array.isArray(payload?.items)) {
    return uniqueQueuedAssetUrls(payload.items);
  }

  return uniqueQueuedAssetUrls([payload]);
}

function uniqueQueuedAssetUrls(items) {
  return [...new Set(items
    .filter((item) => (
      item?.download?.requested === true
      || item?.download?.status === 'queued'
    ))
    .map(reactionAssetUrl)
    .filter((assetUrl) => assetUrl !== null))];
}

function reactionAssetUrlsFromPayload(payload) {
  const items = Array.isArray(payload?.items) ? payload.items : [payload];

  return [...new Set(items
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
