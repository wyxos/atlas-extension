import { createBrowserReferrers, createCoalescedDownloadRelay } from './browser-referrers.js';
import { createBatchReactionPoster, fetchAssetStatuses } from './desktop-api.js';
import { createCloseTabIntentManager } from './close-tab-intents.js';
import { createContentInterestRegistry } from './content-interest-registry.js';
import { deliverContentResync } from './content-resync.js';
import {
  bindPendingExtensionReloadNoticeDelivery,
  deliverPendingExtensionReloadNotice,
  extensionReloadAllTabsRequestType,
  handleExtensionReloadUpdate,
  extensionReloadRequestType,
  handleExtensionReloadRequest,
} from './extension-reload.js';
import { reloadAllExtensionTabs } from './extension-tabs.js';
import { createOpenTabRegistry } from './tab-state.js';
import { replyWithOpenTabCounts, trackOpenTabs } from './open-tab-tracking.js';
import {
  broadcastTabCounterSnapshots,
  handleTabCounterSnapshotRequest,
} from './tab-counter.js';
import { createRequestSessionCapture } from './request-session-capture.js';
import { createLoadNextTabsScheduler } from './load-next-tabs-scheduler.js';
import { loadNextTabsRequestType, stopNextTabsLoadRequestType } from '../shared/load-next-tabs-messages.js';
import { tabCounterSnapshotRequestType } from '../shared/tab-counter-messages.js';
import { createDesktopContractError, desktopMessageTypes, serializeDesktopError } from '../shared/desktop-contract.js';
import { reactionDiagnosticFromError, reactionFailureCodes, reactionMessageTypes, reactionRequestId } from '../shared/reaction-diagnostics.js';
import { createReactionFailureHistory } from './reaction-diagnostics.js';
import { reactionFailureFromError } from '../content/reaction-failure-state.js';
import { createDesktopRuntime } from './desktop-runtime.js';
import { createManagedReload } from './managed-reload.js';
import { createDownloadEventState } from './download-event-state.js';
import { createEventProbeRunner } from './event-probe-runtime.js';
import { createPerformanceDiagnosticStore } from './performance-diagnostics.js';
import { fanoutTabMessage } from './message-fanout.js';
import { createPageDesktopApi, isAtlasApiMessage } from './page-desktop-api.js';
import { createPageExclusionGate, isPageSender, pageExcludedError } from './page-exclusion-gate.js';
import { createSessionRefresh } from './session-refresh.js';
const deliveredTabCounters = new Map();
const openTabs = createOpenTabRegistry({ tabAllowed: (tabId, url) => pageExclusions.mayUseTab(tabId, url) });
const pageExclusions = createPageExclusionGate({
  onBlocked: retireExcludedPage,
  onTopLocationChanged: (tabId, url) => {
    const windowId = openTabs.getWindowId(tabId);
    if (windowId === null) return;
    void broadcastOpenTabCountChanges(openTabs.updateTab(tabId, url, { windowId }));
    void broadcastTabCounterChanges([windowId]);
  },
  onRulesChanged: () => {
    requestSessionCapture.removeBlockedUrls(pageExclusions.isBlocked);
    const changed = openTabs.refreshEligibility();
    void broadcastOpenTabCountChanges(changed.urls);
    void broadcastTabCounterChanges(changed.windows);
  },
});
const tabAllowed = tab => pageExclusions.mayUseTab(tab.id, tab.url);
const nextTabs = createLoadNextTabsScheduler({
  tabAllowed, waitForPageRules: () => pageExclusions.ready,
});
globalThis.chrome?.alarms?.onAlarm?.addListener(({ name }) => { void nextTabs.handleAlarm(name).catch(console.error); });
globalThis.chrome?.windows?.onRemoved?.addListener((windowId) => { void nextTabs.removeWindow(windowId).catch(console.error); });
void globalThis.chrome?.windows?.getAll?.()
  .then((windows) => nextTabs.recover(windows.map(({ id }) => id)))
  .catch(console.error);
const requestSessionCapture = createRequestSessionCapture({
  mayCaptureRequest: pageExclusions.mayCaptureRequest,
  mayCapturePage: (sender, url) => pageExclusions.mayUseSender(sender) && !pageExclusions.isBlocked(url),
  onMainFrameNavigation: pageExclusions.navigationStarted,
});
requestSessionCapture.bind();
const performanceDiagnostics = createPerformanceDiagnosticStore();
const browserPages = createBrowserReferrers(body => desktopRuntime.resolveBrowserPages(body), () => contentInterests);
const contentInterests = createContentInterestRegistry({ canonicalProviderPage: browserPages.canonical });
const downloadEvents = createDownloadEventState();
const postPreparedReactionBatch = createBatchReactionPoster();
const downloadRelays = createCoalescedDownloadRelay({ deliver: relayTargetedDownloadEvent });
const closeTabIntents = createCloseTabIntentManager({
  onMetric: (metric) => performanceDiagnostics.record(metric),
  tabAllowed: tabId => pageExclusions.mayUseTab(tabId),
  resolveAssetStatuses: async (assetUrls, tabId) => {
    const context = await desktopRuntime.requestContext();
    if (!pageExclusions.mayUseTab(tabId)) return {};
    return fetchAssetStatuses({ assetUrls, ...context });
  },
});
const eventProbes = createEventProbeRunner({
  queryActiveTab: async () => (await queryTabs({ active: true, currentWindow: true }))[0],
  tabAllowed,
  requestContext: () => desktopRuntime.requestContext(),
  sendToTab: sendTabMessage,
});
const reactionFailures = createReactionFailureHistory();
const refreshSession = createSessionRefresh({ urlAllowed: url => !pageExclusions.isBlocked(url) });
const desktopRuntime = createDesktopRuntime({
  onManagedReload: createManagedReload({
    reload: () => pageExclusions.ready.then(() => handleExtensionReloadRequest({ tabAllowed })),
  }),
  reactionFailures: () => reactionFailures.snapshot(),
  onConnected: context => { void reactionFailures.flush(context).catch(() => {}); },
  onConnectionLost: () => { void notifyActiveTabOfConnectionLoss(); },
  onDownloadEvent: relayDownloadEvent,
  onSessionRefresh: frame => pageExclusions.ready.then(() => refreshSession(frame)),
  onDiagnosticEvent: (payload) => eventProbes.receive(payload),
  onResyncRequired: relayDesktopResyncRequired,
});
const handleAtlasApiMessage = createPageDesktopApi({
  onCompletedReaction: queueDownloadRelay,
  desktopRuntime, pageExclusions, postPreparedReactionBatch, requestSessionCapture,
});
async function recordReactionFailure(failure) {
  try {
    await reactionFailures.record(failure);
    await reactionFailures.flush(await desktopRuntime.requestContext());
  } catch { /* Keep the bounded local evidence until the next connection event. */ }
}
globalThis.chrome?.runtime?.onMessage?.addListener?.((message, sender, sendResponse) => {
  if (!isPageSender(sender)) return handleBackgroundMessage(message, sender, sendResponse);
  // The capture listener has its own synchronous gate. This message has no reply.
  if (message?.type === 'atlas-extension.request-session') return false;
  void pageExclusions.ready.then(() => {
    if (!pageExclusions.mayUseSender(sender)) {
      sendResponse({ ok: false, error: pageExcludedError });
      return;
    }
    handleBackgroundMessage(message, sender, sendResponse);
  });
  return true;
});

function handleBackgroundMessage(message, sender, sendResponse) {
  if (message?.type === 'atlas-extension.reaction-failure') {
    void recordReactionFailure(message.failure).then(() => sendResponse({ ok: true, payload: {} }));
    return true;
  }
  const diagnosticResult = performanceDiagnostics.handleMessage(message, sendResponse);
  if (diagnosticResult !== null) {
    return diagnosticResult;
  }
  if (desktopRuntime.handleMessage(message, sendResponse)) {
    return true;
  }
  if (message?.type === 'atlas-extension.content-interests-remove') {
    void contentInterests.ready.then(() => contentInterests.removeFrame(
      sender?.tab?.id, sender?.frameId ?? 0, sender?.documentId ?? message.documentId,
    ));
    return false;
  }
  if (message?.type === 'atlas-extension.content-interests') {
    const stillAllowed = pageExclusions.senderStillAllowed(sender);
    void contentInterests.ready.then(async () => {
      if (!stillAllowed()) {
        sendResponse({ ok: false, error: pageExcludedError });
        return;
      }
      const payload = await browserPages.register({
        documentId: sender?.documentId ?? message.documentId,
        frameId: sender?.frameId ?? 0,
        pageUrl: message.pageUrl,
        referrerUrls: Array.isArray(message.referrerUrls)
          ? message.referrerUrls.filter(url => !pageExclusions.isBlocked(url))
          : message.referrerUrls,
        sequence: message.sequence,
        sourceUrls: message.sourceUrls,
        tabId: sender?.tab?.id,
      });
      if (!stillAllowed()) {
        sendResponse({ ok: false, error: pageExcludedError });
        return;
      }
      const pending = contentInterests.targetState(sender?.tab?.id);
      if (pending?.providerChanged) {
        payload.providerChanged = true;
        payload.resyncRequired = true;
      }
      const resyncToken = contentInterests.resyncToken(sender?.tab?.id);
      sendResponse({ ok: true, payload });
      if (payload.accepted && payload.resyncRequired) {
        contentInterests.markResynced(sender?.tab?.id, resyncToken);
      }
    });
    return true;
  }
  if (message?.type === 'atlas-extension.open-referrer-counts') {
    void replyWithOpenTabCounts({ ready: openTabsReady, openTabs, message, sendResponse });
    return true;
  }
  if (message?.type === 'atlas-extension.open-referrer-url') {
    return handleOpenReferrerUrlMessage(message, sender.tab, sendResponse);
  }
  if (message?.type === 'atlas-extension.download-close-intent') {
    void closeTabIntents.armCloseIntent({
        assetUrls: message.assetUrls,
        mode: message.mode,
        siteDomain: message.siteDomain,
        tabId: sender?.tab?.id,
        waitForDownloads: message.waitForDownloads,
      })
      .then((payload) => sendResponse({ ok: true, payload }))
      .catch((error) => sendResponse({
        error: error?.message ?? 'Chrome could not prepare the tab close.',
        ok: false,
      }));
    return true;
  }
  if (message?.type === 'atlas-extension.gallery-segment-acknowledged') {
    if (sender?.tab?.id !== undefined) postPreparedReactionBatch.acknowledge({ tabId: sender.tab.id, idempotencyKey: message.idempotencyKey });
    sendResponse({ ok: true, payload: { acknowledged: true } });
    return false;
  }
  if (message?.type === 'atlas-extension.desktop.test-event-path') {
    void pageExclusions.ready.then(() => eventProbes.testActiveTab())
      .then((payload) => sendResponse({ ok: true, payload }))
      .catch((error) => sendResponse({
        error: serializeDesktopError(error, 'The event path test failed.'),
        ok: false,
      }));
    return true;
  }
  if (message?.type === tabCounterSnapshotRequestType) {
    void openTabsReady.then(() => {
      deliveredTabCounters.delete(sender?.tab?.id);
      sendResponse({
        ok: true,
        payload: handleTabCounterSnapshotRequest({ message, openTabs, sender, refreshSender: false }),
      });
    });
    return true;
  }
  if (message?.type === loadNextTabsRequestType || message?.type === stopNextTabsLoadRequestType) {
    const request = message.type === loadNextTabsRequestType ? nextTabs.start(message) : nextTabs.stop(message.windowId);
    void request
      .then((payload) => sendResponse({ ok: true, payload }))
      .catch((error) => sendResponse({
        error: error?.message ?? 'Tabs could not be loaded.',
        ok: false,
      }));
    return true;
  }
  if (message?.type === extensionReloadRequestType) {
    void pageExclusions.ready.then(() => handleExtensionReloadRequest({ tabAllowed }))
      .then((payload) => sendResponse({ ok: true, payload }))
      .catch((error) => sendResponse({
        error: error?.message ?? 'Extension reload failed.',
        ok: false,
      }));
    return true;
  }
  if (message?.type === extensionReloadAllTabsRequestType) {
    void pageExclusions.ready.then(() => reloadAllExtensionTabs({ tabAllowed }))
      .then((payload) => sendResponse({ ok: true, payload }))
      .catch((error) => sendResponse({
        error: error?.message ?? 'Tabs could not be reloaded.',
        ok: false,
      }));
    return true;
  }
  if (!isAtlasApiMessage(message)) {
    return false;
  }
  const requestId = reactionMessageTypes.includes(message.type) ? reactionRequestId(message.requestId) : undefined;
  void handleAtlasApiMessage({ ...message, requestId }, sender)
    .then((payload) => sendResponse({ ok: true, payload }))
    .catch((error) => {
      if (!error || typeof error !== 'object') error = createDesktopContractError('REACTION_REQUEST_FAILED', 'The reaction request failed.', true);
      if (requestId && !error.requestId) error.requestId = requestId;
      if (requestId && reactionFailureCodes.includes(error.code)) void recordReactionFailure(reactionDiagnosticFromError(error, {
        requestId,
        operation: message.type.endsWith('-batch') ? 'reaction-batch' : 'reaction',
      }));
      const failure = requestId ? reactionFailureFromError(error) : null;
      sendResponse({ error: failure ? { code: failure.errorCode, message: failure.message,
        ...(failure.details ? { details: failure.details } : {}),
        requestId: failure.requestId, retryable: failure.retryable } : serializeDesktopError(error), ok: false });
    });
  return true;
}
const openTabsReady = bindOpenTabTracking();
globalThis.chrome?.webNavigation?.onCommitted?.addListener?.(({ tabId, frameId }) => {
  void contentInterests.ready.then(() => {
    if (frameId === 0) contentInterests.remove(tabId);
    else contentInterests.removeFrame(tabId, frameId);
  });
});
function deliverReloadNotice() {
  return pageExclusions.ready.then(() => deliverPendingExtensionReloadNotice({ tabAllowed }));
}
bindPendingExtensionReloadNoticeDelivery({ deliver: deliverReloadNotice });
void desktopRuntime.initialize();
void deliverReloadNotice();
globalThis.chrome?.runtime?.onStartup?.addListener?.(() => {
  void desktopRuntime.initialize();
});
globalThis.chrome?.runtime?.onInstalled?.addListener?.((details) => {
  void desktopRuntime.initialize();
  void pageExclusions.ready.then(() => handleExtensionReloadUpdate({ details, tabAllowed }));
});
function relayDownloadEvent(payload) {
  const acceptedPayload = downloadEvents.accept(payload);
  if (acceptedPayload === null) return;
  closeTabIntents.handleDownloadEvent(acceptedPayload);
  queueDownloadRelay(acceptedPayload);
}
function queueDownloadRelay(acceptedPayload) {
  if (!downloadRelays.submit(acceptedPayload)) {
    for (const tabId of contentInterests.matchingTabIds(acceptedPayload)) contentInterests.markNeedsResync(tabId);
  }
}
async function relayTargetedDownloadEvent(payload) {
  await Promise.all([contentInterests.ready, pageExclusions.ready]);
  if (contentInterests.size() === 0) return;
  const mapping = pageExclusions.isBlocked(payload.referrerUrl) ? null : await browserPages.prepare([payload.referrerUrl]);
  if (mapping && !mapping.isCurrent()) return;
  const tabIds = contentInterests.matchingTabIds(payload, mapping?.canonical(payload.referrerUrl));
  let deferred = 0;
  const deliverableTabIds = tabIds.filter((tabId) => {
    if (!pageExclusions.mayUseTab(tabId)) return false;
    const state = contentInterests.targetState(tabId);
    if (state?.discarded || state?.frozen || state?.loading) {
      contentInterests.markNeedsResync(tabId);
      deferred += 1;
      return false;
    }
    return true;
  });
  const result = await fanoutTabMessage({
    message: { payload, type: 'atlas-extension.download-event' },
    metricDetails: {
      deferred,
      registeredTabs: contentInterests.size(),
    },
    onMetric: (metric) => performanceDiagnostics.record(metric),
    sendMessage: sendTabMessage,
    tabIds: deliverableTabIds,
  });
  for (const tabId of result.failedTabIds) contentInterests.markNeedsResync(tabId);
}
function queryTabs(query) {
  return new Promise((resolve, reject) => {
    globalThis.chrome?.tabs?.query?.(query, (tabs) => {
      const error = globalThis.chrome?.runtime?.lastError?.message;
      error ? reject(new Error(error)) : resolve(tabs ?? []);
    });
  });
}
function sendTabMessage(tabId, message, options) {
  if (!pageExclusions.mayUseTab(tabId)) return Promise.reject(new Error(pageExcludedError));
  return new Promise((resolve, reject) => {
    globalThis.chrome?.tabs?.sendMessage?.(tabId, message, ...(options ? [options] : []), (response) => {
      const error = globalThis.chrome?.runtime?.lastError?.message;
      error ? reject(new Error(error)) : resolve(response?.payload ?? response ?? {});
    });
  });
}
async function notifyActiveTabOfConnectionLoss() {
  try {
    await pageExclusions.ready;
    const [tab] = await queryTabs({ active: true, lastFocusedWindow: true });
    if (tab?.id !== undefined && tabAllowed(tab)) {
      await sendTabMessage(tab.id, { type: desktopMessageTypes.connectionLost }, { frameId: 0 });
    }
  } catch {
    // Restricted pages and tabs that close during delivery cannot show the toast.
  }
}
function relayDesktopResyncRequired() {
  downloadRelays.clear(); browserPages.clear(); closeTabIntents.reconcile();
  void contentInterests.ready.then(() => Promise.all(
    contentInterests.snapshot().map(({ tabId }) => deliverTargetedResync(tabId)),
  ));
}
async function deliverTargetedResync(tabId, providerChanged = true) {
  await pageExclusions.ready;
  if (!pageExclusions.mayUseTab(tabId)) return;
  return deliverContentResync({ registry: contentInterests, sendMessage: sendTabMessage, tabId, providerChanged });
}
function retireExcludedPage(tabId, frameId) {
  if (frameId === 0) {
    requestSessionCapture.removeTab(tabId);
    closeTabIntents.removeTab(tabId);
    postPreparedReactionBatch.removeTab(tabId);
  } else {
    requestSessionCapture.removeFrame(tabId, frameId);
  }
  void contentInterests.ready.then(() => {
    if (frameId === 0) contentInterests.remove(tabId);
    else contentInterests.removeFrame(tabId, frameId);
  });
}
function bindOpenTabTracking() {
  return trackOpenTabs({
    openTabs,
    onCountsChanged: broadcastOpenTabCountChanges,
    onCountersChanged: broadcastTabCounterChanges,
    onSnapshot: tabs => { void contentInterests.ready.then(() => contentInterests.reconcileTabs(tabs)); },
    onUpdated: (tabId, changeInfo, tab) => {
      void contentInterests.ready.then(() => {
        const { shouldResync } = contentInterests.updateLifecycle(tabId, changeInfo, tab);
        if (shouldResync) void deliverTargetedResync(tabId, false);
      });
    },
    onRemoved: tabId => {
      deliveredTabCounters.delete(tabId);
      closeTabIntents.removeTab(tabId);
      postPreparedReactionBatch.removeTab(tabId);
      void contentInterests.ready.then(() => contentInterests.remove(tabId));
    },
  });
}
async function broadcastOpenTabCountChanges(changedUrls) {
  if (!Array.isArray(changedUrls) || changedUrls.length === 0) {
    return;
  }
  await pageExclusions.ready;
  const tabsApi = globalThis.chrome?.tabs;
  tabsApi?.query?.({}, (tabs) => {
    const counts = openTabs.getCounts(changedUrls);
    for (const tab of tabs ?? []) {
      if (!Number.isInteger(tab.id) || !tabAllowed(tab)) {
        continue;
      }
      tabsApi.sendMessage?.(tab.id, {
        counts,
        type: 'atlas-extension.open-tab-counts-changed',
        urls: changedUrls,
      }, () => {
        void globalThis.chrome?.runtime?.lastError;
      });
    }
  });
}
async function broadcastTabCounterChanges(windowIds) {
  await pageExclusions.ready;
  broadcastTabCounterSnapshots({
    delivered: deliveredTabCounters,
    openTabs,
    tabsApi: globalThis.chrome?.tabs,
    tabAllowed: tabId => pageExclusions.mayUseTab(tabId),
    windowIds,
  });
}
function handleOpenReferrerUrlMessage(message, sourceTab, sendResponse) {
  const url = normalizeHttpUrl(message.url);
  if (url === null) {
    sendResponse({
      error: 'Referrer URL is not a valid HTTP(S) URL.',
      ok: false,
    });
    return false;
  }
  if (typeof globalThis.chrome?.tabs?.create !== 'function') {
    sendResponse({
      error: 'Chrome tabs API is unavailable.',
      ok: false,
    });
    return false;
  }
  if (!sourceTab) {
    sendResponse({ error: 'The source tab is unavailable.', ok: false });
    return false;
  }
  globalThis.chrome.tabs.create({
    active: true,
    index: sourceTab.index + 1,
    url,
    windowId: sourceTab.windowId,
  }, () => {
    const error = globalThis.chrome?.runtime?.lastError?.message;
    sendResponse(error
      ? { error, ok: false }
      : { ok: true, payload: { opened: true } });
  });
  return true;
}
function normalizeHttpUrl(value) {
  if (typeof value !== 'string') {
    return null;
  }
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}
