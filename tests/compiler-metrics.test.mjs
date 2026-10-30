import test from 'node:test';
import assert from 'node:assert/strict';
import { observeCompilerCache } from '../scripts/smart-rebuild/compiler-metrics.mjs';

test('native check records aggregate cache deltas while preserving its result', async () => {
  const records = [];
  let reads = 0;
  const helper = { readCompilerCacheSnapshot: async () => ++reads,
    compilerCacheDelta: (a, b) => ({ status: 'available', scope: 'shared-server', hits: b - a }) };
  assert.equal(await observeCompilerCache({}, async () => 42, value => records.push(value), async () => helper), 42);
  assert.deepEqual(records, [{ status: 'available', scope: 'shared-server', hits: 1 }]);
});

test('missing controllers, failed readers and reporting failures preserve the original check failure', async () => {
  const original = new Error('native assertion');
  for (const helper of [null, { readCompilerCacheSnapshot: () => { throw new Error('private runtime error'); },
    compilerCacheDelta: () => { throw new Error('private statistics error'); } }]) {
    await assert.rejects(observeCompilerCache({}, async () => { throw original; },
      () => { throw new Error('report error'); }, async () => helper), error => error === original);
  }
  const records = [];
  assert.equal(await observeCompilerCache({}, async () => 'passed', value => records.push(value), async () => null), 'passed');
  assert.deepEqual(records, [{ status: 'unavailable', reason: 'helper-unavailable' }]);
});
