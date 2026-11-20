import assert from 'node:assert/strict';
import test from 'node:test';
import { loadNextTabsFromActive } from '../src/background/load-next-tabs.js';
import { reloadAllExtensionTabs } from '../src/background/extension-tabs.js';
import { paceTabReload } from '../src/background/tab-reload-pacing.js';

const flush = () => new Promise((resolve) => globalThis.setImmediate(resolve));

test('next-tab loads accept a fractional delay and zero while still reloading in order', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 0 });

  for (const delaySeconds of [0.6, 0]) {
    const start = Date.now();
    const calls = [];
    const tabsApi = {
      query(_query, callback) {
        callback([1, 2, 3].map((id) => ({ id, index: id - 1, active: id === 1 })));
      },
      reload(id, _options, callback) { calls.push([id, Date.now() - start]); callback(); },
    };
    const done = loadNextTabsFromActive({ tabsApi, runtime: {}, delaySeconds });
    await flush();
    if (delaySeconds > 0) {
      assert.deepEqual(calls, [[2, 0]]);
      t.mock.timers.tick(599);
      await flush();
      assert.deepEqual(calls, [[2, 0]]);
      t.mock.timers.tick(1);
    }
    await flush();
    assert.deepEqual(calls, [[2, 0], [3, delaySeconds * 1000]]);
    await done;
  }
});

test('both actions share a two-second cooldown when requested together', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 0 });
  const calls = [];
  const tabsApi = {
    query(_query, callback) {
      callback([1, 2].map((id) => ({ id, index: id - 1, active: id === 1, status: 'complete', url: 'https://example.test/' })));
    },
    reload(id, _options, callback) { calls.push([id, Date.now()]); callback(); },
  };
  const next = loadNextTabsFromActive({ tabsApi, runtime: {}, limit: 1 });
  const all = reloadAllExtensionTabs({ tabsApi, runtime: {} });
  await flush();
  assert.deepEqual(calls, [[2, 0]]);
  t.mock.timers.tick(1999);
  await flush();
  assert.equal(calls.length, 1);
  t.mock.timers.tick(1);
  await flush();
  assert.deepEqual(calls, [[2, 0], [1, 2000]]);
  t.mock.timers.tick(2000);
  await Promise.all([next, all]);
  assert.deepEqual(calls, [[2, 0], [1, 2000], [2, 4000]]);
});

test('waits for in-flight completion, keeps pacing after failure, and opens immediately after idle', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 0 });
  const tabsApi = {};
  let fail;
  const first = paceTabReload({ tabsApi }, () => new Promise((_resolve, reject) => { fail = reject; }));
  const rejected = assert.rejects(first, /Synthetic reload failure/);
  const calls = [];
  const second = paceTabReload({ tabsApi }, async () => { calls.push(Date.now()); });
  await flush();
  t.mock.timers.tick(5000);
  await flush();
  assert.deepEqual(calls, []);
  fail(new Error('Synthetic reload failure'));
  await rejected;
  await flush();
  t.mock.timers.tick(1999);
  await flush();
  assert.deepEqual(calls, []);
  t.mock.timers.tick(1);
  await second;
  assert.deepEqual(calls, [7000]);
  t.mock.timers.tick(3000);
  await paceTabReload({ tabsApi }, async () => { calls.push(Date.now()); });
  assert.deepEqual(calls, [7000, 10000]);
});
