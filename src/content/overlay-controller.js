import { createApp, h, reactive } from 'vue';

import AssetOverlay from './AssetOverlay.vue';
import { createCollectionProgress } from './collection-progress.js';
import { createOverlayStyles } from './overlay-styles.js';
import { upsertBadgeEntry } from './overlay-state.js';

export function createAssetOverlay(shadowRoot, options = {}) {
  const state = reactive({
    badges: [],
    confirmRequest: null,
    reactionRequest: null,
    errorMessage: null,
    collectionActive: false,
    flipCloseHeld: false,
  });
  const mountElement = document.createElement('div');
  const dialogMountElement = document.createElement('div');
  let pendingConfirmResolve = null;
  let pendingReactionResolve = null;
  const app = createApp({
    name: 'AtlasAssetOverlayRoot',
    setup() {
      return () => h(AssetOverlay, {
        badges: state.badges,
        collectionActive: state.collectionActive,
        cancelInspection: options.cancelInspection,
        inspectReaction: options.inspectReaction,
        confirmRequest: state.confirmRequest,
        flipCloseHeld: state.flipCloseHeld,
        onBatchToggle: options.onBatchToggle,
        onCloseModeChange: options.onCloseModeChange,
        onVideoDownloadChange: options.onVideoDownloadChange,
        onCancelDownload: options.onCancelDownload,
        onDelete: options.onDelete,
        onDismissBadge: options.onDismissBadge,
        onOpenFile: options.onOpenFile,
        onPlacementChange: options.onPlacementChange,
        onPlacementReset: options.onPlacementReset,
        onConfirm: resolveConfirmRequest,
        onReact: options.onReact,
        onRate: options.onRate,
        onReactionConfirm: resolveReactionRequest,
        portalTarget: dialogMountElement,
        reactionRequest: state.reactionRequest,
        errorMessage: state.errorMessage,
        onDismissError: () => { state.errorMessage = null; },
      });
    },
  });

  mountElement.id = 'atlas-extension-vue-root';
  dialogMountElement.id = 'atlas-extension-dialog-root';
  shadowRoot.append(createOverlayStyles(), mountElement, dialogMountElement);
  app.mount(mountElement);
  const collectionProgress = createCollectionProgress(shadowRoot, {
    onCancel: options.onCollectionCancel,
    onDismiss: options.onCollectionDismiss,
    onRetry: options.onCollectionRetry,
  });

  function resolveConfirmRequest(confirmed) {
    const resolve = pendingConfirmResolve;

    pendingConfirmResolve = null;
    state.confirmRequest = null;
    resolve?.(confirmed === true);
  }

  function resolveReactionRequest(choice) {
    const resolve = pendingReactionResolve;

    pendingReactionResolve = null;
    state.reactionRequest = null;
    resolve?.(choice === 'redownload' || choice === 'update-only' || choice === 'browser-download' ? choice : 'cancel');
  }

  return {
    dispose() {
      resolveConfirmRequest(false);
      resolveReactionRequest('cancel');
      collectionProgress.clear();
      app.unmount();
      shadowRoot.host?.remove();
    },
    showCollectionProgress(progress) {
      state.collectionActive = ['collecting', 'queueing', 'restoring'].includes(progress.phase);
      collectionProgress.show(progress);
    },
    clearCollectionProgress() {
      state.collectionActive = false;
      collectionProgress.clear();
    },
    showError(message) {
      state.errorMessage = message;
    },
    clearError(message) {
      if (state.errorMessage === message) state.errorMessage = null;
    },
    confirmReactionUpdate(request) {
      pendingReactionResolve?.('cancel');
      state.reactionRequest = request;

      return new Promise((resolve) => {
        pendingReactionResolve = resolve;
      });
    },
    confirmReferrerOpen(request) {
      pendingConfirmResolve?.(false);
      state.confirmRequest = request;

      return new Promise((resolve) => {
        pendingConfirmResolve = resolve;
      });
    },
    removeBadge(id) {
      const badgeIndex = state.badges.findIndex((badge) => badge.id === id);

      if (badgeIndex >= 0) {
        state.badges.splice(badgeIndex, 1);
      }
    },
    setFlipCloseHeld(held) {
      state.flipCloseHeld = held === true;
    },
    setBadgesVisible(visible) {
      mountElement.style.display = visible !== false ? '' : 'none';
    },
    upsertBadge(id, badge) {
      upsertBadgeEntry(state.badges, id, badge);
    },
  };
}
