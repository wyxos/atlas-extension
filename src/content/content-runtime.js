import { initializeTabCounterBadge } from './tab-counter-badge.js';
import { createDownloadEventRenderQueue } from './download-events.js';
import { desktopMessageTypes } from '../shared/desktop-contract.js';
import { videoNetworkChangeEvent } from './video-network-source.js';
import { listenForFlipCloseModifier } from './flip-close-modifier.js';

export const locationBridgeEventName = 'atlas-extension-location-change';

export function startContentRuntime({
  handleAssetShortcut,
  handleFlipCloseModifier = () => {},
  getOpenReferrerCounts,
  handleConnectionLost,
  handleDownloadEvent,
  handleResyncRequired,
  mergeOpenReferrerCounts,
  referrerBadges,
  referrerOpenGuard,
  scanAssets,
  onDomRemoved = () => {},
  schedulePositionUpdate,
  signal,
  updateBadgeStateBySource,
  waitForInitialDomMutationWindow: waitForDomMutationWindow = waitForInitialDomMutationWindow,
}) {
  let domMutationReady = false;
  const scanAssetsWhenReady = (root = document) => {
    if (!domMutationReady) {
      return;
    }

    scanAssets(root);
  };
  const observer = createAssetObserver({
    scanAssets: scanAssetsWhenReady,
    onDomRemoved,
    schedulePositionUpdate,
    signal,
  });

  listenForDownloadEvents({ handleDownloadEvent, referrerBadges, signal, updateBadgeStateBySource });
  listenForDesktopEvents({ handleConnectionLost, handleResyncRequired, signal });
  listenForDiagnosticProbes(signal);
  listenForOpenTabCounts({ mergeOpenReferrerCounts, signal });
  // An explicit scan must run even while automatic startup scanning is deferred.
  listenForManualScanRequests({ scanAssets, schedulePositionUpdate, signal });
  listenForVideoNetworkChanges({ schedulePositionUpdate, signal });
  listenForAssetShortcuts({ handleAssetShortcut, signal });
  listenForFlipCloseModifier({ onChange: handleFlipCloseModifier, signal });
  listenForReferrerOpenAttempts({ referrerOpenGuard, signal });
  listenForPageLocationChanges({
    getOpenReferrerCounts,
    referrerBadges,
    refreshAssets: scanAssetsWhenReady,
    schedulePositionUpdate,
    signal,
  });
  listenForPageActivationChanges({
    referrerBadges,
    refreshAssets: scanAssetsWhenReady,
    schedulePositionUpdate,
    signal,
  });
  signal?.addEventListener('abort', () => observer.disconnect(), { once: true });
  void waitForDomMutationWindow({ signal }).then(() => {
    if (signal?.aborted) return;
    domMutationReady = true;

    void initializeTabCounterBadge({ signal });
    scanAssets();
    observer.observe(document.documentElement, initialObserverOptions);
    window.addEventListener('resize', schedulePositionUpdate, { passive: true, signal });
    window.addEventListener('scroll', schedulePositionUpdate, { capture: true, passive: true, signal });
  });

  return observer;
}

function onRuntimeMessage(listener, signal) {
  const messages = globalThis.chrome?.runtime?.onMessage;
  messages?.addListener?.(listener);
  signal?.addEventListener('abort', () => messages?.removeListener?.(listener), { once: true });
}

function listenForDiagnosticProbes(signal) {
  onRuntimeMessage((message, _sender, sendResponse) => {
    if (message?.type !== 'atlas-extension.diagnostic.probe') return false;
    sendResponse?.({
      ok: true,
      payload: {
        acknowledged: true,
        applied: typeof message.probeId === 'string' && message.probeId !== '',
      },
    });
    return false;
  }, signal);
}

function listenForDesktopEvents({ handleConnectionLost, handleResyncRequired, signal }) {
  onRuntimeMessage((message) => {
    if (message?.type === desktopMessageTypes.resyncRequired) {
      handleResyncRequired?.(message.providerChanged !== false);
    }
    if (message?.type === desktopMessageTypes.connectionLost && document.visibilityState === 'visible') {
      handleConnectionLost?.();
    }
  }, signal);
}

const initialObserverOptions = {
  attributeFilter: ['class', 'hidden', 'href', 'poster', 'src', 'srcset', 'style', 'name', 'property', 'content'],
  attributes: true,
  childList: true,
  subtree: true,
};

const mutationScanDelayMs = 50;

// Feeds change styles and classes constantly. Group the changes so each part
// of the page is scanned once per batch instead of once per change.
function createAssetObserver({ scanAssets, schedulePositionUpdate, onDomRemoved, signal }) {
  const pendingRoots = new Set();
  let scanScheduled = false;

  function queueScan(node) {
    // Text and comments hold no media.
    if (!node || node.nodeType > 1) return;
    pendingRoots.add(node);
    if (scanScheduled) return;
    scanScheduled = true;
    window.setTimeout(scanPendingRoots, mutationScanDelayMs);
  }

  function scanPendingRoots() {
    scanScheduled = false;
    const roots = [...pendingRoots].filter(root => root.isConnected !== false && !hasPendingAncestor(root));
    pendingRoots.clear();
    if (signal?.aborted) return;
    for (const root of roots) scanAssets(root);
  }

  function hasPendingAncestor(node) {
    for (let parent = node.parentElement; parent; parent = parent.parentElement) {
      if (pendingRoots.has(parent)) return true;
    }
    return false;
  }

  return new MutationObserver((mutations) => {
    let hasRemovedNodes = false;
    let shouldResyncKnownBadges = false;

    for (const mutation of mutations) {
      if (mutation.type === 'attributes') {
        queueScan(mutation.target?.parentElement ?? mutation.target);
        continue;
      }
      for (const node of mutation.addedNodes) {
        queueScan(node);
        shouldResyncKnownBadges = true;
      }
      if (mutation.removedNodes?.length > 0) {
        hasRemovedNodes = true;
        shouldResyncKnownBadges = true;
      }
    }

    if (hasRemovedNodes) onDomRemoved?.();
    if (shouldResyncKnownBadges) {
      schedulePositionUpdate();
    }
  });
}

export async function waitForInitialDomMutationWindow({
  documentContext = document,
  signal,
  timeoutMs = 2500,
  windowContext = window,
} = {}) {
  if (documentContext?.readyState && documentContext.readyState !== 'complete') {
    await Promise.race([
      waitForEvent(windowContext, 'load', signal),
      delay(windowContext, timeoutMs),
    ]);
  }

  if (signal?.aborted) return;
  await animationFrame(windowContext);
  if (signal?.aborted) return;
  await animationFrame(windowContext);
  if (signal?.aborted) return;
  await idle(windowContext, 250);
}

function waitForEvent(target, eventName, signal) {
  return new Promise((resolve) => {
    if (typeof target?.addEventListener !== 'function') {
      resolve();

      return;
    }

    signal?.addEventListener('abort', resolve, { once: true });
    target.addEventListener(eventName, () => {
      signal?.removeEventListener('abort', resolve);
      resolve();
    }, { once: true, signal });
  });
}

function animationFrame(windowContext) {
  if (typeof windowContext?.requestAnimationFrame === 'function') {
    return new Promise((resolve) => windowContext.requestAnimationFrame(() => resolve()));
  }

  return delay(windowContext, 0);
}

function idle(windowContext, timeout) {
  if (typeof windowContext?.requestIdleCallback === 'function') {
    return new Promise((resolve) => windowContext.requestIdleCallback(resolve, { timeout }));
  }

  return delay(windowContext, timeout);
}

function delay(windowContext, ms) {
  const setTimeoutFunction = windowContext?.setTimeout ?? globalThis.setTimeout;

  return new Promise((resolve) => setTimeoutFunction(resolve, ms));
}

function listenForDownloadEvents({ handleDownloadEvent, referrerBadges, signal, updateBadgeStateBySource }) {
  const applyEvent = typeof handleDownloadEvent === 'function'
    ? handleDownloadEvent
    : (payload) => {
      updateBadgeStateBySource(payload.assetUrl, {
        download: payload.download,
        file: payload.file,
        reaction: payload.reaction,
      });
      referrerBadges.updateByDownloadEvent(payload);
    };
  const renderQueue = createDownloadEventRenderQueue({
    applyEvent: payload => { if (!signal?.aborted) applyEvent(payload); },
  });

  onRuntimeMessage((message) => {
    if (message?.type !== 'atlas-extension.download-event') {
      return;
    }

    renderQueue.push(message.payload);
  }, signal);
}

function listenForOpenTabCounts({ mergeOpenReferrerCounts, signal }) {
  onRuntimeMessage((message) => {
    if (message?.type !== 'atlas-extension.open-tab-counts-changed') {
      return;
    }

    mergeOpenReferrerCounts(message.urls ?? [], message.counts ?? {});
  }, signal);
}

// A streamed video's own URL is learned after playback starts. Re-sync the
// known widgets then so their status lookup uses it.
function listenForVideoNetworkChanges({ schedulePositionUpdate, signal }) {
  window.addEventListener(videoNetworkChangeEvent, () => schedulePositionUpdate(), { signal });
}

function listenForManualScanRequests({ scanAssets, schedulePositionUpdate, signal }) {
  onRuntimeMessage((message, _sender, sendResponse) => {
    if (message?.type !== 'atlas-extension.manual-scan') {
      return;
    }

    try {
      scanAssets();
      schedulePositionUpdate();
      sendResponse?.({ ok: true, payload: { scanned: true } });
    } catch {
      sendResponse?.({ ok: false, error: 'The page scan failed. Try again.' });
    }

    return false;
  }, signal);
}

function listenForAssetShortcuts({ handleAssetShortcut, signal }) {
  const options = signal ? { capture: true, signal } : true;
  window.addEventListener('click', handleAssetShortcut, options);
  window.addEventListener('contextmenu', handleAssetShortcut, options);
  window.addEventListener('mousedown', handleAssetShortcut, options);
  // Side button releases, so a Save press does not also navigate the page.
  window.addEventListener('mouseup', handleAssetShortcut, options);
  window.addEventListener('auxclick', handleAssetShortcut, options);
}

function listenForReferrerOpenAttempts({ referrerOpenGuard, signal }) {
  const options = signal ? { capture: true, signal } : true;
  window.addEventListener('click', referrerOpenGuard.handleBrowserEvent, options);
  window.addEventListener('auxclick', referrerOpenGuard.handleBrowserEvent, options);
  window.addEventListener('mousedown', (event) => {
    if (event.button === 1) {
      referrerOpenGuard.handleBrowserEvent(event);
    }
  }, options);
}

export function listenForPageLocationChanges({
  getOpenReferrerCounts,
  referrerBadges,
  refreshAssets = () => {},
  refreshDelayMs = 75,
  schedulePositionUpdate = () => {},
  signal,
  windowContext = window,
}) {
  let pendingRefresh = null;
  const refresh = () => {
    pendingRefresh = null;
    if (signal?.aborted) return;
    referrerBadges.updateOpenCounts(getOpenReferrerCounts());
    refreshAssets();
    schedulePositionUpdate();
  };
  const scheduleRefresh = () => {
    if (pendingRefresh !== null || signal?.aborted) {
      return;
    }

    pendingRefresh = windowContext.setTimeout(refresh, refreshDelayMs);
  };
  const originalPushState = windowContext.history.pushState;
  const originalReplaceState = windowContext.history.replaceState;

  windowContext.history.pushState = function pushState(...args) {
    const result = originalPushState.apply(this, args);

    scheduleRefresh();

    return result;
  };
  windowContext.history.replaceState = function replaceState(...args) {
    const result = originalReplaceState.apply(this, args);

    scheduleRefresh();

    return result;
  };
  const wrappedPushState = windowContext.history.pushState;
  const wrappedReplaceState = windowContext.history.replaceState;
  windowContext.addEventListener(locationBridgeEventName, scheduleRefresh, { passive: true, signal });
  windowContext.addEventListener('popstate', scheduleRefresh, { passive: true, signal });
  windowContext.addEventListener('hashchange', scheduleRefresh, { passive: true, signal });
  signal?.addEventListener('abort', () => {
    if (pendingRefresh !== null) windowContext.clearTimeout?.(pendingRefresh);
    if (windowContext.history.pushState === wrappedPushState) windowContext.history.pushState = originalPushState;
    if (windowContext.history.replaceState === wrappedReplaceState) windowContext.history.replaceState = originalReplaceState;
  }, { once: true });
}

export function listenForPageActivationChanges({
  documentContext = globalThis.document,
  referrerBadges,
  refreshAssets = () => {},
  refreshDelayMs = 75,
  schedulePositionUpdate = () => {},
  signal,
  windowContext = window,
}) {
  let pendingRefresh = null;
  const refresh = () => {
    pendingRefresh = null;
    if (signal?.aborted) return;
    refreshAssets();
    referrerBadges.refreshKnownReferrers?.({
      refreshOpenCounts: true,
      refreshStatus: true,
    });
    schedulePositionUpdate();
  };
  const scheduleRefresh = () => {
    if (pendingRefresh !== null || signal?.aborted) {
      return;
    }

    pendingRefresh = windowContext.setTimeout(refresh, refreshDelayMs);
  };
  const scheduleVisibleRefresh = () => {
    if (documentContext?.visibilityState === 'visible') {
      scheduleRefresh();
    }
  };

  windowContext.addEventListener('focus', scheduleRefresh, { passive: true, signal });
  windowContext.addEventListener('pageshow', scheduleRefresh, { passive: true, signal });
  documentContext?.addEventListener?.('visibilitychange', scheduleVisibleRefresh, { passive: true, signal });
  signal?.addEventListener('abort', () => {
    if (pendingRefresh !== null) windowContext.clearTimeout?.(pendingRefresh);
  }, { once: true });
}
