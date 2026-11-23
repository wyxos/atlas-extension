import {
  findPageExclusion,
  loadPageExclusions,
  observePageExclusions,
} from '../shared/page-exclusions.js';
import { queryExtensionTabs } from './extension-tabs.js';

export const pageExcludedError = 'Atlas is disabled on this page.';

export function isPageSender(sender) {
  return Number.isInteger(sender?.tab?.id)
    && (typeof sender.url !== 'string' || !sender.url.startsWith('chrome-extension:'));
}

export function createPageExclusionGate({
  chromeApi = globalThis.chrome,
  loadRules = loadPageExclusions,
  observeRules = observePageExclusions,
  onBlocked = () => {},
  onRulesChanged = () => {},
  onTopLocationChanged = () => {},
} = {}) {
  const tabs = new Map();
  const changedDuringStartup = new Set();
  let restoring = true;
  let rules = null;
  let excludedFragmentDocuments = new Set();
  let receivedRuleChange = false;

  const isBlocked = url => Boolean(rules?.length && findPageExclusion(rules, url));

  function ensureTab(tabId) {
    let tab = tabs.get(tabId);
    if (!tab) {
      tab = { frames: new Map(), top: null, pending: null };
      tabs.set(tabId, tab);
    }
    return tab;
  }

  function updatePage(tabId, frameId, url, { documentId, resetFrames = false, navigationComplete = false } = {}) {
    if (!Number.isInteger(tabId) || tabId < 0 || typeof url !== 'string') return;
    if (restoring && frameId === 0) changedDuringStartup.add(tabId);
    const tab = ensureTab(tabId);
    if (frameId === 0 && resetFrames) tab.frames.clear();
    if (frameId === 0 && navigationComplete) tab.pending = null;
    const previous = frameId === 0 ? tab.top : tab.frames.get(frameId);
    const blocked = isBlocked(url);
    const sameUrl = previous?.url === url;
    const verifiedDocumentId = documentId ?? (sameUrl ? previous.documentId : undefined);
    if (!resetFrames && sameUrl && previous.blocked === blocked && previous.documentId === verifiedDocumentId) return;
    const page = { url, blocked, documentId: verifiedDocumentId };
    if (frameId === 0) tab.top = page;
    else tab.frames.set(frameId, page);
    if (blocked && !previous?.blocked) onBlocked(tabId, frameId);
  }

  function replaceRules(next) {
    rules = next;
    excludedFragmentDocuments = new Set(
      rules.filter(rule => rule.scope === 'url' && rule.value.includes('#'))
        .map(rule => rule.value.split('#', 1)[0]),
    );
    for (const [tabId, tab] of tabs) {
      if (tab.top) updatePage(tabId, 0, tab.top.url);
      for (const [frameId, page] of tab.frames) updatePage(tabId, frameId, page.url);
    }
    onRulesChanged();
  }

  observeRules(next => {
    receivedRuleChange = true;
    replaceRules(next);
  });
  const rulesReady = Promise.resolve().then(loadRules).then(next => {
    if (!receivedRuleChange) replaceRules(next);
  }, () => {});

  const navigation = chromeApi?.webNavigation;
  const handleNavigation = ({ tabId, frameId = 0, url, documentId }) => {
    updatePage(tabId, frameId, url, { documentId });
    if (frameId === 0) onTopLocationChanged(tabId, url);
  };
  const handleCommitted = ({ tabId, frameId = 0, url, documentId }) =>
    updatePage(tabId, frameId, url, { documentId, resetFrames: frameId === 0, navigationComplete: true });
  navigation?.onCommitted?.addListener?.(handleCommitted);
  navigation?.onHistoryStateUpdated?.addListener?.(handleNavigation);
  navigation?.onReferenceFragmentUpdated?.addListener?.(handleNavigation);
  const tabsApi = chromeApi?.tabs;
  tabsApi?.onCreated?.addListener?.(tab => updatePage(tab?.id, 0, tab?.url));
  tabsApi?.onUpdated?.addListener?.((tabId, change, tab) => {
    const navigationComplete = change?.status === 'complete';
    updatePage(tabId, 0, change?.url ?? (navigationComplete ? tab?.url : undefined), { navigationComplete });
  });
  tabsApi?.onRemoved?.addListener?.(tabId => {
    if (restoring) changedDuringStartup.add(tabId);
    tabs.delete(tabId);
  });
  const tabsReady = queryExtensionTabs(tabsApi, {}).then(snapshot => {
    for (const tab of snapshot) {
      if (!changedDuringStartup.has(tab.id)) updatePage(tab.id, 0, tab.url);
    }
    restoring = false;
    changedDuringStartup.clear();
  });

  function mayUseTab(tabId, url) {
    const tab = tabs.get(tabId);
    return rules !== null && !tab?.top?.blocked && !isBlocked(tab?.pending) && !isBlocked(url);
  }

  function mayUseSender(sender) {
    const tabId = sender?.tab?.id;
    // Atlas popup and options are extension pages even if opened in a tab.
    if (!isPageSender(sender)) return true;
    const frameId = sender.frameId ?? 0;
    if (!mayUseTab(tabId, sender.tab.url)) return false;
    const tab = tabs.get(tabId);
    const page = frameId === 0 ? tab?.top : tab?.frames.get(frameId);
    // Chrome can keep the original sender URL after pushState. Use a browser
    // navigation event's current URL only when it identifies this document.
    if (page?.documentId && sender.documentId === page.documentId) return !page.blocked;
    return !page?.blocked && !isBlocked(sender.url);
  }

  function senderStillAllowed(sender) {
    if (!isPageSender(sender)) return () => true;
    const tabId = sender?.tab?.id;
    const tab = tabs.get(tabId);
    const top = tab?.top;
    const frame = tab?.frames.get(sender?.frameId);
    const pending = tab?.pending;
    return () => mayUseSender(sender) && tab === tabs.get(tabId)
      && tab?.top === top && tab?.pending === pending && tab?.frames.get(sender?.frameId) === frame;
  }

  function mayCaptureRequest({ tabId, frameId = 0, type, url }) {
    if (rules === null || isBlocked(url)) return false;
    if (rules.length === 0) return true;
    // Browser network events may omit the fragment. Wait for the committed
    // document URL before observing requests from such a page.
    if (type === 'main_frame') return !excludedFragmentDocuments.has(url);
    const tab = tabs.get(tabId);
    if (!tab?.top || !mayUseTab(tabId)) return false;
    // The request target is not necessarily the document that initiated it.
    // With saved rules, only capture when this document's URL is known.
    if (frameId === 0) return true;
    const frame = tab.frames.get(frameId);
    return Boolean(frame && !frame.blocked);
  }

  return {
    ready: Promise.all([rulesReady, tabsReady]),
    isBlocked,
    mayUseSender,
    mayUseTab,
    mayCaptureRequest,
    senderStillAllowed,
    navigationStarted: ({ tabId, url }) => {
      if (Number.isInteger(tabId) && tabId >= 0 && typeof url === 'string') ensureTab(tabId).pending = url;
    },
  };
}
