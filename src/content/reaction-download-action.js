export async function resolveDownloadActionForReaction({
  asset,
  confirmReactionUpdate,
  currentState,
  event,
}) {
  const currentReaction = resolveCurrentReaction(currentState);

  // Save never changes the reaction, so there is no reaction update to confirm.
  if (currentReaction === null || event.type === 'blacklist' || event.type === 'save') {
    return undefined;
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
