import assert from 'node:assert/strict';
import test from 'node:test';
import { createPageExclusionGate } from '../src/background/page-exclusion-gate.js';
import { createPageDesktopApi } from '../src/background/page-desktop-api.js';
import { createOpenTabRegistry } from '../src/background/tab-state.js';
import { createRequestSessionCapture } from '../src/background/request-session-capture.js';

const exactUrl = 'https://home.test/?variant=1#item';
const allowedUrl = 'https://home.test/gallery';
const resourceUrl = 'https://cdn.test/asset.mp4';
const tabId = 8;
const urlRule = { scope: 'url', value: exactUrl };

function fixture({ onTopLocationChanged } = {}) {
  const handlers = {};
  const event = name => ({ addListener: fn => { handlers[name] = fn; } });
  const blocked = [];
  let finishSnapshot;
  let finishRules;
  let changeRules;
  const chromeApi = {
    tabs: {
      onCreated: event('created'), onUpdated: event('updated'), onRemoved: event('removed'),
      query(_query, reply) { finishSnapshot = reply; },
    },
    webNavigation: {
      onCommitted: event('committed'), onHistoryStateUpdated: event('history'), onReferenceFragmentUpdated: event('fragment'),
    },
  };
  const gate = createPageExclusionGate({
    chromeApi, loadRules: () => new Promise(resolve => { finishRules = resolve; }),
    observeRules: callback => { changeRules = callback; },
    onBlocked: (...args) => blocked.push(args),
    onTopLocationChanged,
  });
  return {
    gate, handlers, blocked, changeRules,
    resolve: async (rules, tabs) => {
      await Promise.resolve();
      finishRules(rules);
      finishSnapshot(tabs);
      await gate.ready;
    },
  };
}

const sender = (url, frameId = 0, tabUrl = url) => ({ tab: { id: tabId, url: tabUrl }, frameId, url });
const request = (frameId = 0, url = resourceUrl, type = 'media') => ({ tabId, frameId, url, type });

test('requires rules before recording requests and respects newer tab and rule events than the startup snapshot', async () => {
  const f = fixture();
  assert.equal(f.gate.mayCaptureRequest(request()), false);
  f.handlers.history({ tabId, frameId: 0, url: exactUrl });
  f.changeRules([urlRule]);
  await f.resolve([], [{ id: tabId, url: allowedUrl }]);

  assert.deepEqual(f.blocked, [[tabId, 0]]);
  assert.equal(f.gate.mayCaptureRequest(request()), false);
  assert.equal(f.gate.mayUseSender(sender(allowedUrl)), false);
  assert.equal(f.gate.mayUseSender(sender('chrome-extension://test/options.html', 0, exactUrl)), true);
  f.gate.navigationStarted({ tabId, url: allowedUrl });
  assert.equal(f.gate.mayCaptureRequest(request()), false);
  f.handlers.committed({ tabId, frameId: 0, url: allowedUrl });
  assert.equal(f.gate.mayCaptureRequest(request()), true);
  assert.equal(f.gate.mayCaptureRequest(request(0, 'https://home.test/?variant=1', 'main_frame')), false);
  assert.equal(f.gate.mayUseSender(sender(allowedUrl)), true);
});

test('blocked iframe work does not disable its allowed parent, and pausing or navigating retires pending callers', async () => {
  const f = fixture();
  await f.resolve([urlRule], [{ id: tabId, url: allowedUrl }]);
  const fromParent = f.gate.senderStillAllowed(sender(allowedUrl));
  f.handlers.committed({ tabId, frameId: 4, url: exactUrl });
  assert.equal(fromParent(), true);
  assert.equal(f.gate.mayUseSender(sender(exactUrl, 4, allowedUrl)), false);
  assert.equal(f.gate.mayCaptureRequest(request(4)), false);
  assert.equal(f.gate.mayCaptureRequest(request()), true);

  f.handlers.fragment({ tabId, frameId: 0, url: exactUrl });
  f.handlers.history({ tabId, frameId: 0, url: allowedUrl });
  assert.equal(fromParent(), false);
  assert.deepEqual(f.blocked, [[tabId, 4], [tabId, 0]]);
  const afterUnblock = f.gate.senderStillAllowed(sender(allowedUrl));
  f.handlers.removed(tabId);
  assert.equal(afterUnblock(), false);
});

test('a page blocked while Desktop context resolves cannot send an asset status request', async () => {
  const f = fixture();
  await f.resolve([], [{ id: tabId, url: exactUrl }]);
  let resolveContext;
  let requests = 0;
  const handle = createPageDesktopApi({
    pageExclusions: f.gate,
    desktopRuntime: { requestContext: () => new Promise(resolve => { resolveContext = resolve; }) },
  });
  const result = handle({ type: 'atlas-extension.asset-statuses', assetUrls: [resourceUrl] }, sender(exactUrl));
  f.changeRules([urlRule]);
  f.changeRules([]);
  resolveContext({ transport: { assetStatuses: () => { requests += 1; } } });
  await assert.rejects(result, { code: 'PAGE_EXCLUDED' });
  assert.equal(requests, 0);
});

test('request capture skips denied headers and retires data for an excluded frame independently', () => {
  const callbacks = {};
  const listener = name => ({ addListener: fn => { callbacks[name] = fn; } });
  const capture = createRequestSessionCapture({ mayCaptureRequest: details => details.frameId === 0 });
  capture.bind({ webRequest: { onBeforeSendHeaders: listener('headers'), onResponseStarted: listener('response') } });
  const observe = (id, frameId) => {
    callbacks.headers({ ...request(frameId), requestId: id, method: 'GET', requestHeaders: [{ name: 'authorization', value: 'synthetic' }] });
    callbacks.response({ requestId: id, statusCode: 200 });
  };
  observe('blocked', 4);
  assert.deepEqual(capture.snapshot(tabId, [resourceUrl], { frameId: 4 }), []);
  observe('allowed', 0);
  capture.removeFrame(tabId, 4);
  assert.equal(capture.snapshot(tabId, [resourceUrl], { frameId: 0 }).length, 1);
  capture.removeTab(tabId);
  assert.deepEqual(capture.snapshot(tabId, [resourceUrl]), []);
});

test('page exclusions update same-domain counts without re-registering unaffected tabs', () => {
  let excluded;
  const open = createOpenTabRegistry({ tabAllowed: (_id, url) => url !== excluded });
  open.replaceTabs([
    { id: 1, url: exactUrl, windowId: 7 },
    { id: 2, url: allowedUrl, windowId: 7 },
  ]);
  excluded = exactUrl;
  const changed = open.refreshEligibility();
  assert.deepEqual(changed.windows, [7]);
  assert.equal(open.getTabCounter(1), null);
  assert.deepEqual(open.getTabCounter(2), { domain: 'home.test', sameDomainTabs: 1, totalTabsInWindow: 1 });
  excluded = undefined;
  open.refreshEligibility();
  assert.equal(open.getTabCounter(2).sameDomainTabs, 2);
});

test('browser history events can restore excluded tab counts before any tabs.onUpdated event', async () => {
  const f = fixture({ onTopLocationChanged: (id, url) => open.updateTab(id, url) });
  const open = createOpenTabRegistry({ tabAllowed: f.gate.mayUseTab });
  const tabs = [{ id: tabId, url: exactUrl, windowId: 7 }];
  await f.resolve([urlRule], tabs);
  open.replaceTabs(tabs);
  assert.equal(open.getTabCounter(tabId), null);

  f.handlers.history({ tabId, frameId: 0, url: allowedUrl });
  assert.deepEqual(open.getTabCounter(tabId), { domain: 'home.test', sameDomainTabs: 1, totalTabsInWindow: 1 });
});

test('a same-document navigation can leave an excluded URL even when Chrome reports the original sender URL', async () => {
  const f = fixture();
  await f.resolve([urlRule], [{ id: tabId, url: exactUrl }]);
  const documentId = 'fixture-document';
  f.handlers.committed({ tabId, frameId: 0, url: exactUrl, documentId });
  const page = { ...sender(exactUrl, 0, allowedUrl), documentId };
  assert.equal(f.gate.mayUseSender(page), false);
  f.handlers.history({ tabId, frameId: 0, url: allowedUrl, documentId });
  assert.equal(f.gate.mayUseSender(page), true);
  assert.equal(f.gate.mayUseSender({ ...page, documentId: 'retired-document' }), false);
  f.handlers.history({ tabId, frameId: 0, url: exactUrl, documentId });
  assert.equal(f.gate.mayUseSender(page), false);
});
