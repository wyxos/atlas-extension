import { browserPageContext } from './browser-page-context.js';
import { createBrowserActions } from './browser-actions.js';
import { mergeReferrerCounts } from './referrer-counts.js';
import { matchesReactionFile } from './provider-reaction.js';
import { describeAssetElement, getCurrentAssetSourcePreferences } from './assets.js';
import { createBatchProviderState } from './batch-provider-state.js';
import { cancelAtlasDownloadViaBackground, deleteAtlasFileViaBackground, fetchAssetStatusesViaBackground, fetchOpenReferrerCountsViaBackground, openAtlasFileViaBackground, openReferrerInTabViaBackground, rateAtlasFileViaBackground, updateBatchProviderPreferenceViaBackground, updateCloseTabModeViaBackground, updateVideoDownloadViaBackground, updateWidgetPlacementViaBackground } from './background-api.js';
import { decorateAssetWithMatchIdentity as decorateAssetWithMatchIdentityForRuntime, decorateReferrerWithMatchIdentity, statusMatchItemForAsset } from './asset-match-runtime.js';
import { handleAssetShortcutEvent } from './asset-shortcuts.js';
import { findAssetShortcutFallback } from './asset-shortcut-target.js';
import { mergeAssetState, shouldApplyAssetResponse, stateForSyncedAsset, stateWithoutAtlasAssetStatus } from './asset-state.js';
import { applyBatchReactionPayload, stateWithBatchContext } from './batch-reactions.js';
import { resolveAssetBatchContext } from './batch-providers/index.js';
import { createReactionInspector } from './reaction-inspection.js';
import { createAssetBadgePresentation } from './asset-badge-presentation.js';
import { listAssetElements, watchAssetReadiness } from './asset-scanner.js';
import { createBadgeFileActions } from './badge-file-actions.js';
import { createBadgeHostManager } from './badge-hosts.js';
import { createBadgeRatingAction } from './badge-rating-action.js';
import { createBadgeReactionAction } from './badge-reaction-action.js';
import { armCloseTabForReaction } from './close-tab-reactions.js';
import { createCloseTabModeState } from './close-tab-mode-state.js';
import { createVideoDownloadState } from './video-download-state.js';
import { applyDownloadEvent } from './download-events.js';
import { createAssetOverlay } from './overlay-controller.js';
import { createOverlayRoot } from './overlay-host.js';
import { createReferrerBadgeManager } from './referrer-badges.js';
import { createReferrerOpenGuard } from './referrer-open-guard.js';
import { resolveStateFileId } from './state-file-id.js';
import { createStatusCheckQueue } from './status-checks.js';
import { resolveVisibleRect } from './visible-rect.js';
import { createWidgetPlacementRuntime } from './widget-placement-runtime.js';
import { bindPageExclusionLifecycle } from './page-exclusion-lifecycle.js';
import { createPageContentSession } from './page-content-session.js';
import { widgetExclusionScopes } from '../shared/page-exclusions.js';
import { createPerformanceDiagnostics } from '../shared/performance-diagnostics.js';
import { assetStatusSource } from './asset-status-source.js';
import { withVideoStatusSource } from './video-network-source.js';
const assetSelector = 'img, video, audio';
const scanDelayMs = 50;
const statusCheckDelayMs = 100;
const referrerMinVisibleWidth = 40;
const viewportPadding = 4;
const assetIds = new Map();
const assetsById = new Map();
const batchContextsById = new Map();
const badgeStatesById = new Map();
const elementsById = new Map();
const dismissedBadgeElements = new WeakSet();
const performanceDiagnostics = createPerformanceDiagnostics();
let openReferrerCounts = {};
let scheduledScan = null;
let scheduledPositionUpdate = null;
let nextAssetId = 0;
let overlayController = null;
let activity = null;
let hiddenWidgetTypes = [];
let contentInterests;
let galleryRuntime;
const badgeHosts = createBadgeHostManager();
const browserActions = createBrowserActions({ getPage: browserPageContext.get });
const widgetPlacement = createWidgetPlacementRuntime({
  getElement: (id) => elementsById.get(id),
  getLocationHref: () => window.location.href,
  refresh: updateAllAssetBadgePresentations,
  onStatus: updateBadgeState,
  savePlacement: updateWidgetPlacementViaBackground,
});
const closeTabMode = createCloseTabModeState({
  clearFailure: () => updateAllBadgeStates({ closeTabModeError: null }),
  getLocationHref: () => window.location.href,
  onChanged: updateAllAssetBadgePresentations,
  reportFailure: (message) => updateAllBadgeStates({ closeTabModeError: message }),
  saveMode: updateCloseTabModeViaBackground,
});
const videoDownload = createVideoDownloadState({
  clearFailure: () => updateAllBadgeStates({ videoDownloadError: null }),
  getPreferences: getCurrentAssetSourcePreferences,
  onChanged: updateAllAssetBadgePresentations,
  reportFailure: (message) => updateAllBadgeStates({ videoDownloadError: message }),
  save: updateVideoDownloadViaBackground,
});
const batchProviderState = createBatchProviderState({
  getContextsById: () => batchContextsById,
  onBadgeState: updateBadgeState,
  savePreference: updateBatchProviderPreferenceViaBackground,
});
const referrerBadges = createReferrerBadgeManager({
  dismissedBadgeElements,
  decorateAsset: (asset) => decorateReferrerWithMatchIdentity({ asset, preferences: getCurrentAssetSourcePreferences() }),
  getCurrentPageUrl: () => window.location.href,
  getOverlayController,
  getVisibleRect: getReferrerVisibleRect,
  placeBadge: (id, element, asset) => badgeHosts.placeBadge(id, element, asset, {
    variant: 'referrer',
    viewportPadding,
  }),
  queueStatusCheck: (url, options) => statusChecks.queueReferrerStatusCheck(url, options),
  removeDirectBadge: removeBadge,
  removeBadgeHost: (id) => badgeHosts.remove(id),
  removeOverlayBadge: (id) => overlayController?.removeBadge(id),
  viewportPadding,
});
const statusChecks = createStatusCheckQueue({
  applyAssetState: updateBadgeStateBySource,
  applyOpenCounts: mergeOpenReferrerCounts,
  applyReferrerState: referrerBadges.updateByReferrerUrl,
  clearAssetState: clearAtlasAssetStateBySource,
  clearReferrerState: (referrerUrl) => referrerBadges.replaceByReferrerUrl(referrerUrl, {}),
  delayMs: statusCheckDelayMs,
  fetchAssetStatuses: fetchAssetStatusesViaBackground,
  fetchOpenCounts: fetchOpenReferrerCountsViaBackground,
  reportFailure: showOperationError,
});
const referrerOpenGuard = createReferrerOpenGuard({
  confirmOpen: (request) => getOverlayController().confirmReferrerOpen(request),
  getAtlasState: (referrerUrl) => referrerBadges.getAtlasStateByReferrerUrl(referrerUrl),
  getCurrentPageUrl: () => window.location.href,
  getOpenCounts: () => openReferrerCounts,
  openInNewTab: (url) => void openReferrerInTabViaBackground({ url }).catch(() => showOperationError('Could not open the tab. Try again.')),
});
const badgeFileActions = createBadgeFileActions({
  assetsById, badgeStatesById, cancelDownload: cancelAtlasDownloadViaBackground, deleteFile: deleteAtlasFileViaBackground,
  forgetAssetSource: statusChecks.forgetAssetSource,
  openFile: openAtlasFileViaBackground, replaceBadgeState,
  resolveFileId: resolveStateFileId, shouldApplyResponse: shouldApplyAssetResponse,
  updateBadgeState, updateBadgeStateBySource, markSaved: statusChecks.markAssetSourceChecked,
  reportFailure: showOperationError,
});
const rateBadge = createBadgeRatingAction({
  assetsById, badgeStatesById, saveRating: rateAtlasFileViaBackground, reportFailure: showOperationError,
  updateBadgeState, updateBadgeStateBySource, markSaved: statusChecks.markAssetSourceChecked,
});
function showOperationError(message) { if (activity) getOverlayController().showError(message); }
function getOverlayController() {
  if (overlayController !== null) {
    return overlayController;
  }
  const overlayRoot = createOverlayRoot(document, 'atlas-extension-asset-overlay');
  overlayController = createAssetOverlay(overlayRoot, {
    onCollectionCancel: galleryRuntime.cancel,
    onCollectionRetry: galleryRuntime.retry,
    onCollectionDismiss: galleryRuntime.dismiss,
    onBatchToggle: handleBadgeBatchToggle,
    onCloseModeChange: handleBadgeCloseModeChange,
    onVideoDownloadChange: videoDownload.set,
    onDismissBadge: dismissBadge,
    onCancelDownload: badgeFileActions.handleCancelDownload,
    onDelete: badgeFileActions.handleDelete,
    onOpenFile: badgeFileActions.handleOpenFile,
    onPlacementChange: widgetPlacement.change,
    onPlacementReset: widgetPlacement.reset,
    onRate: rateBadge,
    onReact: handleBadgeReaction,
    cancelInspection: galleryRuntime.cancelInspection,
    inspectReaction: createReactionInspector({ assetsById, elementsById, batchContextsById, badgeStatesById, runtime: galleryRuntime,
      documentContext: document, locationContext: window.location }),
  });
  return overlayController;
}
function getAssetId(element) {
  const existingId = assetIds.get(element);
  if (existingId !== undefined) {
    return existingId;
  }
  const id = `asset-${nextAssetId}`;
  nextAssetId += 1;
  assetIds.set(element, id);
  elementsById.set(id, element);
  return id;
}
function removeBadge(element) {
  const id = assetIds.get(element);
  if (id === undefined) {
    return;
  }
  overlayController?.removeBadge(id);
  badgeHosts.remove(id);
  assetIds.delete(element);
  assetsById.delete(id);
  batchContextsById.delete(id);
  badgeStatesById.delete(id);
  elementsById.delete(id);
}
function isWidgetHidden(asset) { return hiddenWidgetTypes.includes(asset.type); }
async function dismissBadge(id) {
  const element = elementsById.get(id) ?? referrerBadges.getElement(id);
  if (!element || dismissedBadgeElements.has(element)) return;
  dismissedBadgeElements.add(element);
  await badgeHosts.fadeOut(id, element);
  overlayController?.removeBadge(id);
  badgeHosts.remove(id);
  referrerBadges.finishDismissal(id);
}
function setHiddenWidgetTypes(types) {
  const changedTypes = Object.keys(widgetExclusionScopes).filter(type => types.includes(type) !== hiddenWidgetTypes.includes(type));
  if (changedTypes.length === 0) return;
  hiddenWidgetTypes = types;
  for (const [id, asset] of assetsById) {
    if (!changedTypes.includes(asset.type)) continue;
    const element = elementsById.get(id);
    presentAssetBadge(id, asset, element, getVisibleRect(element), badgeStatesById.get(id));
  }
}
function syncAsset(element) {
  if (!activity) return false;
  const rawAsset = describeAssetElement(element);
  const asset = rawAsset === null
    ? null
    : decorateAssetWithMatchIdentity(withVideoStatusSource(rawAsset, element), { referrerUrl: rawAsset.linkUrl ?? window.location.href });
  if (asset === null || !element?.isConnected) {
    removeBadge(element);
    return false;
  }
  referrerBadges.remove(element);
  const visibleRect = getVisibleRect(element);
  const id = getAssetId(element);
  const nextState = stateForSyncedAsset(assetsById.get(id), asset, badgeStatesById.get(id), element);
  const batchContext = resolveAssetBatchContext({
    asset,
    documentContext: document,
    element,
    locationContext: window.location,
  });
  const nextBadgeState = stateWithBatchContext(
    nextState,
    batchContext,
    batchProviderState.presentationState(batchContext?.provider),
  );
  assetsById.set(id, asset);
  if (batchContext === null) {
    batchContextsById.delete(id);
  } else {
    batchContextsById.set(id, batchContext);
  }
  if (nextBadgeState === null) {
    badgeStatesById.delete(id);
  } else {
    badgeStatesById.set(id, nextBadgeState);
  }
  presentAssetBadge(id, asset, element, visibleRect, nextBadgeState);
  if (visibleRect !== null) {
    statusChecks.queueAssetStatusCheck(assetStatusSource(asset), {
      fallbackSource: asset.statusSource ? asset.source : undefined,
      matchItem: statusMatchItemForAsset(asset, 'asset'),
    });
  }
  return true;
}
function updateBadgeState(id, nextState) {
  const currentState = badgeStatesById.get(id) ?? {};
  renderBadgeState(id, mergeAssetState(currentState, nextState));
}
function replaceBadgeState(id, nextState) {
  renderBadgeState(id, nextState);
}
function renderBadgeState(id, nextState) {
  const element = elementsById.get(id);
  const asset = assetsById.get(id);
  if (element === undefined || asset === undefined) {
    return;
  }
  badgeStatesById.set(id, nextState);
  presentAssetBadge(id, asset, element, getVisibleRect(element), nextState);
}
function presentAssetBadge(id, asset, element, visibleRect, nextState) {
  if (dismissedBadgeElements.has(element)) return;
  if (visibleRect === null || isWidgetHidden(asset)) {
    overlayController?.removeBadge(id);
    badgeHosts.remove(id);
    return;
  }
  getOverlayController().upsertBadge(
    id,
    createAssetBadgePresentation({
      asset, badgeHosts, closeTab: closeTabMode.presentationState(), element, id,
      placement: widgetPlacement.placementForCurrentSite(),
      state: nextState, videoDownload: videoDownload.presentationState(asset), viewportPadding, visibleRect,
    }),
  );
}
function updateBadgeStateBySource(source, nextState) {
  for (const [id, asset] of assetsById.entries()) {
    if (matchesReactionFile(source, asset, badgeStatesById.get(id), nextState)) {
      updateBadgeState(id, nextState);
    }
  }
}
function clearAtlasAssetStateBySource(source) {
  for (const [id, asset] of assetsById.entries()) {
    if (assetStatusSource(asset) === source) {
      replaceBadgeState(id, stateWithoutAtlasAssetStatus(badgeStatesById.get(id)));
    }
  }
}
function decorateAssetWithMatchIdentity(asset, options = {}) {
  return decorateAssetWithMatchIdentityForRuntime({
    asset, pageUrl: window.location.href, preferences: getCurrentAssetSourcePreferences(), referrerUrl: options.referrerUrl ?? asset.referrerUrl, siteDomain: window.location.hostname,
  });
}
function mergeOpenReferrerCounts(referrerUrls, counts) {
  mergeReferrerCounts(openReferrerCounts, referrerUrls, counts);
  referrerBadges.updateOpenCounts(openReferrerCounts);
}
function handleBadgeReaction(event) {
  const signal = activity?.signal;
  const gallery = galleryRuntime;
  const asset = assetsById.get(event.id);
  const batchContext = badgeStatesById.get(event.id)?.batch?.checked === true ? batchContextsById.get(event.id) : null;
  if (signal && asset) return gallery.react(
    delayed => performBadgeReaction(event, signal, gallery, delayed ? asset : null),
    JSON.stringify([event.id, event.type, asset.source, event.flipCloseTab === true]),
    { element: elementsById.get(event.id), gallery: batchContext?.root ?? batchContext?.carousel ?? null },
  );
}
const performBadgeReaction = createBadgeReactionAction({
  assetsById, badgeStatesById, batchContextsById, elementsById, getOverlayController,
  closeTabMode, performanceDiagnostics, showOperationError, statusChecks, syncAsset, updateBadgeState,
});
function handleBadgeBatchToggle(event) {
  const context = batchContextsById.get(event.id);
  if (context === undefined) return;
  void batchProviderState.changeProvider(context.provider, event.checked === true);
}
function handleBadgeCloseModeChange(event) { void closeTabMode.setMode(event.mode); }
function handleAssetShortcut(event) {
  handleAssetShortcutEvent(event, {
    getAssetIdForElement: (element) => assetIds.get(element) ?? null,
    getFallbackAssetId: (shortcutEvent) => findAssetShortcutFallback(shortcutEvent, { assetIds,
      isAssetVisible: (element) => getVisibleRect(element) !== null && describeAssetElement(element) !== null,
    }),
    onReact: (reaction) => void handleBadgeReaction(reaction),
  });
}
function getVisibleRect(element) { return resolveVisibleRect(element, viewportPadding); }
function getReferrerVisibleRect(element) { return resolveVisibleRect(element, viewportPadding, { minVisibleWidth: referrerMinVisibleWidth }); }
function scanAssets(root = document) {
  if (!activity) return;
  void browserPageContext.refresh({ url: window.location.href, documentContext: document });
  browserActions.sync(root);
  const scanStartedAt = performanceDiagnostics.start();
  let scannedElements = 0;
  for (const element of listAssetElements(root, assetSelector)) {
    scannedElements += 1;
    if (!syncAsset(element)) {
      referrerBadges.sync(element);
    }
    watchAssetReadiness(element, scheduleScan, activity.signal);
  }
  contentInterests.schedule();
  performanceDiagnostics.finish('scan-duration', scanStartedAt, { scannedElements });
}
function handleResyncRequired(providerChanged = true) {
  if (!activity) return;
  // A gallery changes the page while collecting. Refresh its status without
  // treating routine document activity as a plugin/account lifecycle change.
  browserPageContext.invalidate({ providerChanged });
  void browserPageContext.refresh({ url: window.location.href, documentContext: document });
  statusChecks.reset();
  referrerBadges.refreshKnownReferrers?.({ refreshOpenCounts: true, refreshStatus: true });
  scanAssets();
  contentInterests.report({ force: true });
}
function positionKnownBadges() {
  for (const element of assetIds.keys()) {
    if (!element.isConnected || describeAssetElement(element) === null) {
      removeBadge(element);
      continue;
    }
    syncAsset(element);
  }
  referrerBadges.positionKnown();
  contentInterests.schedule();
}
function scheduleScan() {
  if (!activity || scheduledScan !== null) {
    return;
  }
  scheduledScan = window.setTimeout(() => {
    scheduledScan = null;
    scanAssets();
  }, scanDelayMs);
}
function schedulePositionUpdate() {
  if (!activity || scheduledPositionUpdate !== null) {
    return;
  }
  scheduledPositionUpdate = window.setTimeout(() => {
    scheduledPositionUpdate = null;
    positionKnownBadges();
  }, scanDelayMs);
}
function updateAllAssetBadgePresentations() {
  for (const [id, state] of badgeStatesById.entries()) {
    renderBadgeState(id, state);
  }
}
function updateAllBadgeStates(patch) { for (const id of badgeStatesById.keys()) updateBadgeState(id, patch); }
function stopAtlasPage() {
  activity = null;
  window.clearTimeout(scheduledScan);
  window.clearTimeout(scheduledPositionUpdate);
  scheduledScan = null;
  scheduledPositionUpdate = null;
  statusChecks.reset();
  browserPageContext.invalidate();
  browserActions.clear();
  referrerBadges.clear();
  for (const element of assetIds.keys()) removeBadge(element);
  overlayController?.dispose();
  overlayController = null;
  document.getElementById('atlas-extension-reload-notice')?.remove();
  openReferrerCounts = {};
}
bindPageExclusionLifecycle({ setHiddenWidgetTypes, start: createPageContentSession({
  start(controller, session) {
    activity = controller;
    ({ contentInterests, galleryRuntime } = session);
  },
  stop: stopAtlasPage, browserActions, statusChecks, scheduleScan, schedulePositionUpdate,
  batchProviderState, closeTabMode, videoDownload, widgetPlacement,
  interests: {
    diagnostics: performanceDiagnostics,
    getInterests: () => ({
      referrerUrls: [window.location.href, ...referrerBadges.getKnownReferrerUrls(),
        ...[...assetsById.values()].map((asset) => asset.referrerUrl)],
      sourceUrls: [...assetsById.values()].flatMap((asset) => [asset.source, asset.statusSource].filter(Boolean)),
    }),
    onResyncRequired: handleResyncRequired,
  },
  gallery: {
    getOverlay: getOverlayController,
    updateBadgeState,
    applyAccepted: (accepted) => applyBatchReactionPayload(accepted, {
      markAssetSourceChecked: (source, state) => statusChecks.markAssetSourceChecked(source, state),
      updateBadgeStateBySource: (source, state) => updateBadgeStateBySource(source, {
        ...state, reactionFailure: null, isBusy: false, submittingReaction: null,
      }),
    }),
    closeAfterReaction: (payload, reactionType, signal, canAutoClose, flipCloseTab) => armCloseTabForReaction(payload, {
      loadModeForSiteDomain: closeTabMode.loadModeForReaction,
      locationContext: window.location, reactionType, signal, canAutoClose, flipCloseTab,
    }),
  },
  runtime: {
    onDomRemoved: browserActions.sync,
    getOpenReferrerCounts: () => openReferrerCounts,
    handleAssetShortcut,
    handleFlipCloseModifier: (held) => overlayController?.setFlipCloseHeld(held),
    handleConnectionLost: () => showOperationError('Atlas Desktop disconnected. Check the Desktop connection.'),
    handleDownloadEvent: (payload) => applyDownloadEvent(payload, {
      markAssetSourceChecked: statusChecks.markAssetSourceChecked,
      markReferrerUrlChecked: statusChecks.markReferrerUrlChecked,
      updateBadgeStateBySource,
      updateReferrerBadges: referrerBadges.updateByDownloadEvent,
    }),
    handleResyncRequired,
    mergeOpenReferrerCounts: statusChecks.applyPushedOpenCounts,
    referrerBadges,
    referrerOpenGuard,
    scanAssets,
    updateBadgeStateBySource,
  },
}) });
