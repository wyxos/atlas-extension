import assert from 'node:assert/strict';
import test from 'node:test';
import { createRootTabOpener } from '../src/background/root-tab-opener.js';

const request = (changes = {}) => ({ type: 'browser.root_tab.open', requestId: '71388238-f0bf-4060-a071-96a2c4b13f03', url: 'https://example.test/source/1', ...changes });
const flush = () => new Promise((resolve) => globalThis.setImmediate(resolve));

function fixture() {
  const calls = [];
  const runtime = {};
  const tabsApi = {
    query(query, callback) { calls.push(['query', query]); callback([{ id: 99, index: 3, windowId: 8 }]); },
    create(options, callback) { calls.push(['create', options]); callback({ id: 100 }); },
  };
  return { calls, runtime, tabsApi, opener: createRootTabOpener({ runtime, tabsApi }) };
}

test('creates independent background tabs at the clamped end of the last focused normal window', async () => {
  const f = fixture();
  assert.equal(await f.opener.open(request()), true);
  assert.deepEqual(f.calls, [
    ['query', { lastFocusedWindow: true, windowType: 'normal' }],
    ['create', { active: false, index: 2147483647, url: request().url, windowId: 8 }],
  ]);
});

test('rejects malformed and non-HTTP commands without reading or creating browser tabs', async () => {
  const f = fixture();
  for (const frame of [null, {}, request({ requestId: 'invalid' }), request({ url: 'file:///private' }),
    request({ url: 'javascript:alert(1)' }), request({ url: 'https://user:password@example.test/' }),
    request({ sequence: 8 }), request({ extra: true }), request({ url: 'x'.repeat(32769) })]) {
    assert.equal(await f.opener.open(frame), false);
  }
  assert.deepEqual(f.calls, []);
});

test('deduplicates concurrent and completed successes and refuses conflicting or concurrent other requests', async () => {
  const f = fixture();
  let finish;
  f.tabsApi.create = (options, callback) => { f.calls.push(['create', options]); finish = callback; };
  const first = f.opener.open(request());
  const duplicate = f.opener.open(request());
  await flush();
  assert.equal(await f.opener.open(request({ requestId: 'cde5d9b7-26b0-4ed0-ac3c-60cf4c7b1644' })), false);
  finish({ id: 100 });
  assert.deepEqual(await Promise.all([first, duplicate]), [true, true]);
  assert.equal(await f.opener.open(request()), true);
  assert.equal(await f.opener.open(request({ url: 'https://example.test/other' })), false);
  assert.equal(f.calls.filter(([type]) => type === 'create').length, 1);
});

test('known creation failures release the request for a safe retry', async () => {
  const f = fixture();
  const create = f.tabsApi.create;
  f.tabsApi.create = (_options, callback) => {
    f.runtime.lastError = { message: 'Synthetic private detail' };
    callback();
    delete f.runtime.lastError;
  };
  assert.equal(await f.opener.open(request()), false);
  f.tabsApi.create = create;
  assert.equal(await f.opener.open(request()), true);
});

test('does not create a tab if the socket closes while resolving its target window', async () => {
  const f = fixture();
  let finish;
  f.tabsApi.query = (_query, callback) => { finish = callback; };
  let connected = true;
  const pending = f.opener.open(request(), () => connected);
  connected = false;
  finish([{ windowId: 8 }]);
  assert.equal(await pending, false);
  assert.deepEqual(f.calls, []);
});
