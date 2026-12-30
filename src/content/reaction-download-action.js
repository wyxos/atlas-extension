import { isCompletedDownload } from '../shared/completed-download.js';
import { reactionPrompt } from './reaction-prompt.js';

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

  // Save never changes the reaction, so there is nothing to confirm.
  if (event.type === 'blacklist' || event.type === 'save') {
    return undefined;
  }
  const prompt = reactionPrompt({ assetUrl: asset.source, currentReaction, nextReaction: event.type, state: currentState });
  if (prompt === null) {
    return undefined;
  }

  const choice = await confirmReactionUpdate(prompt);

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
