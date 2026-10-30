import test from 'node:test';
import assert from 'node:assert/strict';
import { runIsolatedUpdate, CommandFailure } from '../scripts/smart-rebuild/isolated.mjs';
import { fixture } from './helpers/isolated-repair-fixture.mjs';

const scriptName = args => /npm\.cmd run ([^ ;]+)/.exec(args.join(' '))?.[1];
const deferred = () => {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
};

test('actual updater overlaps native checks with frontend tests and gates the installer on both', async t => {
  const f = fixture(t);
  const nativeFinished = deferred();
  const frontend = deferred();
  let frontendFinished = false, installed = false;
  const execution = runIsolatedUpdate({ ...f,
    execute: async (name, args, options) => {
      const script = scriptName(args);
      if (options.cwd.endsWith('desktop') && script === 'test:unit') {
        await frontend.promise; frontendFinished = true;
      }
      if (script === 'test:rust') nativeFinished.resolve();
      return f.execute(name, args, options);
    }, buildOverride: async (repo, plans) => {
      if (repo.kind === 'desktop') { assert.equal(frontendFinished, true); installed = true; }
      return f.buildOverride(repo, plans);
    },
  });
  await nativeFinished.promise;
  assert.equal(installed, false);
  frontend.resolve();
  await execution;
  assert.equal(installed, true);
});

test('a simultaneous infrastructure failure prevents source repair after both branches drain', async t => {
  const f = fixture(t);
  let repairs = 0, builds = 0;
  const entered = [];
  await assert.rejects(runIsolatedUpdate({ ...f,
    execute: async (name, args, options) => {
      const script = scriptName(args);
      if (options.cwd.endsWith('desktop') && ['test:unit', 'prepare:media-tools'].includes(script)) {
        entered.push(script);
        await Promise.resolve();
        throw new CommandFailure(name, args, 1, null,
          script === 'test:unit' ? 'AssertionError: source failure' : 'Atlas runtime interrupted.');
      }
      return f.execute(name, args, options);
    }, repair: async () => { repairs++; },
    buildOverride: async (repo, plans) => { builds++; return f.buildOverride(repo, plans); },
  }), /prepare bundled media tools/);
  assert.deepEqual(entered, ['test:unit', 'prepare:media-tools']);
  assert.equal(repairs, 0);
  // Extension's independent fixture build runs before Desktop checks.
  assert.equal(builds, 1);
});
