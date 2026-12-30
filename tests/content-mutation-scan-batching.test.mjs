import assert from 'node:assert/strict';
import test from 'node:test';

import { startContentRuntime } from '../src/content/content-runtime.js';

test('groups page changes into one scan of each changed part', async () => {
  const names = ['document', 'window', 'chrome', 'MutationObserver'];
  const previous = Object.fromEntries(names.map(name => [name, globalThis[name]]));
  const timers = [];
  const scans = [];
  const removals = [];
  const controller = new globalThis.AbortController();
  let notify;

  globalThis.MutationObserver = class {
    constructor(callback) { notify = callback; }
    observe() {}
    disconnect() {}
  };
  globalThis.window = {
    addEventListener() {}, clearTimeout() {}, history: { pushState() {}, replaceState() {} },
    setTimeout: callback => timers.push(callback),
  };
  globalThis.document = { documentElement: {} };
  globalThis.chrome = undefined;

  try {
    startContentRuntime({
      getOpenReferrerCounts: () => ({}), handleAssetShortcut() {}, mergeOpenReferrerCounts() {},
      onDomRemoved: () => removals.push('removed'),
      referrerBadges: { updateByDownloadEvent() {}, updateOpenCounts() {} },
      referrerOpenGuard: { handleBrowserEvent() {} },
      scanAssets: root => { if (root) scans.push(root.id); },
      schedulePositionUpdate() {}, signal: controller.signal, updateBadgeStateBySource() {},
      waitForInitialDomMutationWindow: () => Promise.resolve(),
    });
    await new Promise(resolve => globalThis.setImmediate(resolve));

    const feed = { id: 'feed', isConnected: true };
    const card = { id: 'card', isConnected: true, parentElement: feed };
    const image = { id: 'image', isConnected: true, parentElement: card };
    const other = { id: 'other', isConnected: true };
    const style = target => ({ type: 'attributes', target });
    const added = (...addedNodes) => ({ type: 'childList', addedNodes, removedNodes: [{}] });

    notify([style(image), style(image), added(image, { nodeType: 3 })]);
    notify([style(image), added(other, { id: 'gone', isConnected: false }), added()]);
    assert.deepEqual(scans, []);
    assert.equal(timers.length, 1);
    assert.equal(removals.length, 2);

    timers.shift()();
    assert.deepEqual(scans, ['card', 'other']);

    notify([style(image)]);
    controller.abort();
    timers.shift()();
    assert.deepEqual(scans, ['card', 'other']);
  } finally {
    Object.assign(globalThis, previous);
  }
});
