import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { git } from '../scripts/smart-rebuild/repository.mjs';
import { CommandFailure, runIsolatedUpdate } from '../scripts/smart-rebuild/isolated.mjs';
import { fixture } from './helpers/isolated-repair-fixture.mjs';

const scriptName = args => /npm\.cmd run ([^ ;]+)/.exec(args.join(' '))?.[1];
const failure = (name, args) => new CommandFailure(name, args, 1, null, 'AssertionError: synthetic regression');

test('a no-edit repair retries with feedback, then rechecks and publishes only the verified fix', async t => {
  const f = fixture(t);
  let repairs = 0, checks = 0;
  const head = git(f.repos[1].root, ['rev-parse', 'main']);
  const calls = [];
  await runIsolatedUpdate({ ...f,
    execute: async (name, args, options) => {
      const script = scriptName(args);
      if (path.basename(options.cwd) === 'desktop' && script) {
        calls.push(script);
        if (script === 'test:unit' && ++checks === 1) throw failure(name, args);
      }
      return f.execute(name, args, options);
    }, repair: async ({ repo, failure: evidence, logFile }) => {
      repairs++;
      assert.equal(repo.kind, 'desktop');
      assert.equal(git(f.repos[1].root, ['rev-parse', 'main']), head);
      assert.equal(fs.existsSync(repo.artifact), false);
      if (repairs === 1) {
        assert.equal(evidence.previousAttempt, undefined);
        const messageFile = path.join(path.dirname(logFile), 'blocked-message.txt');
        fs.writeFileSync(messageFile, 'Focused check blocked: Build storage manager requires a normal Windows user process.');
        return { messageFile };
      }
      assert.match(evidence.previousAttempt, /normal Windows user process/);
      assert.match(evidence.diagnostics, /synthetic regression/);
      fs.writeFileSync(path.join(repo.snapshot, 'source.txt'), 'fixed');
    },
  });
  assert.equal(repairs, 2);
  assert.equal(checks, 2);
  assert.deepEqual(calls, ['lint', 'build:desktop:dev', 'test:unit', 'prepare:media-tools',
    'lint', 'build:desktop:dev', 'test:unit', 'prepare:media-tools', 'prepare:extension:stable', 'lint:rust', 'test:rust']);
  assert.equal(fs.readFileSync(path.join(f.repos[1].root, 'source.txt'), 'utf8'), 'fixed');
  assert.notEqual(git(f.repos[1].root, ['rev-parse', 'main']), head);
});

test('no-edit repairs exhaust the shared limit without rerunning validation or publishing', async t => {
  const f = fixture(t);
  let repairs = 0, checks = 0;
  const head = git(f.repos[0].root, ['rev-parse', 'main']);
  await assert.rejects(runIsolatedUpdate({ ...f,
    execute: async (name, args, options) => {
      if (scriptName(args) === 'check') { checks++; throw failure(name, args); }
      return f.execute(name, args, options);
    }, repair: async () => { repairs++; },
  }), /no source changes after 2 attempts/);
  assert.equal(repairs, 2);
  assert.equal(checks, 1);
  assert.equal(git(f.repos[0].root, ['rev-parse', 'main']), head);
  assert.equal(fs.existsSync(f.repos[0].artifact), false);
});

test('a no-edit attempt and a failing fix consume the same two-attempt budget', async t => {
  const f = fixture(t);
  let repairs = 0, checks = 0;
  const head = git(f.repos[0].root, ['rev-parse', 'main']);
  await assert.rejects(runIsolatedUpdate({ ...f,
    execute: async (name, args, options) => {
      if (scriptName(args) === 'check') { checks++; throw failure(name, args); }
      return f.execute(name, args, options);
    }, repair: async ({ repo }) => {
      if (++repairs === 2) fs.writeFileSync(path.join(repo.snapshot, 'source.txt'), 'still broken');
    },
  }), /validate.*failed/);
  assert.equal(repairs, 2);
  assert.equal(checks, 2);
  assert.equal(git(f.repos[0].root, ['rev-parse', 'main']), head);
  assert.equal(fs.existsSync(f.repos[0].artifact), false);
});

