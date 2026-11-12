import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { runIsolatedUpdate, CommandFailure } from '../scripts/smart-rebuild/isolated.mjs';
import { desktopChecks } from '../scripts/smart-rebuild/desktop-checks.mjs';
import { git } from '../scripts/smart-rebuild/repository.mjs';
import { fixture } from './helpers/isolated-repair-fixture.mjs';

const scriptName = args => /npm\.cmd run ([^ ;]+)/.exec(args.join(' '))?.[1];
const deferred = () => {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
};

test('current Desktop validates source and builds the renderer before installing', async t => {
  const f = fixture(t);
  const desktop = f.repos.find(repo => repo.kind === 'desktop');
  const manifest = path.join(desktop.root, 'package.json');
  const pkg = JSON.parse(fs.readFileSync(manifest, 'utf8'));
  pkg.scripts['build:desktop:dev'] = 'node vite-build.mjs';
  fs.writeFileSync(manifest, JSON.stringify(pkg));
  git(desktop.root, ['add', 'package.json']);
  git(desktop.root, ['commit', '-m', 'Separate source check and renderer build']);

  const sourceStarted = deferred();
  const bundleStarted = deferred();
  const finishBundle = deferred();
  const desktopCalls = [];
  let installed = false;
  const execution = runIsolatedUpdate({ ...f,
    execute: async (name, args, options) => {
      const script = scriptName(args);
      if (script && path.basename(options.cwd) === 'desktop') {
        assert.notEqual(options.cwd, desktop.root);
        desktopCalls.push([script, options.frontendOnly]);
        if (script === 'check') sourceStarted.resolve();
        if (script === 'build:desktop:dev') {
          bundleStarted.resolve();
          await finishBundle.promise;
        }
      }
      if (script === 'check' && path.basename(options.cwd) === 'extension') {
        assert.equal(options.frontendOnly, true);
      }
      return f.execute(name, args, options);
    }, buildOverride: async (repo, plans) => {
      if (repo.kind === 'desktop') installed = true;
      return f.buildOverride(repo, plans);
    },
  });
  await Promise.race([
    Promise.all([sourceStarted.promise, bundleStarted.promise]),
    execution.then(() => assert.fail('Desktop installation started without both validation gates')),
  ]);
  assert.equal(installed, false);
  finishBundle.resolve();
  await execution;
  assert.equal(installed, true);
  assert.deepEqual(desktopCalls.sort(([left], [right]) => left.localeCompare(right)),
    [['build:desktop:dev', true], ['check', false]]);
  assert.doesNotMatch(fs.readFileSync(f.logFile, 'utf8'), /prepare provider test snapshots/);
});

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

function formatterFixture(t, failureDiagnostic) {
  const f = fixture(t);
  const desktop = f.repos.find(repo => repo.kind === 'desktop');
  const rustFile = 'fixture.rs';
  const original = 'fn main( ) {}\n';
  const formatted = 'fn main() {}\n';
  fs.mkdirSync(path.join(desktop.root, 'scripts'));
  const failure = failureDiagnostic ? `console.error(${JSON.stringify(failureDiagnostic)}); process.exitCode = 1;` : '';
  fs.writeFileSync(path.join(desktop.root, 'scripts', 'format-rust.mjs'),
    `import fs from 'node:fs'; fs.writeFileSync(${JSON.stringify(rustFile)}, ${JSON.stringify(formatted)}); ${failure}`);
  fs.writeFileSync(path.join(desktop.root, rustFile), original);
  git(desktop.root, ['add', '--', 'scripts/format-rust.mjs', rustFile]);
  git(desktop.root, ['commit', '-m', 'Add formatter fixture']);
  const originalHead = git(desktop.root, ['rev-parse', 'HEAD']);
  return { f, desktop, rustFile, original, formatted, originalHead };
}

test('Rust formatting runs in the captured Desktop and is promoted only after all checks pass', async t => {
  const { f, desktop, rustFile, original, formatted, originalHead } = formatterFixture(t);
  const checks = [];
  let installed = false;
  await runIsolatedUpdate({ ...f,
    execute: async (name, args, options) => {
      const script = scriptName(args);
      if (path.basename(options.cwd) === 'desktop' && desktopChecks.includes(script)) {
        assert.equal(fs.readFileSync(path.join(options.cwd, rustFile), 'utf8'), formatted);
        assert.equal(fs.readFileSync(path.join(desktop.root, rustFile), 'utf8'), original);
        assert.equal(git(desktop.root, ['rev-parse', 'HEAD']), originalHead);
        checks.push(script);
      }
      return f.execute(name, args, options);
    },
    repair: async () => assert.fail('Formatting must not use a Codex repair attempt'),
    buildOverride: async (repo, plans) => {
      if (repo.kind === 'desktop') {
        assert.deepEqual(checks, desktopChecks);
        assert.notEqual(git(desktop.root, ['rev-parse', 'HEAD']), originalHead);
        assert.equal(fs.readFileSync(path.join(desktop.root, rustFile), 'utf8').replaceAll('\r\n', '\n'), formatted);
        installed = true;
      }
      return f.buildOverride(repo, plans);
    },
  });
  assert.equal(installed, true);
});

test('a formatter infrastructure failure stops before Desktop validation, repair or installation', async t => {
  const { f, desktop, rustFile, original, originalHead } = formatterFixture(t, 'spawnSync rustfmt ENOENT');
  await assert.rejects(runIsolatedUpdate({ ...f,
    execute: async (name, args, options) => {
      if (path.basename(options.cwd) === 'desktop') assert.ok(!desktopChecks.includes(scriptName(args)));
      return f.execute(name, args, options);
    },
    repair: async () => assert.fail('Formatter failure must not start Codex'),
    buildOverride: async (repo, plans) => {
      assert.notEqual(repo.kind, 'desktop');
      return f.buildOverride(repo, plans);
    },
  }), /format Rust/);
  assert.equal(git(desktop.root, ['rev-parse', 'HEAD']), originalHead);
  assert.equal(fs.readFileSync(path.join(desktop.root, rustFile), 'utf8'), original);
});

test('concurrent repairable failures reach Codex together and the full recheck gates installation', async t => {
  const f = fixture(t);
  const rustCheckStarted = deferred();
  const checks = [];
  let repairs = 0, installed = false;
  await runIsolatedUpdate({ ...f,
    execute: async (name, args, options) => {
      const script = scriptName(args);
      if (path.basename(options.cwd) === 'desktop' && desktopChecks.includes(script)) {
        checks.push(script);
        if (!repairs && script === 'test:unit') {
          await rustCheckStarted.promise;
          throw new CommandFailure(name, args, 1, null, 'AssertionError: synthetic frontend regression');
        }
        if (!repairs && script === 'lint:rust') {
          rustCheckStarted.resolve();
          throw new CommandFailure(name, args, 1, null, 'error: synthetic Rust regression');
        }
      }
      return f.execute(name, args, options);
    },
    repair: async ({ repo, failure }) => {
      repairs++;
      assert.equal(installed, false);
      assert.deepEqual(failure.failures.map(({ diagnostics }) => diagnostics), [
        'AssertionError: synthetic frontend regression', 'error: synthetic Rust regression',
      ]);
      fs.writeFileSync(path.join(repo.snapshot, 'source.txt'), 'fixed');
    },
    buildOverride: async (repo, plans) => {
      if (repo.kind === 'desktop') {
        assert.equal(repairs, 1);
        assert.deepEqual(checks, [...desktopChecks.slice(0, -1), ...desktopChecks]);
        installed = true;
      }
      return f.buildOverride(repo, plans);
    },
  });
  assert.equal(installed, true);
});
