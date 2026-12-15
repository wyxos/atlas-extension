import { resolveStateFileId } from './state-file-id.js';
import { assetStatusSource } from './asset-status-source.js';

export function createBadgeRatingAction({
  assetsById, badgeStatesById, saveRating, updateBadgeState, updateBadgeStateBySource, markSaved, reportFailure,
}) {
  const pendingFiles = new Set();

  return async function rateBadge({ id, contentRating }) {
    const source = assetStatusSource(assetsById.get(id));
    const state = badgeStatesById.get(id);
    if (!source || state?.isBusy || state?.isDeleting) return;

    const fileId = resolveStateFileId(state);
    const hasSavedReaction = state?.reaction || state?.blacklisted_at || state?.blacklistedAt;
    if (!hasSavedReaction || fileId === null) {
      updateBadgeStateBySource(source, { draftRating: state?.draftRating === contentRating ? null : contentRating });
      return;
    }
    if (state.file?.content_rating === contentRating || pendingFiles.has(fileId)) return;

    pendingFiles.add(fileId);
    updateBadgeState(id, { isRatingSaving: true });
    try {
      const { file } = await saveRating({ fileId, contentRating });
      if (file?.id !== fileId || file.content_rating !== contentRating) throw new Error('Atlas Desktop did not confirm the rating.');
      markSaved(source, { file });
      updateBadgeStateBySource(source, { file });
    } catch (error) {
      reportFailure(`Could not save rating · ${error.message}`);
    } finally {
      pendingFiles.delete(fileId);
      if (assetStatusSource(assetsById.get(id)) === source) updateBadgeState(id, { isRatingSaving: false });
    }
  };
}

export function draftRatingsBySource(assetsById, badgeStatesById) {
  const drafts = new Map();
  for (const [id, state] of badgeStatesById) {
    const source = assetsById.get(id)?.source;
    if (source && state.draftRating) drafts.set(source, state.draftRating);
  }
  return drafts;
}
