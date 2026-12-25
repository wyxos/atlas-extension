import {
  tabCounterChangedMessageType,
} from '../shared/tab-counter-messages.js';

export function handleTabCounterSnapshotRequest({
  message,
  openTabs,
  sender,
  refreshSender = true,
} = {}) {
  const tabId = Number(sender?.tab?.id);

  if (!Number.isInteger(tabId)) {
    return null;
  }

  // A request held during startup may outlive its tab or navigation. The
  // initialized event-driven registry is authoritative for those requests.
  if (refreshSender) {
    openTabs.updateTab(tabId, currentTabUrl(message, sender), {
      windowId: sender?.tab?.windowId,
    });
  }

  return openTabs.getTabCounter(tabId);
}

// `delivered` maps each tab ID to the numbers its page last received, so an
// unchanged counter is not sent again. Remove a tab's entry whenever its page
// may show something else; the next broadcast then sends to it as usual.
export function broadcastTabCounterSnapshots({
  delivered = new Map(),
  openTabs,
  tabsApi,
  tabAllowed = () => true,
  windowIds,
} = {}) {
  if (!openTabs || typeof tabsApi?.sendMessage !== 'function') {
    return;
  }

  for (const windowId of uniqueIntegerValues(windowIds)) {
    for (const tabId of openTabs.getWindowTabIds(windowId)) {
      const snapshot = tabAllowed(tabId) ? openTabs.getTabCounter(tabId) : null;

      if (snapshot === null) {
        delivered.delete(tabId);
        continue;
      }

      const numbers = JSON.stringify(snapshot);
      if (delivered.get(tabId) === numbers) continue;
      delivered.set(tabId, numbers);

      tabsApi.sendMessage(tabId, {
        payload: snapshot,
        type: tabCounterChangedMessageType,
      }, () => {
        if (!messageReceived(globalThis.chrome?.runtime?.lastError?.message)) delivered.delete(tabId);
      });
    }
  }
}

// Pages receive the counter without replying, which Chrome reports as a closed
// port. Any other error means the page may have missed it.
function messageReceived(error) {
  return !error || error.includes('message port closed before a response was received');
}

function currentTabUrl(message, sender) {
  return typeof message?.currentUrl === 'string'
    ? message.currentUrl
    : sender?.tab?.url;
}

function uniqueIntegerValues(values) {
  return [...new Set((Array.isArray(values) ? values : [])
    .map((value) => Number(value))
    .filter((value) => Number.isInteger(value)))];
}
