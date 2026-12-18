import { isCompletedDownload } from '../shared/completed-download.js';

export function shouldSkipDownload(state) {
  // One completed item says nothing about the rest of a gallery.
  return !state.batch?.checked && isCompletedDownload(state.download);
}

export async function resolveDownloadActionForReaction({
  asset,
  confirmReactionUpdate,
  currentState,
  event,
}) {
  const currentReaction = resolveCurrentReaction(currentState);

  // Save never changes the reaction, so there is no reaction update to confirm.
  if (event.type === 'blacklist' || event.type === 'save') {
    return undefined;
  }
  if (currentReaction === null) {
    return shouldSkipDownload(currentState) ? 'skip' : undefined;
  }

  const choice = await confirmReactionUpdate({
    assetUrl: asset.source,
    currentReaction,
    nextReaction: event.type,
  });

  if (choice === 'update-only') {
    return 'skip';
  }

  if (choice === 'redownload') {
    return 'force';
  }

  return null;
}

export function resolveCurrentReaction(state) {
  if (state.blacklisted_at || state.blacklistedAt) {
    return 'blacklist';
  }

  if (typeof state.reaction === 'string') {
    return state.reaction;
  }

  if (typeof state.reaction?.type === 'string') {
    return state.reaction.type;
  }

  return null;
}
