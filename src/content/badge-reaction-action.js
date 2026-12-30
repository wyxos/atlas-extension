import { refreshReactionImage } from './assets.js';
import { shouldApplyAssetResponse } from './asset-state.js';
import { draftRatingsBySource } from './badge-rating-action.js';
import { postAssetOrBatchReaction } from './batch-reactions.js';
import { armCloseTabForReaction } from './close-tab-reactions.js';
import { submitReaction } from './provider-reaction.js';
import { resolveDownloadActionForReaction } from './reaction-download-action.js';
import { reactionFailureFromError, safePostReactionError } from './reaction-failure-state.js';
import { withVideoNetworkCandidate } from './video-network-source.js';

export function createBadgeReactionAction({
  assetsById, badgeStatesById, batchContextsById, elementsById, getOverlayController,
  closeTabMode, performanceDiagnostics, showOperationError, statusChecks, syncAsset, updateBadgeState,
}) {
  return async function performBadgeReaction(event, signal, galleryRuntime, expectedAsset = null) {
    const refreshed = await refreshReactionImage(elementsById.get(event.id), (element) => !signal.aborted && syncAsset(element));
    if (signal.aborted) return;
    if (!refreshed) return showOperationError('The image changed. Try the reaction again.');
    const asset = assetsById.get(event.id);
    if (expectedAsset && !shouldApplyAssetResponse(expectedAsset, asset)) {
      return showOperationError('The media changed while its reaction was waiting. React again on the current item.');
    }
    const currentState = badgeStatesById.get(event.id) ?? {};
    if (asset === undefined || currentState.isBusy || currentState.isDeleting || currentState.isRatingSaving) return;
    const reactionAsset = withVideoNetworkCandidate(asset, elementsById.get(event.id));
    const reactionStartedAt = performanceDiagnostics.start();
    const failurePrefix = event.type === 'save' ? 'Save request failed' : 'Reaction request failed';
    const downloadAction = await resolveDownloadActionForReaction({
      asset,
      confirmReactionUpdate: (request) => getOverlayController().confirmReactionUpdate(request),
      currentState,
      event,
    });
    if (signal.aborted) return;
    if (downloadAction === null) {
      performanceDiagnostics.finish('reaction-latency', reactionStartedAt, {
        canceled: true,
        reactionType: event.type,
      });
      return;
    }
    const batchContext = batchContextsById.get(event.id);
    const stateAtSubmit = badgeStatesById.get(event.id) ?? {};
    if (!shouldApplyAssetResponse(asset, assetsById.get(event.id)) || stateAtSubmit.isRatingSaving) return;
    if (currentState.batch?.checked === true && batchContext) {
      await galleryRuntime.start({ id: event.id, asset, batchContext, documentContext: document,
        locationContext: window.location, downloadAction, draftRatings: draftRatingsBySource(assetsById, badgeStatesById), event });
      performanceDiagnostics.finish('reaction-latency', reactionStartedAt, { reactionType: event.type });
      return;
    }
    updateBadgeState(event.id, {
      isBusy: true,
      submittingReaction: event.type,
    });
    let payload;
    let reactionNotice;
    try {
      payload = await submitReaction({
        onFailure: (error) => {
          if (signal.aborted) return;
          const failure = reactionFailureFromError(error);
          reactionNotice = `${failurePrefix} · ${failure.message}`;
          showOperationError(reactionNotice);
          if (shouldApplyAssetResponse(asset, assetsById.get(event.id))) {
            updateBadgeState(event.id, { reactionFailure: failure });
          }
        },
        submit: (useBrowserDownload) => {
          signal.throwIfAborted();
          return postAssetOrBatchReaction({
            asset: reactionAsset, batchContext, currentState: { ...currentState, draftRating: stateAtSubmit.draftRating },
            documentContext: document, downloadAction, event, locationContext: window.location, useBrowserDownload,
          });
        },
      });
      if (signal.aborted) return;
      if (payload === null) {
        updateBadgeState(event.id, { isBusy: false, submittingReaction: null });
        performanceDiagnostics.finish('reaction-latency', reactionStartedAt, { canceled: true, reactionType: event.type });
        return;
      }
    } catch (error) {
      if (signal.aborted) return;
      showOperationError(`${failurePrefix} · ${reactionFailureFromError(error).message}`);
      if (shouldApplyAssetResponse(asset, assetsById.get(event.id))) {
        updateBadgeState(event.id, {
          isBusy: false,
          reactionFailure: reactionFailureFromError(error),
          submittingReaction: null,
        });
      }
      performanceDiagnostics.finish('reaction-latency', reactionStartedAt, {
        reactionType: event.type,
      });
      return;
    }
    try {
      const savedSource = reactionAsset.networkMediaCandidate && payload.asset_url ? payload.asset_url : asset.source;
      statusChecks.markAssetSourceChecked(savedSource, payload);
      // Keep a streamed video's own status key current so a rescan keeps it.
      if (asset.statusSource && asset.statusSource !== savedSource) statusChecks.markAssetSourceChecked(asset.statusSource, payload);
      if (shouldApplyAssetResponse(asset, assetsById.get(event.id))) {
        updateBadgeState(event.id, {
          ...payload,
          // A reaction alone leaves the failed download as it was.
          ...(downloadAction === 'skip' && currentState.download?.status === 'failed' && payload.download?.status == null
            ? { download: currentState.download } : {}),
          isBusy: false, reactionFailure: null, submittingReaction: null,
        });
      }
      getOverlayController().clearError(reactionNotice);
      const closeIntent = await armCloseTabForReaction(payload, {
        loadModeForSiteDomain: closeTabMode.loadModeForReaction,
        locationContext: window.location, reactionType: event.type, signal, canAutoClose: galleryRuntime.canAutoClose,
        flipCloseTab: event.flipCloseTab === true,
      });
      if (signal.aborted) return;
      const closeTabError = closeIntent?.closeResult?.error;
      if (closeTabError) {
        showOperationError(`${event.type === 'save' ? 'The file was saved' : 'The reaction was saved'}, but Chrome could not close the tab.`);
        updateBadgeState(event.id, { closeTabError });
      }
    } catch (error) {
      if (signal.aborted) return;
      showOperationError(safePostReactionError(error));
      updateBadgeState(event.id, {
        closeTabError: safePostReactionError(error),
      });
    } finally {
      performanceDiagnostics.finish('reaction-latency', reactionStartedAt, {
        reactionType: event.type,
      });
    }
  };
}
