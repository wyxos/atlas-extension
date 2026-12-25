import { areResponsiveImageVariants } from './assets.js';

export function stateForSyncedAsset(previousAsset, nextAsset, currentState, element) {
  // The same element can switch streams while the page URL stays the same.
  if (previousAsset?.statusSource && nextAsset.statusSource
    && previousAsset.statusSource !== nextAsset.statusSource) {
    return null;
  }
  if (!previousAsset || previousAsset.source === nextAsset.source) {
    return currentState ?? null;
  }

  if (currentState?.draftRating && areResponsiveImageVariants(element, previousAsset.source, nextAsset.source)) {
    return { draftRating: currentState.draftRating };
  }
  return null;
}

export function stateWithoutAtlasAssetStatus(currentState) {
  const nextState = {};

  for (const key of ['batch', 'draftRating', 'isRatingSaving', 'isBusy', 'isCanceling', 'isDeleting', 'submittingReaction', 'reactionFailure', 'fileActionError', 'closeTabError', 'closeTabModeError', 'widgetPlacementError']) {
    if (currentState?.[key] !== undefined) {
      nextState[key] = currentState[key];
    }
  }

  return nextState;
}

export function mergeAssetState(current, update) {
  const previousFile = current.file;
  const nextFile = update.file;
  let file = nextFile;
  if (previousFile && nextFile && previousFile.id === nextFile.id) {
    file = { ...previousFile, ...nextFile };
    if (previousFile.content_rating_revision > (nextFile.content_rating_revision ?? -1)) {
      file.content_rating = previousFile.content_rating;
      file.content_rating_revision = previousFile.content_rating_revision;
    }
  }
  const next = { ...current, ...update, ...(file === undefined ? {} : { file }) };
  if (next.draftRating && next.file?.content_rating === next.draftRating) next.draftRating = null;
  return next;
}

export function shouldApplyAssetResponse(requestAsset, currentAsset) {
  return Boolean(
    requestAsset
      && currentAsset
      && requestAsset.source === currentAsset.source,
  );
}
