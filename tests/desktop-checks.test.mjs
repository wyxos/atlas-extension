import test from 'node:test';
import assert from 'node:assert/strict';
import { desktopChecks, desktopNativeChecks, DesktopChecksFailure,
  runDesktopCheckBranches } from '../scripts/smart-rebuild/desktop-checks.mjs';

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

test('every original Desktop gate remains in the validation inventory', () => {
  assert.deepEqual(desktopChecks, ['lint', 'build:desktop:dev', 'test:unit', 'prepare:media-tools',
    'prepare:extension:stable', 'lint:rust', 'test:rust']);
});

test('frontend tests overlap native checks while native work stays sequential', async () => {
  const frontend = deferred();
  const nativeDone = deferred();
  const order = [];
  let activeNative = 0;
  const execution = runDesktopCheckBranches(async check => {
    order.push(check);
    if (check === 'test:unit') { await frontend.promise; return; }
    assert.equal(activeNative++, 0);
    await Promise.resolve();
    activeNative--;
    if (check === 'test:rust') nativeDone.resolve();
  });
  await nativeDone.promise;
  assert.deepEqual(order, ['test:unit', ...desktopNativeChecks]);
  frontend.resolve();
  await execution;
});

test('a failed frontend test cannot release the scope or start repair before native drains', async () => {
  const native = deferred();
  const entered = deferred();
  const failure = new Error('frontend assertion');
  let settled = false;
  const calls = [];
  const execution = runDesktopCheckBranches(async check => {
    calls.push(check);
    if (check === 'test:unit') throw failure;
    if (check === 'prepare:media-tools') { entered.resolve(); await native.promise; }
  }).catch(error => { settled = true; return error; });
  await entered.promise;
  await Promise.resolve();
  assert.equal(settled, false);
  native.resolve();
  const error = await execution;
  assert.ok(error instanceof DesktopChecksFailure);
  assert.deepEqual(error.failures, [{ check: 'test:unit', error: failure }]);
  assert.deepEqual(calls, ['test:unit', 'prepare:media-tools']);
});

test('native failure stops subsequent native gates and retains both branch failures', async () => {
  const frontend = deferred();
  const nativeFailed = deferred();
  const nativeFailure = new Error('native cancellation');
  const frontendFailure = new Error('frontend assertion');
  const calls = [];
  const execution = runDesktopCheckBranches(async check => {
    calls.push(check);
    if (check === 'test:unit') { await frontend.promise; throw frontendFailure; }
    if (check === 'lint:rust') { nativeFailed.resolve(); throw nativeFailure; }
  }).catch(error => error);
  await nativeFailed.promise;
  frontend.resolve();
  const error = await execution;
  assert.deepEqual(calls, ['test:unit', 'prepare:media-tools', 'prepare:extension:stable', 'lint:rust']);
  assert.deepEqual(error.failures, [
    { check: 'test:unit', error: frontendFailure }, { check: 'lint:rust', error: nativeFailure },
  ]);
});
