import assert from 'node:assert/strict';
import test from 'node:test';
import { requestActiveTabScan } from '../src/popup/scan-active-tab.js';

test('popup scan rejects missing or incomplete scan acknowledgements', async () => {
  for (const response of [undefined, {}, { ok: true }, { ok: true, payload: { scanned: false } }]) {
    const result = await requestActiveTabScan({
      tabsApi: {
        query: (_query, callback) => callback([{ id: 42 }]),
        sendMessage: (_tabId, _message, _target, callback) => callback(response),
      },
    });
    assert.deepEqual(result, { ok: false, error: 'The page did not confirm the scan. Try again.' });
  }
});

test('popup scan sends one manual scan request to the main frame of the active tab', async () => {
  const calls = [];
  const tabsApi = {
    query(query, callback) {
      calls.push(['query', query]);
      callback([{ id: 42, url: 'https://www.example.test/post/1' }]);
    },
    sendMessage(tabId, message, target, callback) {
      calls.push(['sendMessage', tabId, message, target]);
      callback({ ok: true, payload: { scanned: true } });
    },
  };

  const result = await requestActiveTabScan({ tabsApi });

  assert.deepEqual(result, { ok: true, scanned: true });
  assert.deepEqual(calls, [
    ['query', { active: true, currentWindow: true }],
    ['sendMessage', 42, { type: 'atlas-extension.manual-scan' }, { frameId: 0 }],
  ]);
});

test('popup scan reports when no active tab can receive the request', async () => {
  const tabsApi = {
    query(_query, callback) {
      callback([{ url: 'https://www.example.test/post/1' }]);
    },
  };

  const result = await requestActiveTabScan({ tabsApi });

  assert.deepEqual(result, {
    error: 'No active tab is available.',
    ok: false,
  });
});

test('popup scan reports content-script messaging errors', async () => {
  const runtime = {};
  const tabsApi = {
    query(_query, callback) {
      callback([{ id: 42 }]);
    },
    sendMessage(_tabId, _message, _target, callback) {
      runtime.lastError = { message: 'Could not establish connection. Receiving end does not exist.' };
      callback();
      delete runtime.lastError;
    },
  };

  const result = await requestActiveTabScan({ runtime, tabsApi });

  assert.deepEqual(result, {
    error: 'Could not establish connection. Receiving end does not exist.',
    ok: false,
  });
});
