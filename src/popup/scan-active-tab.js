const manualScanMessage = { type: 'atlas-extension.manual-scan' };

export async function requestActiveTabScan({
  runtime = globalThis.chrome?.runtime,
  tabsApi = globalThis.chrome?.tabs,
} = {}) {
  if (typeof tabsApi?.query !== 'function') {
    return {
      error: 'Chrome tabs API is unavailable.',
      ok: false,
    };
  }

  const tab = await queryActiveTab({ runtime, tabsApi });

  if (!Number.isInteger(tab?.id)) {
    return {
      error: 'No active tab is available.',
      ok: false,
    };
  }

  if (typeof tabsApi.sendMessage !== 'function') {
    return {
      error: 'Chrome tabs API is unavailable.',
      ok: false,
    };
  }

  return sendManualScanMessage({ runtime, tabId: tab.id, tabsApi });
}

export function queryActiveTab({ runtime = globalThis.chrome?.runtime, tabsApi = globalThis.chrome?.tabs } = {}) {
  if (typeof tabsApi?.query !== 'function') return Promise.resolve(null);
  return new Promise((resolve) => {
    tabsApi.query({ active: true, currentWindow: true }, (tabs) => {
      void runtime?.lastError;
      resolve(tabs?.[0] ?? null);
    });
  });
}

function sendManualScanMessage({ runtime, tabId, tabsApi }) {
  return new Promise((resolve) => {
    const timeout = globalThis.setTimeout(() => resolve({
      ok: false, error: 'The page scan timed out. Try again.',
    }), 5000);
    tabsApi.sendMessage(tabId, manualScanMessage, { frameId: 0 }, (response) => {
      globalThis.clearTimeout(timeout);
      const error = runtime?.lastError?.message;

      if (error) {
        resolve({ error, ok: false });

        return;
      }

      if (response?.ok === false) {
        resolve({
          error: response.error ?? 'The page scan failed.',
          ok: false,
        });

        return;
      }

      if (response?.payload?.scanned !== true) {
        resolve({ error: 'The page did not confirm the scan. Try again.', ok: false });

        return;
      }

      resolve({
        ok: true,
        scanned: response?.payload?.scanned === true,
      });
    });
  });
}
