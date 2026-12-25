import { isCompletedDownload } from '../shared/completed-download.js';
import { deleteAtlasFile, fetchAssetStatuses, postAssetReaction, reactionPreviewTransport } from './desktop-api.js';
import { collectReactionRuntimeContext } from './reaction-runtime-context.js';
import { withReactionNetworkSource } from './reaction-network-source.js';
import { pageExcludedError } from './page-exclusion-gate.js';
import { loadAssetSourcePreferences } from '../shared/asset-source-preferences.js';
import { createDesktopContractError } from '../shared/desktop-contract.js';

export function isAtlasApiMessage(message) {
  return [
    'atlas-extension.asset-reaction-batch',
    'atlas-extension.asset-reaction', 'atlas-extension.asset-statuses', 'atlas-extension.file-delete',
    'atlas-extension.file-content-rating', 'atlas-extension.download-cancel',
  ].includes(message?.type);
}

export function createPageDesktopApi({ onCompletedReaction, desktopRuntime, pageExclusions, postPreparedReactionBatch, requestSessionCapture }) {
  return async (message, sender) => {
    const tabId = sender?.tab?.id;
    const frameId = sender?.frameId ?? 0;
    const documentId = sender?.documentId;
    const stillAllowed = pageExclusions.senderStillAllowed(sender);
    const assertPageActive = () => {
      if (!stillAllowed()) throw createDesktopContractError('PAGE_EXCLUDED', pageExcludedError, false);
    };
    assertPageActive();
    const preview = message.previewOnly === true
      && ['atlas-extension.asset-reaction', 'atlas-extension.asset-reaction-batch'].includes(message.type);
    const { credentials, transport: baseTransport } = preview
      ? { transport: reactionPreviewTransport }
      : await desktopRuntime.requestContext();
    assertPageActive();
    const transport = { ...baseTransport,
      reaction: (client, body, options) => {
        assertPageActive();
        return baseTransport.reaction(client, body, { ...options, requestId: message.requestId });
      },
      reactionBatch: (client, body, options) => {
        assertPageActive();
        return baseTransport.reactionBatch(client, body, { ...options, requestId: message.requestId });
      },
    };
    const collectContext = () => collectReactionRuntimeContext(message, {
      tabId, frameId, documentId, requireTab: true, requestCapture: requestSessionCapture,
      assertPageActive, urlAllowed: url => !pageExclusions.isBlocked(url),
    });
    if (message.type === 'atlas-extension.asset-statuses') {
      return fetchAssetStatuses({
        assetUrls: message.assetUrls,
        credentials,
        matchItems: message.matchItems,
        referrerUrls: message.referrerUrls,
        transport,
      });
    }
    if (message.type === 'atlas-extension.file-delete') {
      return deleteAtlasFile({
        credentials,
        fileId: message.fileId,
        transport,
      });
    }
    if (message.type === 'atlas-extension.file-content-rating') {
      return transport.rateFile(credentials, message.fileId, message.contentRating);
    }
    if (message.type === 'atlas-extension.download-cancel') {
      return transport.cancelDownload(credentials, message.fileId);
    }
    if (message.type === 'atlas-extension.asset-reaction-batch') {
      const batch = await postPreparedReactionBatch({
        credentials,
        downloadAction: message.downloadAction,
        ...(message.idempotencyKey === undefined ? {} : { idempotencyKey: message.idempotencyKey }),
        ...(message.acknowledgedIdempotencyKey === undefined ? {} : { acknowledgedIdempotencyKey: message.acknowledgedIdempotencyKey }),
        items: message.items,
        reactionType: message.reactionType,
        useBrowserDownload: message.useBrowserDownload,
        tabId, previewOnly: preview,
        prepareContext: async () => ({
          preferences: await loadAssetSourcePreferences(),
          runtimeContext: await collectContext(),
        }),
        transport,
      });
      if (!preview) {
        for (const item of batch.items ?? []) relayCompletedReaction(item, onCompletedReaction);
      }
      return batch;
    }
    message = withReactionNetworkSource(message, requestSessionCapture, { tabId, frameId, documentId });
    const result = await postAssetReaction({
      preferences: await loadAssetSourcePreferences(),
      asset: message.asset,
      contentRating: message.contentRating,
      credentials,
      downloadAction: message.downloadAction,
      reactionType: message.reactionType,
      useBrowserDownload: message.useBrowserDownload,
      referrerUrl: message.referrerUrl,
      runtimeContext: await collectContext(),
      source: message.source,
      transport,
    });
    if (preview || !result?.reaction) return result;
    const saved = message.downloadAction === 'skip'
      ? preserveCompletedDownload(message.completedFile, result) : result;
    relayCompletedReaction(saved, onCompletedReaction, message.referrerUrl);
    return saved;
  };
}

// Reaction-only saves have no transfer event to refresh referring tabs.
function relayCompletedReaction(item, relay, referrerUrl) {
  if (!item?.reaction || item.download?.requested !== false || !isCompletedDownload(item.download)) return;
  relay?.({
    assetUrl: item.asset_url, referrerUrl: item.file?.referrer_url ?? referrerUrl,
    file: item.file, reaction: item.reaction, download: item.download,
  });
}

// Older Desktop versions return an empty transfer for an update-only save.
export function preserveCompletedDownload(previous, result) {
  const download = result.download;
  if (!Number.isSafeInteger(previous?.id) || previous.id <= 0 || previous.id !== result.file?.id
      || (download?.file_id != null && previous.id !== download.file_id)
      || download?.requested || download?.status || download?.downloaded_at) return result;
  return { ...result, download: { ...download, requested: false, file_id: previous.id,
    downloaded_at: previous.downloadedAt ?? null, status: 'completed', progress_percent: 100 } };
}
