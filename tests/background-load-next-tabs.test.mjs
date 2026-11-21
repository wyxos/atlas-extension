import assert from 'node:assert/strict';
import test from 'node:test';
import { createLoadNextTabsScheduler } from '../src/background/load-next-tabs-scheduler.js';
import { selectNextTabIds } from '../src/background/load-next-tabs.js';
import { loadNextTabsBatchStorageKey } from '../src/shared/load-next-tabs-messages.js';

const windowId = 7;
const key = loadNextTabsBatchStorageKey(windowId);
const flush = () => new Promise((resolve) => globalThis.setImmediate(resolve));

function fixture({ active = 2, count = 16, fail = -1 } = {}) {
  const runtime = {};
  const calls = [];
  const tabs = Array.from({ length: count }, (_, index) => ({
    id: index + 1, index, active: index === active, discarded: index % 2 === 0, frozen: index % 2 === 1,
  }));
  const tabsApi = {
    query(_query, cb) { cb([...tabs].reverse()); },
    update() { assert.fail('Focus must never change'); },
    reload(id, _options, cb) {
      calls.push([id, Date.now()]);
      if (id === fail) runtime.lastError = { message: 'Reload failed' };
      cb();
      delete runtime.lastError;
    },
  };
  const stored = {};
  const storage = {
    async get(names) {
      const keys = Array.isArray(names) ? names : [names];
      return Object.fromEntries(keys.map((name) => [name, globalThis.structuredClone(stored[name])]));
    },
    async set(values) { Object.assign(stored, globalThis.structuredClone(values)); },
    async remove(name) { delete stored[name]; },
  };
  const pendingAlarms = new Map();
  const alarms = {
    async create(name, { when }) { pendingAlarms.set(name, when); },
    async clear(name) { pendingAlarms.delete(name); },
    async getAll() { return [...pendingAlarms.keys()].map((name) => ({ name })); },
  };
  const newWorker = () => createLoadNextTabsScheduler({ alarms, runtime, storage, tabsApi, onError: assert.fail });
  const scheduler = newWorker();
  return {
    runtime, calls, tabs, tabsApi, scheduler, newWorker, pendingAlarms, stored,
    select: (options = {}) => selectNextTabIds({ runtime, tabsApi, windowId, ...options }),
    start: (options = {}) => scheduler.start({ windowId, ...options }),
    async fireAlarm(worker) {
      const [[name, when]] = pendingAlarms;
      assert.ok(Date.now() >= when);
      pendingAlarms.delete(name);
      await worker.handleAlarm(name);
    },
  };
}

test('selects the next ten siblings, including frozen/discarded tabs, without touching the active tab', async () => {
  const f = fixture();
  assert.deepEqual(await f.select(), [4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
  assert.deepEqual(f.calls, []);
});

test('honors requested count and window', async () => {
  const f = fixture();
  f.tabsApi.query = (query, cb) => { assert.deepEqual(query, { windowId }); cb(f.tabs); };
  assert.deepEqual(await f.select({ activeTabId: 3, limit: 2 }), [4, 5]);
});

test('does not wrap around the window', async () => {
  assert.deepEqual(await fixture({ active: 14 }).select(), [16]);
});

test('the last tab completes without creating an alarm or reloading', async () => {
  const f = fixture({ active: 15 });
  assert.deepEqual(await f.start(), { accepted: true });
  assert.equal(f.stored[key].phase, 'completed');
  assert.equal(f.stored[key].total, 0);
  assert.equal(f.pendingAlarms.size, 0);
});

test('a vanished origin does not select a different active tab', async () => {
  const f = fixture();
  await assert.rejects(f.start({ activeTabId: 999 }), /No active tab/);
  assert.deepEqual(f.calls, []);
  assert.equal(f.pendingAlarms.size, 0);
});

test('missing reload support does not fall back to activation', async () => {
  const f = fixture();
  delete f.tabsApi.reload;
  await assert.rejects(f.start(), /API is unavailable/);
});

test('query errors are reported', async () => {
  const f = fixture();
  f.tabsApi.query = (_query, cb) => { f.runtime.lastError = { message: 'Query failed' }; cb([]); };
  await assert.rejects(f.start(), /Query failed/);
});

test('next-tab loads accept a fractional delay and zero while still reloading in order', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 0 });
  for (const delaySeconds of [0.6, 0]) {
    const f = fixture();
    const start = Date.now();
    assert.deepEqual(await f.start({ delaySeconds, limit: 2 }), { accepted: true });
    assert.deepEqual(f.calls, []);
    t.mock.timers.tick(0);
    await flush();
    assert.deepEqual(f.calls, [[4, start]]);
    if (delaySeconds > 0) {
      t.mock.timers.tick(599);
      await flush();
      assert.deepEqual(f.calls, [[4, start]]);
      t.mock.timers.tick(1);
    } else {
      t.mock.timers.tick(0);
    }
    await flush();
    assert.deepEqual(f.calls, [[4, start], [5, start + delaySeconds * 1000]]);
    assert.equal(f.stored[key].phase, 'completed');
    assert.equal(f.pendingAlarms.size, 0);
  }
});

test('default pacing includes failures in the count and continues the remaining reloads', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 0 });
  const f = fixture({ fail: 5 });
  await f.start({ limit: 3 });
  t.mock.timers.tick(0);
  await flush();
  t.mock.timers.tick(1999);
  await flush();
  assert.deepEqual(f.calls, [[4, 0]]);
  t.mock.timers.tick(1);
  await flush();
  assert.deepEqual(f.calls, [[4, 0], [5, 2000]]);
  assert.equal(f.stored[key].failed, 1);
  t.mock.timers.tick(2000);
  await flush();
  assert.deepEqual(f.calls, [[4, 0], [5, 2000], [6, 4000]]);
  assert.equal(f.stored[key].phase, 'completed');
  assert.equal(f.stored[key].reloaded, 2);
  assert.equal(f.stored[key].failed, 1);
});

test('two-minute intervals continue across worker restarts and outlast a single message', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 0 });
  const f = fixture();
  assert.deepEqual(await f.start({ delaySeconds: 120, limit: 4 }), { accepted: true });
  t.mock.timers.tick(0);
  await flush();
  assert.deepEqual(f.calls, [[4, 0]]);
  for (const elapsed of [120_000, 240_000, 360_000]) {
    assert.deepEqual([...f.pendingAlarms.values()], [elapsed]);
    t.mock.timers.tick(119_999);
    await flush();
    assert.equal(f.calls.length, elapsed / 120_000);
    t.mock.timers.tick(1);
    await f.fireAlarm(f.newWorker());
  }
  assert.deepEqual(f.calls, [[4, 0], [5, 120_000], [6, 240_000], [7, 360_000]]);
  assert.equal(f.stored[key].phase, 'completed');
  assert.equal(f.pendingAlarms.size, 0);
});

test('stopping a batch clears its wakeups and preserves completed reloads', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 0 });
  const f = fixture();
  await f.start({ delaySeconds: 120, limit: 2 });
  t.mock.timers.tick(0);
  await flush();
  const [name] = f.pendingAlarms.keys();
  await assert.rejects(f.start(), /already loading/);
  assert.deepEqual(await f.newWorker().stop(windowId), { accepted: true });
  await f.scheduler.handleAlarm(name);
  assert.deepEqual(f.calls, [[4, 0]]);
  assert.equal(f.pendingAlarms.size, 0);
  assert.equal(f.stored[key].phase, 'stopped');
  assert.equal(f.stored[key].reloaded, 1);
});

test('resumption skips an interrupted attempt without issuing a duplicate reload', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 0 });
  const f = fixture();
  await f.start({ delaySeconds: 120, limit: 2 });
  t.mock.timers.reset();
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 0 });
  f.stored[key].inFlight = true;
  t.mock.timers.tick(1000);
  const worker = f.newWorker();
  await f.fireAlarm(worker);
  assert.deepEqual(f.calls, []);
  assert.equal(f.stored[key].failed, 1);
  t.mock.timers.tick(120_000);
  await f.fireAlarm(worker);
  assert.deepEqual(f.calls, [[5, 121_000]]);
  assert.equal(f.stored[key].phase, 'completed');
});

test('worker startup restores a missing alarm and removes the job when its window closes', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 0 });
  const f = fixture();
  await f.start({ delaySeconds: 120, limit: 2 });
  t.mock.timers.tick(0);
  await flush();
  assert.deepEqual(f.calls, [[4, 0]]);
  const [name] = f.pendingAlarms.keys();
  f.pendingAlarms.delete(name);
  const worker = f.newWorker();
  await worker.recover([windowId, 99]);
  assert.equal(f.pendingAlarms.get(name), 120_000);
  await worker.removeWindow(windowId);
  await worker.handleAlarm(name);
  assert.equal(f.pendingAlarms.size, 0);
  assert.equal(f.stored[key], undefined);
  assert.deepEqual(f.calls, [[4, 0]]);
});
