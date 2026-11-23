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
    'atlas-extension.file-content-rating',
  ].includes(message?.type);
}

export function createPageDesktopApi({ desktopRuntime, pageExclusions, postPreparedReactionBatch, requestSessionCapture }) {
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
    if (message.type === 'atlas-extension.asset-reaction-batch') {
      return postPreparedReactionBatch({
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
    }
    message = withReactionNetworkSource(message, requestSessionCapture, { tabId, frameId, documentId });
    return postAssetReaction({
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
  };
}
