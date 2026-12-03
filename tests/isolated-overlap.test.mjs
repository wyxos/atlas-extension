import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { CommandFailure, runIsolatedUpdate } from '../scripts/smart-rebuild/isolated.mjs';
import { heldMessage, openInstallGate, supportsInstallGate } from '../scripts/smart-rebuild/install-gate.mjs';
import { fixture } from './helpers/isolated-repair-fixture.mjs';

const scriptName = args => /npm\.cmd run ([^ ;]+)/.exec(args.join(' '))?.[1];
const deferred = () => {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
};
const extensionCheck = (args, options) => scriptName(args) === 'check' && path.basename(options.cwd) === 'extension';

// Mirrors the installer script: build first, then install only on "install".
const desktopBuild = (f, events) => async (repo, plans, gate) => {
  if (repo.kind !== 'desktop') return f.buildOverride(repo, plans);
  events.push('desktop build');
  if (gate?.installGate && await gate.installGate !== 'install') throw new Error(heldMessage);
  events.push('desktop install');
  return f.buildOverride(repo, plans);
};

test('Desktop builds while the Extension checks run and installs only after they pass', async t => {
  const f = fixture(t);
  const events = [];
  const desktopBuilding = deferred();
  const build = desktopBuild(f, events);
  await runIsolatedUpdate({ ...f, overlapOverride: true,
    execute: async (name, args, options) => {
      if (extensionCheck(args, options)) {
        events.push('extension check');
        await desktopBuilding.promise;
        events.push('extension passed');
      }
      return f.execute(name, args, options);
    },
    buildOverride: async (repo, plans, gate) => {
      if (repo.kind === 'desktop') desktopBuilding.resolve();
      return build(repo, plans, gate);
    },
  });
  assert.deepEqual(events, ['extension check', 'desktop build', 'extension passed', 'desktop install']);
  assert.ok(fs.existsSync(f.repos.find(repo => repo.kind === 'extension').artifact));
});

test('an Extension failure holds the Desktop install and reports the Extension', async t => {
  const f = fixture(t);
  const events = [];
  const desktopBuilding = deferred();
  const build = desktopBuild(f, events);
  await assert.rejects(runIsolatedUpdate({ ...f, overlapOverride: true,
    execute: async (name, args, options) => {
      if (extensionCheck(args, options)) {
        await desktopBuilding.promise;
        throw new CommandFailure(name, args, 1, null, 'Atlas runtime interrupted.');
      }
      return f.execute(name, args, options);
    },
    repair: async () => assert.fail('Infrastructure failures must not start Codex'),
    buildOverride: async (repo, plans, gate) => {
      if (repo.kind === 'desktop') desktopBuilding.resolve();
      return build(repo, plans, gate);
    },
  }), /extension: validate/i);
  assert.deepEqual(events, ['desktop build']);
  assert.ok(!fs.existsSync(f.repos.find(repo => repo.kind === 'desktop').artifact));
});

test('a repairable Extension failure is repaired after the overlap and Desktop is rebuilt from it', async t => {
  const f = fixture(t);
  const events = [];
  const build = desktopBuild(f, events);
  const desktopBuilding = deferred();
  let checks = 0, repairs = 0;
  await runIsolatedUpdate({ ...f, overlapOverride: true,
    execute: async (name, args, options) => {
      if (extensionCheck(args, options) && ++checks
        && fs.readFileSync(path.join(options.cwd, 'source.txt'), 'utf8') === 'broken') {
        await desktopBuilding.promise;
        throw new CommandFailure(name, args, 1, null, 'AssertionError: synthetic regression');
      }
      return f.execute(name, args, options);
    },
    repair: async ({ repo }) => {
      repairs++;
      fs.writeFileSync(path.join(repo.snapshot, 'source.txt'), 'fixed');
    },
    buildOverride: async (repo, plans, gate) => {
      if (repo.kind === 'desktop') desktopBuilding.resolve();
      if (repo.kind === 'desktop' && events.includes('desktop build')) {
        assert.equal(fs.readFileSync(path.join(path.dirname(repo.snapshot), 'extension', 'source.txt'), 'utf8'), 'fixed');
      }
      return build(repo, plans, gate);
    },
  });
  assert.equal(repairs, 1);
  // The background failure, its sequential rerun, then the check of the fix.
  assert.equal(checks, 3);
  // The held build never installed; the rebuild after repair did, without a gate.
  assert.deepEqual(events, ['desktop build', 'desktop build', 'desktop install']);
  assert.equal(fs.readFileSync(path.join(f.repos.find(repo => repo.kind === 'extension').root, 'source.txt'), 'utf8'), 'fixed');
});

test('the installer reads one decision from the gate pipe', { skip: process.platform !== 'win32' }, async () => {
  const read = async decision => {
    const gate = await openInstallGate(Promise.resolve(decision));
    try {
      const script = '$p = [System.IO.Pipes.NamedPipeClientStream]::new(\'.\', $env:ATLAS_INSTALL_GATE, [System.IO.Pipes.PipeDirection]::In); '
        + '$p.Connect(10000); [Console]::Out.Write([System.IO.StreamReader]::new($p).ReadLine()); $p.Dispose()';
      const child = spawn('pwsh.exe', ['-NoProfile', '-Command', script],
        { env: { ...process.env, ATLAS_INSTALL_GATE: gate.name }, windowsHide: true });
      let output = '';
      child.stdout.on('data', chunk => { output += chunk; });
      assert.equal(await new Promise(resolve => child.on('close', resolve)), 0);
      return output;
    } finally { await gate.close(); }
  };
  assert.equal(await read('install'), 'install');
  assert.equal(await read('anything else'), 'hold');
});

test('only installer scripts that know the gate overlap the Extension', t => {
  const f = fixture(t);
  const desktop = f.repos.find(repo => repo.kind === 'desktop');
  assert.equal(supportsInstallGate(desktop.root), false);
  fs.mkdirSync(path.join(desktop.root, 'scripts'));
  fs.writeFileSync(path.join(desktop.root, 'scripts', 'rebuild-and-run-installer.ps1'), 'if ($env:ATLAS_INSTALL_GATE) {}');
  assert.equal(supportsInstallGate(desktop.root), true);
});
