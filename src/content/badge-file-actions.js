import { assetStatusSource } from './asset-status-source.js';

export function createBadgeFileActions({
  assetsById,
  badgeStatesById,
  cancelDownload,
  deleteFile,
  forgetAssetSource,
  markSaved,
  openFile,
  replaceBadgeState,
  resolveFileId,
  shouldApplyResponse,
  updateBadgeState,
  updateBadgeStateBySource,
  reportFailure = () => {},
}) {
  async function handleOpenFile(event) {
    const fileId = resolveFileId(badgeStatesById.get(event.id));
    if (fileId !== null) {
      try {
        await openFile({ fileId, ...(event.activate === false ? { activate: false } : {}) });
        if (badgeStatesById.get(event.id)?.fileActionError) updateBadgeState(event.id, { fileActionError: null });
      } catch {
        const message = 'Could not open this file in Atlas Desktop. Try again.';
        updateBadgeState(event.id, { fileActionError: message });
        reportFailure(message);
      }
    }
  }

  async function handleDelete(event) {
    const asset = assetsById.get(event.id);
    const currentState = badgeStatesById.get(event.id) ?? {};
    const fileId = resolveFileId(currentState);

    if (asset === undefined || fileId === null) {
      return;
    }

    updateBadgeState(event.id, { isDeleting: true });

    try {
      await deleteFile({ fileId });
      forgetAssetSource(assetStatusSource(asset));
      if (!shouldApplyResponse(asset, assetsById.get(event.id))) {
        return;
      }

      replaceBadgeState(event.id, {});
    } catch {
      const message = 'Could not delete this file. Check Atlas Desktop and try again.';
      reportFailure(message);
      if (!shouldApplyResponse(asset, assetsById.get(event.id))) {
        return;
      }

      updateBadgeState(event.id, { isDeleting: false, fileActionError: message });
    }
  }

  async function handleCancelDownload(event) {
    const asset = assetsById.get(event.id);
    const currentState = badgeStatesById.get(event.id) ?? {};
    const fileId = resolveFileId(currentState);
    if (asset === undefined || fileId === null || currentState.isCanceling) return;

    updateBadgeState(event.id, { isCanceling: true });
    try {
      const status = await cancelDownload({ fileId });
      markSaved(assetStatusSource(asset), status);
      updateBadgeStateBySource(assetStatusSource(asset), status);
    } catch (error) {
      reportFailure(['DESKTOP_CAPABILITY_REQUIRED', 'DOWNLOAD_NOT_ACTIVE'].includes(error?.code)
        ? error.message
        : 'Could not cancel this download. Check Atlas Desktop and try again.');
    } finally {
      if (shouldApplyResponse(asset, assetsById.get(event.id))) updateBadgeState(event.id, { isCanceling: false });
    }
  }

  return { handleCancelDownload, handleDelete, handleOpenFile };
}
