import { normalizeLoadNextTabsLimit } from '../shared/load-next-tabs-messages.js';
import { paceTabReload } from './tab-reload-pacing.js';

export async function selectNextTabIds({
  activeTabId = null,
  limit,
  runtime,
  tabAllowed = () => true,
  tabsApi,
  windowId,
}) {
  if (
    typeof tabsApi?.query !== 'function'
    || typeof tabsApi?.reload !== 'function'
  ) {
    throw new Error('Chrome tabs API is unavailable.');
  }

  const tabs = await queryTabs({ runtime, tabsApi, windowId });
  const activeTab = findActiveTab(tabs, activeTabId);

  if (!Number.isInteger(activeTab?.id) || !Number.isInteger(activeTab?.index)) {
    throw new Error('No active tab is available.');
  }

  return tabs
    .filter((tab) => Number.isInteger(tab?.id) && Number.isInteger(tab?.index))
    .filter((tab) => tab.id !== activeTab.id && tab.index > activeTab.index)
    .filter(tabAllowed)
    .sort((left, right) => left.index - right.index)
    .slice(0, normalizeLoadNextTabsLimit(limit))
    .map((tab) => tab.id);
}

export async function reloadNextTab({ runtime, tabId, tabsApi, delayMs, tabAllowed = () => true }) {
  try {
    return await paceTabReload({ tabsApi, delayMs }, async () => {
      if (!tabAllowed({ id: tabId })) return false;
      await reloadTab({ runtime, tabId, tabsApi });
      return true;
    });
  } catch {
    return false;
  }
}

function queryTabs({ runtime, tabsApi, windowId }) {
  const query = Number.isInteger(windowId) ? { windowId } : { currentWindow: true };

  return new Promise((resolve, reject) => {
    tabsApi.query(query, (tabs) => {
      const error = runtime?.lastError?.message;

      if (error) {
        reject(new Error(error));

        return;
      }

      resolve(Array.isArray(tabs) ? tabs : []);
    });
  });
}

function reloadTab({ runtime, tabId, tabsApi }) {
  return new Promise((resolve, reject) => {
    const callback = () => {
      const error = runtime?.lastError?.message;

      if (error) {
        reject(new Error(error));

        return;
      }

      resolve();
    };

    if (tabsApi.reload.length >= 3) {
      tabsApi.reload(tabId, {}, callback);

      return;
    }

    tabsApi.reload(tabId, callback);
  });
}

function findActiveTab(tabs, activeTabId) {
  const normalizedActiveTabId = activeTabId === null ? NaN : Number(activeTabId);

  if (Number.isInteger(normalizedActiveTabId)) {
    const activeTab = tabs.find((tab) => tab?.id === normalizedActiveTabId);

    return activeTab ?? null;
  }

  return tabs.find((tab) => tab?.active === true) ?? null;
}
