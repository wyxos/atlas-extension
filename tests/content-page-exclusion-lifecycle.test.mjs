import assert from 'node:assert/strict';
import test from 'node:test';
import { locationBridgeEventName, startContentRuntime } from '../src/content/content-runtime.js';
import { bindPageExclusionLifecycle } from '../src/content/page-exclusion-lifecycle.js';

const { AbortController, Event, EventTarget } = globalThis;

test('excluded pages start inactive and resume when navigating to an allowed URL', async () => {
  const page = new EventTarget();
  page.location = { href: 'https://example.test/' };
  const calls = [];
  const stopWatching = bindPageExclusionLifecycle({
    windowContext: page,
    load: async () => [{ scope: 'url', value: 'https://example.test/' }],
    observe: () => () => calls.push('unwatch'),
    start: () => { calls.push('start'); return () => calls.push('stop'); },
  });
  await Promise.resolve();
  assert.deepEqual(calls, []);
  page.location.href = 'https://example.test/gallery';
  page.dispatchEvent(new Event(locationBridgeEventName));
  page.dispatchEvent(new Event('pageshow'));
  assert.deepEqual(calls, ['start']);
  page.location.href = 'https://example.test/';
  page.dispatchEvent(new Event('popstate'));
  assert.deepEqual(calls, ['start', 'stop']);
  stopWatching();
  assert.deepEqual(calls, ['start', 'stop', 'unwatch']);
});

test('a live domain exclusion wins over an older startup read and can be lifted', async () => {
  const page = new EventTarget();
  page.location = { href: 'https://sub.example.test/gallery' };
  const init = Promise.withResolvers();
  const calls = [];
  let applyRules;
  const cleanup = bindPageExclusionLifecycle({
    windowContext: page,
    load: () => init.promise,
    observe: onChange => { applyRules = onChange; },
    start: () => { calls.push('start'); return () => calls.push('stop'); },
  });
  applyRules([{ scope: 'domain', value: 'example.test' }]);
  init.resolve([]);
  await Promise.resolve();
  assert.deepEqual(calls, []);
  applyRules([]);
  assert.deepEqual(calls, ['start']);
  applyRules([{ scope: 'domain', value: 'example.test' }]);
  assert.deepEqual(calls, ['start', 'stop']);
  cleanup();
});

test('pausing the page runtime removes listeners before its initial scan can run', async (t) => {
  const originals = { document: globalThis.document, window: globalThis.window,
    chrome: globalThis.chrome, MutationObserver: globalThis.MutationObserver };
  t.after(() => Object.assign(globalThis, originals));
  const messages = new Set();
  const calls = [];
  const gate = Promise.withResolvers();
  const activity = new AbortController();
  globalThis.window = new EventTarget();
  globalThis.window.history = { pushState() {}, replaceState() {} };
  globalThis.document = new EventTarget();
  globalThis.document.documentElement = {};
  globalThis.MutationObserver = class {
    observe() { calls.push('observe'); }
    disconnect() { calls.push('disconnect'); }
  };
  globalThis.chrome = { runtime: { onMessage: {
    addListener: listener => messages.add(listener),
    removeListener: listener => messages.delete(listener),
  } } };
  startContentRuntime({
    handleAssetShortcut: () => calls.push('shortcut'),
    referrerBadges: {},
    referrerOpenGuard: { handleBrowserEvent() {} },
    scanAssets: () => calls.push('scan'),
    signal: activity.signal,
    waitForInitialDomMutationWindow: () => gate.promise,
  });
  assert.ok(messages.size > 0);
  activity.abort();
  gate.resolve();
  await gate.promise;
  globalThis.window.dispatchEvent(new Event('click'));
  assert.equal(messages.size, 0);
  assert.deepEqual(calls, ['disconnect']);
});
