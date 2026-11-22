import { createBrowserReferrers, createCoalescedDownloadRelay } from './browser-referrers.js';
import {
  createBatchReactionPoster,
  deleteAtlasFile,
  fetchAssetStatuses,
  postAssetReaction,
  reactionPreviewTransport,
} from './desktop-api.js';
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
import { collectReactionRuntimeContext } from './reaction-runtime-context.js';
import { createRequestSessionCapture } from './request-session-capture.js';
import { withReactionNetworkSource } from './reaction-network-source.js';
import { loadAssetSourcePreferences } from '../shared/asset-source-preferences.js';
import { createLoadNextTabsScheduler } from './load-next-tabs-scheduler.js';
import { loadNextTabsRequestType, stopNextTabsLoadRequestType } from '../shared/load-next-tabs-messages.js';
import { tabCounterSnapshotRequestType } from '../shared/tab-counter-messages.js';
import { createDesktopContractError, desktopMessageTypes, serializeDesktopError } from '../shared/desktop-contract.js';
import { reactionDiagnosticFromError, reactionFailureCodes, reactionMessageTypes, reactionRequestId } from '../shared/reaction-diagnostics.js';
import { createReactionFailureHistory } from './reaction-diagnostics.js';
import { reactionFailureFromError } from '../content/reaction-failure-state.js';
import { createDesktopRuntime } from './desktop-runtime.js';
import { createDownloadEventState } from './download-event-state.js';
import { createEventProbeRunner } from './event-probe-runtime.js';
import { createPerformanceDiagnosticStore } from './performance-diagnostics.js';
import { fanoutTabMessage } from './message-fanout.js';
const openTabs = createOpenTabRegistry();
const nextTabs = createLoadNextTabsScheduler();
globalThis.chrome?.alarms?.onAlarm?.addListener(({ name }) => { void nextTabs.handleAlarm(name).catch(console.error); });
globalThis.chrome?.windows?.onRemoved?.addListener((windowId) => { void nextTabs.removeWindow(windowId).catch(console.error); });
void globalThis.chrome?.windows?.getAll?.()
  .then((windows) => nextTabs.recover(windows.map(({ id }) => id)))
  .catch(console.error);
const requestSessionCapture = createRequestSessionCapture(); requestSessionCapture.bind();
const performanceDiagnostics = createPerformanceDiagnosticStore();
const browserPages = createBrowserReferrers(body => desktopRuntime.resolveBrowserPages(body), () => contentInterests);
const contentInterests = createContentInterestRegistry({ canonicalProviderPage: browserPages.canonical });
const downloadEvents = createDownloadEventState();
const postPreparedReactionBatch = createBatchReactionPoster();
const downloadRelays = createCoalescedDownloadRelay({ deliver: relayTargetedDownloadEvent });
const closeTabIntents = createCloseTabIntentManager({
  onMetric: (metric) => performanceDiagnostics.record(metric),
  resolveAssetStatuses: async (assetUrls) => fetchAssetStatuses({ assetUrls, ...await desktopRuntime.requestContext() }),
});
const eventProbes = createEventProbeRunner({
  queryActiveTab: async () => (await queryTabs({ active: true, currentWindow: true }))[0],
  requestContext: () => desktopRuntime.requestContext(),
  sendToTab: sendTabMessage,
});
const reactionFailures = createReactionFailureHistory();
const desktopRuntime = createDesktopRuntime({
  reactionFailures: () => reactionFailures.snapshot(),
  onConnected: context => { void reactionFailures.flush(context).catch(() => {}); },
  onConnectionLost: () => { void notifyActiveTabOfConnectionLoss(); },
  onDownloadEvent: relayDownloadEvent,
  onDiagnosticEvent: (payload) => eventProbes.receive(payload),
  onResyncRequired: relayDesktopResyncRequired,
});
async function recordReactionFailure(failure) {
  try {
    await reactionFailures.record(failure);
    await reactionFailures.flush(await desktopRuntime.requestContext());
  } catch { /* Keep the bounded local evidence until the next connection event. */ }
}
globalThis.chrome?.runtime?.onMessage?.addListener?.((message, sender, sendResponse) => {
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
    void contentInterests.ready.then(async () => {
      const payload = await browserPages.register({
        documentId: sender?.documentId ?? message.documentId,
        frameId: sender?.frameId ?? 0,
        pageUrl: message.pageUrl,
        referrerUrls: message.referrerUrls,
        sequence: message.sequence,
        sourceUrls: message.sourceUrls,
        tabId: sender?.tab?.id,
      });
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
    void eventProbes.testActiveTab()
      .then((payload) => sendResponse({ ok: true, payload }))
      .catch((error) => sendResponse({
        error: serializeDesktopError(error, 'The event path test failed.'),
        ok: false,
      }));
    return true;
  }
  if (message?.type === tabCounterSnapshotRequestType) {
    void openTabsReady.then(() => {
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
    void handleExtensionReloadRequest()
      .then((payload) => sendResponse({ ok: true, payload }))
      .catch((error) => sendResponse({
        error: error?.message ?? 'Extension reload failed.',
        ok: false,
      }));
    return true;
  }
  if (message?.type === extensionReloadAllTabsRequestType) {
    void reloadAllExtensionTabs()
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
  void handleAtlasApiMessage({ ...message, requestId }, sender?.tab?.id, sender?.frameId ?? 0, sender?.documentId)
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
});
const openTabsReady = bindOpenTabTracking();
globalThis.chrome?.webNavigation?.onCommitted?.addListener?.(({ tabId, frameId }) => {
  void contentInterests.ready.then(() => {
    if (frameId === 0) contentInterests.remove(tabId);
    else contentInterests.removeFrame(tabId, frameId);
  });
});
bindPendingExtensionReloadNoticeDelivery();
void desktopRuntime.initialize();
void deliverPendingExtensionReloadNotice();
globalThis.chrome?.runtime?.onStartup?.addListener?.(() => {
  void desktopRuntime.initialize();
});
globalThis.chrome?.runtime?.onInstalled?.addListener?.((details) => {
  void desktopRuntime.initialize();
  void handleExtensionReloadUpdate({ details });
});
async function handleAtlasApiMessage(message, tabId, frameId, documentId) {
  const preview = message.previewOnly === true
    && ['atlas-extension.asset-reaction', 'atlas-extension.asset-reaction-batch'].includes(message.type);
  const { credentials, transport: baseTransport } = preview
    ? { transport: reactionPreviewTransport }
    : await desktopRuntime.requestContext();
  const transport = { ...baseTransport,
    reaction: (client, body, options) => baseTransport.reaction(client, body, { ...options, requestId: message.requestId }),
    reactionBatch: (client, body, options) => baseTransport.reactionBatch(client, body, { ...options, requestId: message.requestId }),
  };
  if (message.type === 'atlas-extension.asset-statuses') {
    return fetchAssetStatuses({
      assetUrls: message.assetUrls,
      credentials,
      matchItems: message.matchItems,
      referrerUrls: message.referrerUrls,
      transport,
    });
  }
  if (message.type === 'atlas-extension.file-delete') {
    return deleteAtlasFile({
      credentials,
      fileId: message.fileId,
      transport,
    });
  }
  if (message.type === 'atlas-extension.file-content-rating') {
    return transport.rateFile(credentials, message.fileId, message.contentRating);
  }
  if (message.type === 'atlas-extension.asset-reaction-batch') {
    return postPreparedReactionBatch({
      credentials,
      downloadAction: message.downloadAction,
      ...(message.idempotencyKey === undefined ? {} : { idempotencyKey: message.idempotencyKey }),
      ...(message.acknowledgedIdempotencyKey === undefined ? {} : { acknowledgedIdempotencyKey: message.acknowledgedIdempotencyKey }),
      items: message.items,
      reactionType: message.reactionType,
      useBrowserDownload: message.useBrowserDownload,
      tabId, previewOnly: preview,
      prepareContext: async () => ({
        preferences: await loadAssetSourcePreferences(),
        runtimeContext: await collectReactionRuntimeContext(message, { tabId, frameId, documentId, requireTab: true, requestCapture: requestSessionCapture }),
      }),
      transport,
    });
  }
  message = withReactionNetworkSource(message, requestSessionCapture, { tabId, frameId, documentId });
  return postAssetReaction({
    preferences: await loadAssetSourcePreferences(),
    asset: message.asset,
    contentRating: message.contentRating,
    credentials,
    downloadAction: message.downloadAction,
    reactionType: message.reactionType,
    useBrowserDownload: message.useBrowserDownload,
    referrerUrl: message.referrerUrl,
    runtimeContext: await collectReactionRuntimeContext(message, { tabId, frameId, documentId, requireTab: true, requestCapture: requestSessionCapture }),
    source: message.source,
    transport,
  });
}
function isAtlasApiMessage(message) {
  return [
    'atlas-extension.asset-reaction-batch',
    'atlas-extension.asset-reaction', 'atlas-extension.asset-statuses', 'atlas-extension.file-delete',
    'atlas-extension.file-content-rating',
  ].includes(message?.type);
}
function relayDownloadEvent(payload) {
  const acceptedPayload = downloadEvents.accept(payload);
  if (acceptedPayload === null) return;
  closeTabIntents.handleDownloadEvent(acceptedPayload);
  if (!downloadRelays.submit(acceptedPayload)) {
    for (const tabId of contentInterests.matchingTabIds(acceptedPayload)) contentInterests.markNeedsResync(tabId);
  }
}
async function relayTargetedDownloadEvent(payload) {
  await contentInterests.ready;
  const mapping = await browserPages.prepare([payload.referrerUrl]);
  if (!mapping.isCurrent()) return;
  const tabIds = contentInterests.matchingTabIds(payload, mapping.canonical(payload.referrerUrl));
  let deferred = 0;
  const deliverableTabIds = tabIds.filter((tabId) => {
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
  return new Promise((resolve, reject) => {
    globalThis.chrome?.tabs?.sendMessage?.(tabId, message, ...(options ? [options] : []), (response) => {
      const error = globalThis.chrome?.runtime?.lastError?.message;
      error ? reject(new Error(error)) : resolve(response?.payload ?? response ?? {});
    });
  });
}
async function notifyActiveTabOfConnectionLoss() {
  try {
    const [tab] = await queryTabs({ active: true, lastFocusedWindow: true });
    if (tab?.id !== undefined) {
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
function deliverTargetedResync(tabId, providerChanged = true) {
  return deliverContentResync({ registry: contentInterests, sendMessage: sendTabMessage, tabId, providerChanged });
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
      closeTabIntents.removeTab(tabId);
      postPreparedReactionBatch.removeTab(tabId);
      void contentInterests.ready.then(() => contentInterests.remove(tabId));
    },
  });
}
function broadcastOpenTabCountChanges(changedUrls) {
  if (!Array.isArray(changedUrls) || changedUrls.length === 0) {
    return;
  }
  const tabsApi = globalThis.chrome?.tabs;
  tabsApi?.query?.({}, (tabs) => {
    const counts = openTabs.getCounts(changedUrls);
    for (const tab of tabs ?? []) {
      if (!Number.isInteger(tab.id)) {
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
function broadcastTabCounterChanges(windowIds) {
  broadcastTabCounterSnapshots({
    openTabs,
    tabsApi: globalThis.chrome?.tabs,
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
