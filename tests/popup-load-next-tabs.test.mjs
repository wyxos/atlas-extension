import assert from 'node:assert/strict';
import test from 'node:test';

import {
  loadNextTabsBatchStorageKey,
  loadNextTabsRequestType,
  stopNextTabsLoadRequestType,
} from '../src/shared/load-next-tabs-messages.js';
import { observeNextTabsBatch, requestNextTabsLoad, requestNextTabsStop } from '../src/popup/load-next-tabs.js';

test('popup asks the background worker to load tabs after the current active tab', async () => {
  const calls = [];
  const tabsApi = {
    query(query, callback) {
      calls.push(['query', query]);
      callback([{ id: 42, windowId: 7 }]);
    },
  };
  const runtime = {
    sendMessage(message, callback) {
      calls.push(['sendMessage', message]);
      callback({ ok: true, payload: { accepted: true } });
    },
  };

  const result = await requestNextTabsLoad({ runtime, tabsApi });

  assert.deepEqual(result, { ok: true });
  assert.deepEqual(calls, [
    ['query', { active: true, currentWindow: true }],
    ['sendMessage', {
      activeTabId: 42,
      delaySeconds: 2,
      limit: 10,
      type: loadNextTabsRequestType,
      windowId: 7,
    }],
  ]);
});

test('popup forwards the custom tab count and delay to the background worker', async () => {
  const calls = [];
  const tabsApi = {
    query(query, callback) {
      calls.push(['query', query]);
      callback([{ id: 42, windowId: 7 }]);
    },
  };
  const runtime = {
    sendMessage(message, callback) {
      calls.push(['sendMessage', message]);
      callback({ ok: true, payload: { accepted: true } });
    },
  };

  const result = await requestNextTabsLoad({ delaySeconds: 120, limit: 12, runtime, tabsApi });

  assert.deepEqual(result, { ok: true });
  assert.deepEqual(calls[1], ['sendMessage', {
    activeTabId: 42,
    delaySeconds: 120,
    limit: 12,
    type: loadNextTabsRequestType,
    windowId: 7,
  }]);
});

test('popup requests Stop for the window with the running batch', async () => {
  const result = await requestNextTabsStop({
    windowId: 7,
    runtime: {
      sendMessage(message, callback) {
        assert.deepEqual(message, { type: stopNextTabsLoadRequestType, windowId: 7 });
        callback({ ok: true, payload: { accepted: true } });
      },
    },
  });
  assert.deepEqual(result, { ok: true });
});

test('popup restores the running batch for its own window when reopened', async () => {
  const key = loadNextTabsBatchStorageKey(7);
  const batch = { windowId: 7, phase: 'running', total: 2, reloaded: 1, failed: 0 };
  const batches = [];
  const observer = observeNextTabsBatch({
    windowsApi: { getCurrent: async () => ({ id: 7 }) },
    storage: { session: { async get(requestedKey) {
      assert.equal(requestedKey, key);
      return { [key]: batch };
    } } },
    onChange: (value) => batches.push(value),
    onError: assert.fail,
  });
  await observer.ready;
  assert.deepEqual(batches, [batch]);
  observer.dispose();
});

test('popup ignores other windows and lets a newer batch event win over the initial read', async () => {
  const key = loadNextTabsBatchStorageKey(7);
  const batches = [];
  let listener;
  const observer = observeNextTabsBatch({
    windowsApi: { getCurrent: async () => ({ id: 7 }) },
    storage: {
      session: {
        async get() {
          listener({ [loadNextTabsBatchStorageKey(8)]: { newValue: { windowId: 8 } } }, 'session');
          listener({ [key]: { newValue: { phase: 'stopped' } } }, 'local');
          listener({ [key]: { newValue: { phase: 'stopped' } } }, 'session');
          return { [key]: { phase: 'running' } };
        },
      },
      onChanged: {
        addListener(callback) { listener = callback; },
        removeListener(callback) { assert.equal(callback, listener); },
      },
    },
    onChange: (value) => batches.push(value),
    onError: assert.fail,
  });
  await observer.ready;
  observer.dispose();
  listener({ [key]: { newValue: { phase: 'running' } } }, 'session');
  assert.deepEqual(batches, [{ phase: 'stopped' }]);
});

test('popup reports when no active tab is available', async () => {
  const runtime = {
    sendMessage() {},
  };
  const tabsApi = {
    query(_query, callback) {
      callback([]);
    },
  };

  const result = await requestNextTabsLoad({ runtime, tabsApi });

  assert.deepEqual(result, {
    error: 'No active tab is available.',
    ok: false,
  });
});
