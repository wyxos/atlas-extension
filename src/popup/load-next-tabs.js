import {
  loadNextTabsBatchStorageKey,
  loadNextTabsDefaultLimit,
  loadNextTabsRequestType,
  normalizeLoadNextTabsDelaySeconds,
  normalizeLoadNextTabsLimit,
  stopNextTabsLoadRequestType,
} from '../shared/load-next-tabs-messages.js';

export async function requestNextTabsLoad({
  delaySeconds,
  limit = loadNextTabsDefaultLimit,
  runtime = globalThis.chrome?.runtime,
  tabsApi = globalThis.chrome?.tabs,
} = {}) {
  if (typeof tabsApi?.query !== 'function') {
    return {
      error: 'Chrome tabs API is unavailable.',
      ok: false,
    };
  }

  if (typeof runtime?.sendMessage !== 'function') {
    return { error: 'Chrome runtime API is unavailable.', ok: false };
  }

  const tab = await queryActiveTab({ runtime, tabsApi });

  if (!Number.isInteger(tab?.id) || !Number.isInteger(tab?.windowId)) {
    return {
      error: 'No active tab is available.',
      ok: false,
    };
  }

  return sendBatchRequest(runtime, {
    activeTabId: tab.id,
    delaySeconds: normalizeLoadNextTabsDelaySeconds(delaySeconds),
    limit: normalizeLoadNextTabsLimit(limit),
    type: loadNextTabsRequestType,
    windowId: tab.windowId,
  }, 'The tabs could not be loaded.');
}

export function requestNextTabsStop({ windowId, runtime = globalThis.chrome?.runtime } = {}) {
  return sendBatchRequest(runtime, {
    type: stopNextTabsLoadRequestType,
    windowId,
  }, 'Tab loading could not be stopped.');
}

export function observeNextTabsBatch({
  onChange,
  onError,
  storage = globalThis.chrome?.storage,
  windowsApi = globalThis.chrome?.windows,
}) {
  let key;
  let receivedChange = false;
  let disposed = false;

  function handleStorageChange(changes, areaName) {
    if (disposed || areaName !== 'session' || key === undefined || !changes[key]) return;
    receivedChange = true;
    onChange(changes[key].newValue ?? null);
  }

  storage?.onChanged?.addListener?.(handleStorageChange);
  const ready = (async () => {
    try {
      const current = await windowsApi?.getCurrent();
      if (disposed || !Number.isInteger(current?.id)) return;
      key = loadNextTabsBatchStorageKey(current.id);
      const stored = await storage?.session?.get(key);
      // A reload or Stop may publish a newer state while the initial read is pending.
      if (!disposed && !receivedChange) onChange(stored?.[key] ?? null);
    } catch {
      if (!disposed && !receivedChange) onError('The tab loading status could not be read.');
    }
  })();

  return {
    ready,
    dispose() {
      disposed = true;
      storage?.onChanged?.removeListener?.(handleStorageChange);
    },
  };
}

function queryActiveTab({ runtime, tabsApi }) {
  return new Promise((resolve) => {
    tabsApi.query({ active: true, currentWindow: true }, (tabs) => {
      void runtime?.lastError;
      resolve(tabs?.[0] ?? null);
    });
  });
}

function sendBatchRequest(runtime, message, fallbackError) {
  if (typeof runtime?.sendMessage !== 'function') {
    return Promise.resolve({ error: 'Chrome runtime API is unavailable.', ok: false });
  }

  return new Promise((resolve) => {
    runtime.sendMessage(message, (response) => {
      const error = runtime?.lastError?.message;

      if (error) {
        resolve({ error, ok: false });

        return;
      }

      if (response?.ok !== true || response.payload?.accepted !== true) {
        resolve({
          error: response?.error ?? fallbackError,
          ok: false,
        });

        return;
      }

      resolve({ ok: true });
    });
  });
}
