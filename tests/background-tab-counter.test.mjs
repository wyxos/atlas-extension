import assert from 'node:assert/strict';
import test from 'node:test';

import {
  broadcastTabCounterSnapshots,
  handleTabCounterSnapshotRequest,
} from '../src/background/tab-counter.js';
import { createOpenTabRegistry } from '../src/background/tab-state.js';
import {
  tabCounterChangedMessageType,
  tabCounterSnapshotRequestType,
} from '../src/shared/tab-counter-messages.js';

test('tab counter snapshot requests update the sender tab before counting', () => {
  const registry = createOpenTabRegistry();

  registry.replaceTabs([
    { id: 1, url: 'https://old.example.test/page', windowId: 7 },
    { id: 2, url: 'https://example.test/other', windowId: 7 },
    { id: 3, url: 'chrome://extensions/', windowId: 7 },
  ]);

  const payload = handleTabCounterSnapshotRequest({
    message: {
      currentUrl: 'https://www.example.test/current',
      type: tabCounterSnapshotRequestType,
    },
    openTabs: registry,
    sender: {
      tab: {
        id: 1,
        windowId: 7,
      },
    },
  });

  assert.deepEqual(payload, {
    domain: 'example.test',
    sameDomainTabs: 2,
    totalTabsInWindow: 3,
  });
});

test('tab counter broadcasts per-tab snapshots to promptable tabs in affected windows', () => {
  const registry = createOpenTabRegistry();
  const sent = [];

  registry.replaceTabs([
    { id: 1, url: 'https://www.example.test/page', windowId: 7 },
    { id: 2, url: 'https://example.test/other', windowId: 7 },
    { id: 3, url: 'https://other.test/page', windowId: 7 },
    { id: 4, url: 'brave://extensions/', windowId: 7 },
    { id: 5, url: 'https://example.test/window-two', windowId: 8 },
  ]);

  broadcastTabCounterSnapshots({
    openTabs: registry,
    tabsApi: {
      sendMessage(tabId, message, callback) {
        sent.push([tabId, message]);
        callback();
      },
    },
    windowIds: [7],
  });

  assert.deepEqual(sent, [
    [1, {
      payload: {
        domain: 'example.test',
        sameDomainTabs: 2,
        totalTabsInWindow: 4,
      },
      type: tabCounterChangedMessageType,
    }],
    [2, {
      payload: {
        domain: 'example.test',
        sameDomainTabs: 2,
        totalTabsInWindow: 4,
      },
      type: tabCounterChangedMessageType,
    }],
    [3, {
      payload: {
        domain: 'other.test',
        sameDomainTabs: 1,
        totalTabsInWindow: 4,
      },
      type: tabCounterChangedMessageType,
    }],
  ]);
});

function broadcastFixture(t, tabs) {
  const registry = createOpenTabRegistry();
  const delivered = new Map();
  const blocked = new Set();
  const errors = new Map();
  const previousChrome = globalThis.chrome;
  t.after(() => { globalThis.chrome = previousChrome; });
  registry.replaceTabs(tabs);
  return {
    blocked, delivered, errors, registry,
    // Returns the tabs that were sent a counter, with the text each would show.
    broadcast(...windowIds) {
      const sent = {};
      broadcastTabCounterSnapshots({ delivered, openTabs: registry, windowIds,
        tabAllowed: tabId => !blocked.has(tabId),
        tabsApi: { sendMessage(tabId, { payload }, callback) {
          sent[tabId] = `${payload.sameDomainTabs} / ${payload.totalTabsInWindow}`;
          const message = errors.has(tabId) ? errors.get(tabId)
            : 'The message port closed before a response was received.';
          globalThis.chrome = { runtime: { lastError: message ? { message } : undefined } };
          callback();
          globalThis.chrome = previousChrome;
        } } });
      return sent;
    },
  };
}

const windowTabs = [
  { id: 1, url: 'https://example.test/gallery', windowId: 7 },
  { id: 2, url: 'https://example.test/other', windowId: 7 },
  { id: 3, url: 'https://other.test/page', windowId: 7 },
];

test('tab counters are sent again only to tabs whose numbers changed', (t) => {
  const { broadcast, registry } = broadcastFixture(t, windowTabs);
  assert.deepEqual(broadcast(7), { 1: '2 / 3', 2: '2 / 3', 3: '1 / 3' });

  for (let file = 1; file <= 5; file += 1) {
    registry.updateTab(1, `https://example.test/gallery?file=${file}`, { windowId: 7 });
    assert.deepEqual(broadcast(7), {});
  }

  registry.updateTab(1, 'https://new.test/', { windowId: 7 });
  assert.deepEqual(broadcast(7), { 1: '1 / 3', 2: '1 / 3' });
  registry.updateTab(4, 'https://fourth.test/', { windowId: 7 });
  assert.deepEqual(broadcast(7), { 1: '1 / 4', 2: '1 / 4', 3: '1 / 4', 4: '1 / 4' });
  registry.removeTab(4);
  assert.deepEqual(broadcast(7), { 1: '1 / 3', 2: '1 / 3', 3: '1 / 3' });
  registry.moveTab(3, 8);
  assert.deepEqual(broadcast(7, 8), { 1: '1 / 2', 2: '1 / 2', 3: '1 / 1' });
});

test('a domain change is sent even when both numbers stay the same', (t) => {
  const { broadcast, registry } = broadcastFixture(t, windowTabs);
  broadcast(7);
  registry.updateTab(3, 'https://renamed.test/', { windowId: 7 });
  assert.deepEqual(broadcast(7), { 3: '1 / 3' });
});

test('a tab that missed its counter is sent it again until it arrives', (t) => {
  const { broadcast, errors } = broadcastFixture(t, windowTabs);
  errors.set(2, 'Could not establish connection. Receiving end does not exist.');
  errors.set(3, undefined);
  broadcast(7);
  assert.deepEqual(broadcast(7), { 2: '2 / 3' });
  errors.delete(2);
  assert.deepEqual(broadcast(7), { 2: '2 / 3' });
  assert.deepEqual(broadcast(7), {});
});

test('a tab is told its counter again after its page asks for it or stops being excluded', (t) => {
  const { blocked, broadcast, delivered } = broadcastFixture(t, windowTabs);
  broadcast(7);
  delivered.delete(1);
  assert.deepEqual(broadcast(7), { 1: '2 / 3' });
  blocked.add(2);
  assert.deepEqual(broadcast(7), {});
  blocked.delete(2);
  assert.deepEqual(broadcast(7), { 2: '2 / 3' });
});
