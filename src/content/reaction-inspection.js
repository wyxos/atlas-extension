import { postAssetOrBatchReaction } from './batch-reactions.js';
import { withVideoNetworkCandidate } from './video-network-source.js';

export function createReactionInspector({ assetsById, elementsById, batchContextsById, badgeStatesById, runtime,
  documentContext, locationContext, submit = postAssetOrBatchReaction }) {
  return ({ id, type, downloadAction, useBrowserDownload }) => {
    const currentAsset = assetsById.get(id);
    if (!currentAsset) return Promise.reject(new Error('This asset is no longer available.'));
    const asset = withVideoNetworkCandidate(currentAsset, elementsById?.get(id));
    const batchContext = batchContextsById.get(id);
    const currentState = badgeStatesById.get(id) ?? {};
    const key = JSON.stringify([id, type, downloadAction, useBrowserDownload, currentState.batch?.checked,
      currentState.batch?.checked ? [batchContext?.provider, batchContext?.profile?.profileVersion,
        batchContext?.profile?.galleryKey, batchContext?.profile?.identity, batchContext?.epoch] : [asset.source, asset.networkMediaCandidate]]);
    return runtime.inspect(key, (onOperation) => submit({
      asset, batchContext, currentState, documentContext, downloadAction, event: { type },
      locationContext, previewOnly: true, useBrowserDownload, onOperation,
    }), id);
  };
}
