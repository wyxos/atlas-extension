const requestIdPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const maxRememberedRequests = 256;

export function createRootTabOpener({
  runtime = globalThis.chrome?.runtime,
  tabsApi = globalThis.chrome?.tabs,
} = {}) {
  const opened = new Map();
  let pending = null;

  async function open(frame, canContinue = () => true) {
    if (!validRootTabRequest(frame)) return false;
    if (opened.has(frame.requestId)) return opened.get(frame.requestId) === frame.url;
    if (pending) {
      return pending.id === frame.requestId && pending.url === frame.url ? pending.result : false;
    }
    const result = openRootTab({ runtime, tabsApi, url: frame.url, canContinue });
    pending = { id: frame.requestId, url: frame.url, result };
    try {
      const succeeded = await result;
      if (succeeded) {
        opened.set(frame.requestId, frame.url);
        if (opened.size > maxRememberedRequests) opened.delete(opened.keys().next().value);
      }
      return succeeded;
    } finally {
      pending = null;
    }
  }

  return { open };
}

export function validRootTabRequest(frame) {
  if (!frame || frame.type !== 'browser.root_tab.open'
    || !requestIdPattern.test(frame.requestId ?? '')
    || typeof frame.url !== 'string' || frame.url.length > 32768
    || Object.keys(frame).some((key) => !['type', 'requestId', 'url'].includes(key))) return false;
  try {
    const url = new URL(frame.url);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password;
  } catch {
    return false;
  }
}

async function openRootTab({ runtime, tabsApi, url, canContinue }) {
  if (typeof tabsApi?.query !== 'function' || typeof tabsApi?.create !== 'function') return false;
  if (!canContinue()) return false;
  try {
    const tabs = await new Promise((resolve) => {
      tabsApi.query({ lastFocusedWindow: true, windowType: 'normal' }, (values) => {
        resolve(runtime?.lastError ? [] : Array.isArray(values) ? values : []);
      });
    });
    const windowId = tabs.find((tab) => Number.isInteger(tab?.windowId))?.windowId;
    if (!Number.isInteger(windowId) || !canContinue()) return false;
    return await new Promise((resolve) => {
      // Brave attaches tabs to trees through opener relationships. Explicit end
      // placement without an opener creates an independent root tab. Chrome
      // clamps this index to the current end, avoiding a query/create race.
      tabsApi.create({ active: false, index: 2147483647, url, windowId }, (tab) => {
        resolve(!runtime?.lastError && Number.isInteger(tab?.id));
      });
    });
  } catch {
    return false;
  }
}
