import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { runIsolatedUpdate, CommandFailure } from '../../scripts/smart-rebuild/isolated.mjs';
import { canRepairFailure } from '../../scripts/smart-rebuild/repair-policy.mjs';
import { git } from '../../scripts/smart-rebuild/repository.mjs';
import { fixture } from '../helpers/isolated-repair-fixture.mjs';

const desktopScripts = {
  check: 'node scripts/runtime-launcher.mjs check',
  'build:desktop:dev': 'node scripts/runtime-launcher.mjs build:desktop:dev',
  'prepare:media-tools': 'node scripts/runtime-launcher.mjs prepare:media-tools',
  'prepare:extension:stable': 'node scripts/runtime-launcher.mjs prepare:extension:stable',
  'test:web': 'vitest run',
  'test:rust': 'node scripts/runtime-launcher.mjs test:rust',
};

function currentDesktop(t, scripts = desktopScripts) {
  const f = fixture(t);
  const desktop = f.repos.find(repo => repo.kind === 'desktop');
  fs.writeFileSync(path.join(desktop.root, 'package.json'), JSON.stringify({ version: '5.0.0', scripts }));
  git(desktop.root, ['add', 'package.json']);
  git(desktop.root, ['commit', '-m', 'Use current Desktop validation scripts']);
  return f;
}

test('the updater validates a captured Desktop using test:web and current Rust arguments', async t => {
  const f = currentDesktop(t);
  const calls = new Set();
  await runIsolatedUpdate({ ...f,
    execute: async (name, args, options) => {
      const command = args.at(-1);
      const script = /^& npm\.cmd run ([^ ;]+)/.exec(command)?.[1];
      if (script && path.basename(options.cwd) === 'desktop') {
        assert.ok(Object.hasOwn(desktopScripts, script), `undeclared script: ${script}`);
        if (script === 'test:web') assert.match(command, /run test:web -- --maxWorkers=4;/);
        if (script === 'test:rust') assert.match(command, /run test:rust;/);
        calls.add(script);
      }
      return f.execute(name, args, options);
    },
    repair: async () => assert.fail('validation contract must not invoke Codex'),
    buildOverride: (repo, plans) => {
      if (repo.kind === 'desktop') assert.deepEqual(calls, new Set(Object.keys(desktopScripts)));
      return f.buildOverride(repo, plans);
    },
  });
});

test('a missing captured Desktop gate stops before scope allocation or source repair', async t => {
  const { 'prepare:media-tools': missing, ...scripts } = desktopScripts;
  assert.ok(missing);
  const f = currentDesktop(t, scripts);
  await assert.rejects(runIsolatedUpdate({ ...f,
    scopeFactory: async () => assert.fail('invalid scripts must stop before allocating a scope'),
    repair: async () => assert.fail('invalid scripts must not invoke Codex'),
  }), /missing required npm script.*prepare:media-tools/i);
});

test('npm missing-script diagnostics cannot start source repair', () => {
  const failure = new CommandFailure('npm', ['run', 'test:unit'], 1, null,
    'npm error Missing script: "test:unit"\r\nnpm error\r\n');
  assert.equal(canRepairFailure(failure), false);
});
