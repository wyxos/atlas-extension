import {
  extensionReloadAllTabsRequestType,
  extensionReloadNoticeStorageKey,
  extensionReloadRequestType,
} from '../shared/extension-reload-messages.js';
import {
  isLoadedExtensionTab,
  queryExtensionTabs,
} from './extension-tabs.js';
import { settleScriptExecution } from './extension-script-execution.js';
import { showExtensionReloadNotice } from './extension-reload-notice.js';

export {
  showExtensionReloadNotice,
  extensionReloadAllTabsRequestType,
  extensionReloadNoticeStorageKey,
  extensionReloadRequestType,
};

const activeDeliveries = new Map();
const defaultInjectionTimeoutMs = 3000;
export async function handleExtensionReloadRequest({
  now = Date.now,
  runtime = globalThis.chrome?.runtime,
  setTimeout = globalThis.setTimeout,
  storageArea = globalThis.chrome?.storage?.local,
  tabAllowed = () => true,
  tabsApi = globalThis.chrome?.tabs,
} = {}) {
  if (typeof runtime?.reload !== 'function') {
    throw new Error('Chrome runtime reload API is unavailable.');
  }

  if (typeof storageArea?.set !== 'function') {
    throw new Error('Chrome storage API is unavailable.');
  }

  await storePendingReloadNotice({ now, runtime, storageArea, tabAllowed, tabsApi });
  setTimeout(() => runtime.reload(), 0);

  return { reloading: true };
}

export async function handleExtensionReloadUpdate({
  details = {},
  now = Date.now,
  runtime = globalThis.chrome?.runtime,
  scriptingApi = globalThis.chrome?.scripting,
  storageArea = globalThis.chrome?.storage?.local,
  tabAllowed = () => true,
  tabsApi = globalThis.chrome?.tabs,
} = {}) {
  if (details?.reason !== 'update' || typeof storageArea?.set !== 'function') {
    return {
      notified: 0,
      prompted: false,
      recorded: false,
    };
  }

  const notice = await storePendingReloadNotice({ now, runtime, storageArea, tabAllowed, tabsApi });

  return {
    ...await deliverPendingExtensionReloadNotice({
      notice,
      scriptingApi,
      storageArea,
      tabAllowed,
      tabsApi,
    }),
    recorded: true,
  };
}

export async function deliverPendingExtensionReloadNotice(options = {}) {
  const storageArea = options.storageArea ?? globalThis.chrome?.storage?.local;
  const notice = options.notice ?? await readPendingNotice(storageArea);

  if (notice === null) {
    return {
      notified: 0,
      prompted: false,
    };
  }

  const deliveryKey = reloadNoticeDeliveryKey(notice);
  const existingDelivery = activeDeliveries.get(deliveryKey);

  if (existingDelivery) {
    return existingDelivery;
  }

  const delivery = deliverPendingExtensionReloadNoticeOnce({
    ...options,
    notice,
    storageArea,
  });

  activeDeliveries.set(deliveryKey, delivery);

  try {
    return await delivery;
  } finally {
    if (activeDeliveries.get(deliveryKey) === delivery) {
      activeDeliveries.delete(deliveryKey);
    }
  }
}

export function bindPendingExtensionReloadNoticeDelivery({
  deliver = deliverPendingExtensionReloadNotice,
  tabsApi = globalThis.chrome?.tabs,
  windowsApi = globalThis.chrome?.windows,
} = {}) {
  const retryDelivery = () => {
    void Promise.resolve(deliver()).catch(() => {});
  };

  tabsApi?.onActivated?.addListener?.(retryDelivery);
  tabsApi?.onUpdated?.addListener?.((_tabId, changeInfo, tab) => {
    if (
      tab?.active === true
      && (changeInfo?.status === 'complete' || typeof changeInfo?.url === 'string')
    ) {
      retryDelivery();
    }
  });
  windowsApi?.onFocusChanged?.addListener?.(retryDelivery);
}

async function deliverPendingExtensionReloadNoticeOnce({
  clearTimeout = globalThis.clearTimeout,
  injectionTimeoutMs = defaultInjectionTimeoutMs,
  notice,
  scriptingApi = globalThis.chrome?.scripting,
  setTimeout = globalThis.setTimeout,
  storageArea = globalThis.chrome?.storage?.local,
  tabAllowed = () => true,
  tabsApi = globalThis.chrome?.tabs,
} = {}) {
  const tabs = await queryExtensionTabs(tabsApi, {});
  const tabsById = new Map(tabs.map((tab) => [tab.id, tab]));
  const pendingTabIds = notice.pendingTabIds
    ?? tabs.filter(isLoadedExtensionTab).map((tab) => tab.id);
  const targetTabIds = pendingTabIds.filter(tabId => {
    const tab = tabsById.get(tabId);
    return isLoadedExtensionTab(tab) && tabAllowed(tab);
  });
  const deliveryResults = await Promise.all(targetTabIds.map(async (tabId) => ({
    delivered: await injectReloadNotice({
      clearTimeout,
      injectionTimeoutMs,
      notice,
      scriptingApi,
      setTimeout,
      tabId,
    }),
    tabId,
  })));
  const remainingTabIds = deliveryResults
    .filter(({ delivered }) => !delivered)
    .map(({ tabId }) => tabId);
  const notified = deliveryResults.length - remainingTabIds.length;

  await reconcilePendingNotice({ notice, remainingTabIds, storageArea });

  if (notified === 0) {
    return {
      notified: 0,
      prompted: false,
    };
  }

  return {
    notified,
    prompted: true,
  };
}

async function readPendingNotice(storageArea) {
  if (typeof storageArea?.get !== 'function') {
    return null;
  }

  const stored = await readStorageValue(storageArea, extensionReloadNoticeStorageKey);
  const value = stored[extensionReloadNoticeStorageKey];

  if (!value || typeof value !== 'object') {
    return null;
  }

  return {
    createdAt: Number.isFinite(value.createdAt) ? value.createdAt : null,
    pendingTabIds: normalizeTabIds(value.pendingTabIds),
    version: normalizeVersion(value.version),
  };
}

async function storePendingReloadNotice({ now, runtime, storageArea, tabAllowed, tabsApi }) {
  const tabs = await queryExtensionTabs(tabsApi, {});
  const notice = {
    createdAt: now(),
    pendingTabIds: tabs.filter(isLoadedExtensionTab).filter(tabAllowed).map(tab => tab.id),
    version: normalizeVersion(runtime?.getManifest?.().version),
  };

  await setStorageValues(storageArea, {
    [extensionReloadNoticeStorageKey]: notice,
  });
  return notice;
}

async function injectReloadNotice({
  clearTimeout,
  injectionTimeoutMs,
  notice,
  scriptingApi,
  setTimeout,
  tabId,
}) {
  if (typeof scriptingApi?.executeScript !== 'function') {
    return false;
  }

  try {
    const execution = scriptingApi.executeScript({
      args: [{ version: notice.version }, extensionReloadAllTabsRequestType],
      func: showExtensionReloadNotice,
      target: { tabId },
    });

    return await settleScriptExecution({
      clearTimeout,
      execution,
      setTimeout,
      timeoutMs: injectionTimeoutMs,
    });
  } catch {
    return false;
  }
}

async function reconcilePendingNotice({ notice, remainingTabIds, storageArea }) {
  const currentNotice = await readPendingNotice(storageArea);

  if (reloadNoticeDeliveryKey(currentNotice) !== reloadNoticeDeliveryKey(notice)) {
    return;
  }

  if (remainingTabIds.length === 0) {
    await removeStorageValue(storageArea, extensionReloadNoticeStorageKey);

    return;
  }

  await setStorageValues(storageArea, {
    [extensionReloadNoticeStorageKey]: {
      createdAt: notice.createdAt,
      pendingTabIds: remainingTabIds,
      version: notice.version,
    },
  });
}

function reloadNoticeDeliveryKey(notice) {
  if (notice === null || typeof notice !== 'object') {
    return null;
  }

  return `${notice.createdAt ?? 'unknown'}:${notice.version ?? 'unknown'}`;
}

async function readStorageValue(storageArea, key) {
  if (storageArea.get.length >= 2) {
    return new Promise((resolve) => {
      storageArea.get(key, (result) => resolve(result ?? {}));
    });
  }

  return await storageArea.get(key) ?? {};
}

async function removeStorageValue(storageArea, key) {
  if (typeof storageArea?.remove !== 'function') {
    return;
  }

  if (storageArea.remove.length >= 2) {
    await new Promise((resolve) => {
      storageArea.remove(key, resolve);
    });

    return;
  }

  await storageArea.remove(key);
}

async function setStorageValues(storageArea, values) {
  if (storageArea.set.length >= 2) {
    await new Promise((resolve) => {
      storageArea.set(values, resolve);
    });

    return;
  }

  await storageArea.set(values);
}

function normalizeVersion(value) {
  return typeof value === 'string' && value.trim() !== ''
    ? value.trim()
    : null;
}

function normalizeTabIds(value) {
  if (!Array.isArray(value)) {
    return null;
  }

  return [...new Set(value.filter((tabId) => Number.isInteger(tabId)))];
}
