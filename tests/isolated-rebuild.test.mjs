import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { git } from '../scripts/smart-rebuild/repository.mjs';
import { command, runIsolatedUpdate, publishExtension, recoverPublication, removeWorkspace, isolatedBuildEnvironment } from '../scripts/smart-rebuild/isolated.mjs';

function fixture(t, releaseCheck, separateDesktopChecks = false) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-isolation-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const repos = ['extension', 'desktop'].map((kind) => {
    const directory = path.join(root, kind);
    fs.mkdirSync(directory);
    git(directory, ['init', '-b', 'main']);
    git(directory, ['config', 'user.email', 'test@example.invalid']);
    git(directory, ['config', 'user.name', 'Test']);
    const scripts = { check: 'node test.mjs' };
    if (kind === 'desktop' && separateDesktopChecks) scripts['build:desktop:dev'] = 'node renderer.mjs';
    fs.writeFileSync(path.join(directory, 'package.json'), JSON.stringify({ scripts }));
    fs.writeFileSync(path.join(directory, 'package-lock.json'), '{}');
    fs.mkdirSync(path.join(directory, 'src-tauri'));
    fs.writeFileSync(path.join(directory, 'src-tauri', 'placeholder'), 'tracked');
    fs.writeFileSync(path.join(directory, 'source.txt'), 'committed');
    if (kind === 'desktop' && releaseCheck) {
      fs.mkdirSync(path.join(directory, 'scripts'));
      fs.writeFileSync(path.join(directory, 'scripts', 'ytdlp-release.mjs'), releaseCheck);
    }
    git(directory, ['add', '.']);
    git(directory, ['commit', '-m', 'initial']);
    fs.writeFileSync(path.join(directory, 'source.txt'), 'staged');
    git(directory, ['add', '.']);
    fs.writeFileSync(path.join(directory, 'source.txt'), 'unfinished');
    git(directory, ['switch', '-c', 'ongoing']);
    return { kind, name: kind, root: directory, artifact: path.join(root, 'outputs', kind) };
  });
  const logs = [];
  return { root, repos, logs, stateDirectory: path.join(root, 'state'), log: (line) => logs.push(line),
    scopeFactory: async () => ({ environment: { CARGO_TARGET_DIR: path.join(root, 'state', 'cache', 'desktop-target') }, close: async () => {} }),
    execute: (name, args, options) => (name === 'git' || name === process.execPath) ? command(name, args, options) : Promise.resolve(),
    buildOverride: async (repo, plans) => {
      assert.equal(fs.readFileSync(path.join(repo.snapshot, 'source.txt'), 'utf8'), 'committed');
      assert.equal(fs.readFileSync(path.join(plans[0].snapshot, 'source.txt'), 'utf8'), 'committed');
      if (repo.kind === 'extension') {
        const output = path.join(repo.snapshot, 'dist', 'atlas-extension-stable-validation');
        fs.mkdirSync(output, { recursive: true });
        fs.writeFileSync(path.join(output, 'manifest.json'), '{"version":"1.0.0"}');
      } else {
        fs.mkdirSync(path.dirname(repo.artifact), { recursive: true });
        fs.writeFileSync(repo.artifact, 'installer result');
      }
    } };
}

test('release preflight stops stale pins and service failures before dependencies or validation', async t => {
  for (const reason of ['A newer yt-dlp release needs verification', 'Release service unavailable']) {
    const f = fixture(t, `throw new Error(${JSON.stringify(reason)});`);
    const calls = [];
    let builds = 0, repairs = 0, closed = false;
    await assert.rejects(runIsolatedUpdate({ ...f,
      execute: (name, args, options) => {
        calls.push({ name, args, cwd: options.cwd });
        return f.execute(name, args, options);
      },
      scopeFactory: async (...args) => ({ ...await f.scopeFactory(...args), close: async () => { closed = true; } }),
      buildOverride: async (...args) => { builds++; await f.buildOverride(...args); },
      repair: async () => { repairs++; },
    }), /check bundled yt-dlp release/);
    assert.equal(calls.some(call => call.name === 'pwsh.exe'), false, 'no npm installs, checks or installer');
    assert.equal(builds, 0);
    assert.equal(repairs, 0, 'release prerequisites must not invoke source repair');
    assert.equal(closed, true);
    assert.equal(fs.existsSync(path.join(f.stateDirectory, 'isolated-state.json')), false);
    assert.deepEqual(fs.readdirSync(path.join(f.stateDirectory, 'workspaces')), []);
    assert.ok(fs.readFileSync(path.join(f.stateDirectory, 'build-latest.log'), 'utf8').includes(reason));
  }
});

test('release preflight checks the captured source before installs and allows the update to finish', async t => {
  const f = fixture(t, "import assert from 'node:assert/strict'; assert.deepEqual(process.argv.slice(2), ['--check']);");
  // Uncommitted release-checker changes must not replace the captured checker.
  fs.writeFileSync(path.join(f.repos[1].root, 'scripts', 'ytdlp-release.mjs'), "throw new Error('live checkout checker');");
  const calls = [];
  await runIsolatedUpdate({ ...f, execute: (name, args, options) => {
    calls.push({ name, args, cwd: options.cwd });
    return f.execute(name, args, options);
  } });
  const preflight = calls.findIndex(call => call.args[0] === 'scripts/ytdlp-release.mjs');
  assert.ok(preflight >= 0);
  assert.notEqual(calls[preflight].cwd, f.repos[1].root);
  assert.ok(preflight < calls.findIndex(call => call.name === 'pwsh.exe'));
  const report = JSON.parse(fs.readFileSync(path.join(f.stateDirectory, 'updater-timings.json')));
  assert.equal(report.outcome, 'passed');
  assert.equal(report.stages.find(stage => stage.name.endsWith('check bundled yt-dlp release')).outcome, 'passed');
});

test('dry runs, up-to-date Desktop and Extension-only updates do not check remote releases', async t => {
  const f = fixture(t, '');
  await runIsolatedUpdate(f);
  const desktop = f.repos[1];
  fs.mkdirSync(path.join(desktop.root, 'scripts'));
  fs.writeFileSync(path.join(desktop.root, 'scripts', 'ytdlp-release.mjs'), "throw new Error('must not run');");
  git(desktop.root, ['add', 'scripts/ytdlp-release.mjs']);
  git(desktop.root, ['commit', '-m', 'fixture checker']);
  git(desktop.root, ['update-ref', 'refs/heads/main', 'HEAD']);
  await runIsolatedUpdate({ ...f, dryRun: true });
  const statePath = path.join(f.stateDirectory, 'isolated-state.json');
  const state = JSON.parse(fs.readFileSync(statePath));
  state.repos[path.resolve(desktop.root).toLowerCase()].tree = git(desktop.root, ['rev-parse', 'main^{tree}']);
  fs.writeFileSync(statePath, JSON.stringify(state));
  assert.ok((await runIsolatedUpdate(f)).every(repo => !repo.needed));
  fs.rmSync(f.repos[0].artifact, { recursive: true });
  const plans = await runIsolatedUpdate(f);
  assert.equal(plans[0].needed, true);
  assert.equal(plans[1].needed, false);
});

test('installer and actual deferred reopen details attach to their existing stages', async t => {
  const f = fixture(t);
  fs.mkdirSync(f.stateDirectory);
  const reopenFile = path.join(f.stateDirectory, 'reopen.json');
  const timingFile = path.join(f.stateDirectory, 'installer-timings.json');
  await runIsolatedUpdate({ ...f, scopeFactory: async () => ({
    environment: { CARGO_TARGET_DIR: path.join(f.root, 'target'), ATLAS_BUILD_REOPEN_REQUEST: reopenFile },
    close: async () => fs.writeFileSync(path.join(f.stateDirectory, 'installer-reopen-timings.json'),
      JSON.stringify({ version: 1, elapsedMs: 5, outcome: 'passed', boundary: 'process-spawn', applicationReadyMeasured: false })),
  }), buildOverride: async (repo, plans) => {
    await f.buildOverride(repo, plans);
    if (repo.kind === 'desktop') fs.writeFileSync(timingFile, JSON.stringify({ version: 1, elapsedMs: 10,
      outcome: 'passed', stages: [{ name: 'installation', elapsedMs: 5, outcome: 'passed' }], buildDetailFresh: false }));
  } });
  const report = JSON.parse(fs.readFileSync(path.join(f.stateDirectory, 'updater-timings.json')));
  assert.equal(report.stages.find(stage => stage.name.includes('build installer')).installer.stages[0].elapsedMs, 5);
  assert.equal(report.stages.find(stage => stage.name === 'cleanup').installedReopen.elapsedMs, 5);
  assert.ok(f.logs.some(line => line.includes('process spawn only')));
  assert.equal(report.stages.filter(stage => stage.name.includes('build installer')).length, 1);
});

test('installer command carries an explicit timing destination across nested runtime artifact directories', async t => {
  const f = fixture(t, undefined, true);
  fs.mkdirSync(f.stateDirectory);
  const reopen = path.join(f.stateDirectory, 'reopen.json');
  const target = path.join(f.root, 'target');
  let called = false;
  await runIsolatedUpdate({ ...f, buildOverride: undefined,
    scopeFactory: async () => ({ environment: { CARGO_TARGET_DIR: target, ATLAS_BUILD_REOPEN_REQUEST: reopen }, close: async () => {} }),
    execute: async (name, args, options) => {
      if (name === 'pwsh.exe' && args.includes('-File')) {
        const kind = path.basename(options.cwd);
        const repo = { ...f.repos.find(repo => repo.kind === kind), snapshot: options.cwd };
        await f.buildOverride(repo, [{ snapshot: path.join(path.dirname(options.cwd), 'extension') }]);
        if (kind === 'desktop') {
          called = true;
          const proof = JSON.parse(options.env.ATLAS_BUILD_VALIDATED_SOURCE);
          assert.equal(proof.checkout, fs.realpathSync.native(options.cwd));
          assert.equal(proof.head, git(options.cwd, ['rev-parse', 'HEAD']));
          assert.equal(options.env.ATLAS_INSTALLER_TIMING_DIRECTORY, f.stateDirectory);
          // runtime:external changes ATLAS_ARTIFACT_DIR to a child run; the
          // dedicated destination must still point at the parent updater log.
          const childArtifacts = path.join(f.root, 'child-runtime-artifacts');
          assert.notEqual(options.env.ATLAS_INSTALLER_TIMING_DIRECTORY, childArtifacts);
          fs.writeFileSync(path.join(options.env.ATLAS_INSTALLER_TIMING_DIRECTORY, 'installer-timings.json'),
            JSON.stringify({ version: 1, elapsedMs: 10, outcome: 'passed', stages: [] }));
          fs.mkdirSync(path.join(target, 'release'), { recursive: true });
          fs.copyFileSync(repo.artifact, path.join(target, 'release', 'atlas-desktop.exe'));
          fs.writeFileSync(reopen, JSON.stringify({ executable: repo.artifact }));
        }
      }
      return f.execute(name, args, options);
    },
  });
  assert.equal(called, true);
  const report = JSON.parse(fs.readFileSync(path.join(f.stateDirectory, 'updater-timings.json')));
  assert.equal(report.stages.find(stage => stage.name.includes('build installer')).installer.status, 'available');
});

test('builds captured main, preserves live index/branch/edits, skips success and restores missing output', async (t) => {
  const f = fixture(t);
  const before = f.repos.map((repo) => [git(repo.root, ['status', '--porcelain']), git(repo.root, ['write-tree']), git(repo.root, ['symbolic-ref', 'HEAD'])]);
  await runIsolatedUpdate(f);
  assert.deepEqual(f.repos.map((repo) => [git(repo.root, ['status', '--porcelain']), git(repo.root, ['write-tree']), git(repo.root, ['symbolic-ref', 'HEAD'])]), before);
  assert.deepEqual(fs.readdirSync(path.join(f.stateDirectory, 'workspaces')), []);
  assert.ok(fs.existsSync(path.join(f.stateDirectory, 'cache', 'desktop-target')));
  assert.ok(f.logs.some((line) => line.includes('Extension published.')));
  assert.ok((await runIsolatedUpdate(f)).every((repo) => !repo.needed));
  fs.unlinkSync(f.repos[1].artifact);
  const restored = await runIsolatedUpdate(f);
  assert.equal(restored[0].needed, false);
  assert.equal(restored[1].needed, true);
});

test('a nested fixture scope cannot inherit the enclosing updater ownership or overwrite its diagnostics', async t => {
  const f = fixture(t);
  const outerLog = path.join(f.root, 'outer-updater.log');
  const poisoned = {
    ATLAS_BUILD_LOG: outerLog, ATLAS_BUILD_CONTROLLER: path.join(f.root, 'outer-controller'),
    ATLAS_BUILD_CONNECTION: 'outer-connection', ATLAS_BUILD_SESSION: 'outer-session',
    ATLAS_BUILD_PARENT_SCOPE: 'outer-parent', ATLAS_BUILD_REOPEN_REQUEST: 'outer-reopen',
    ATLAS_RUNTIME_SLOT: 'outer-slot', ATLAS_RUNTIME_HOST_BINARY: 'outer-host',
    ATLAS_COMMAND_CWD: 'outer-cwd', ATLAS_COMMAND_OUTPUT_OWNER: 'outer-output',
    ATLAS_CHECKOUT_INFO: 'outer-checkout', ATLAS_ARTIFACT_DIR: 'outer-artifacts',
    CARGO_TARGET_DIR: 'outer-target', CARGO_INCREMENTAL: 'outer-incremental',
    RUSTC_WRAPPER: 'outer-wrapper', SCCACHE_DIR: 'outer-cache',
  };
  const before = Object.fromEntries(Object.keys(poisoned).map(key => [key, process.env[key]]));
  fs.writeFileSync(outerLog, 'real updater diagnostics');
  Object.assign(process.env, poisoned);
  try {
    await runIsolatedUpdate({ ...f, execute: (name, args, options) => {
      assert.equal(options.logFile, path.join(f.stateDirectory, 'build-latest.log'));
      for (const key of Object.keys(poisoned).filter(key => key !== 'CARGO_TARGET_DIR')) {
        assert.equal(options.env[key], undefined, `${key} must come from the selected scope`);
      }
      assert.equal(options.env.CARGO_TARGET_DIR, path.join(f.root, 'state', 'cache', 'desktop-target'));
      const pathKey = Object.keys(process.env).find(key => key.toUpperCase() === 'PATH');
      assert.equal(options.env[pathKey], process.env[pathKey]);
      assert.equal(options.env.ATLAS_TEST_PROVIDER_SOURCES, process.env.ATLAS_TEST_PROVIDER_SOURCES);
      return f.execute(name, args, options);
    } });
    assert.equal(fs.readFileSync(outerLog, 'utf8'), 'real updater diagnostics');
    assert.equal(fs.existsSync(path.join(f.root, 'updater-timings.json')), false);
    assert.ok(fs.existsSync(path.join(f.stateDirectory, 'updater-timings.json')));
  } finally {
    for (const [key, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});

test('the selected native scope supplies authoritative ownership and compiler settings without losing user configuration', () => {
  const selected = { ATLAS_BUILD_CONTROLLER: 'selected-controller', ATLAS_BUILD_CONNECTION: 'selected-connection',
    ATLAS_BUILD_SESSION: 'selected-session', ATLAS_BUILD_PARENT_SCOPE: 'selected-parent',
    ATLAS_BUILD_LOG: 'selected-log', ATLAS_BUILD_REOPEN_REQUEST: 'selected-reopen',
    CARGO_TARGET_DIR: 'selected-target', CARGO_INCREMENTAL: '0', RUSTC_WRAPPER: 'selected-wrapper', SCCACHE_DIR: 'selected-cache' };
  const user = { PATH: 'user-tool-path', ATLAS_TEST_PROVIDER_SOURCES: '{"fixture":"user-source"}',
    CODEX_EXECUTABLE: 'user-codex', CARGO_BUILD_JOBS: '4', ATLAS_UPDATER_REPAIR_ACTIVE: '1' };
  const inherited = { ...user, ...Object.fromEntries(Object.keys(selected).map(key => [key, 'outer-scope'])),
    ATLAS_RUNTIME_SLOT: 'outer-slot', ATLAS_COMMAND_CWD: 'outer-cwd', ATLAS_ARTIFACT_DIR: 'outer-artifacts' };
  assert.deepEqual(isolatedBuildEnvironment(selected, 'workspace', inherited), {
    ...user, ...selected, EXTENSION_SOURCE: path.join('workspace', 'extension'),
  });
});

test('build proxy configuration survives mixed-case Windows environment keys with one authoritative value', () => {
  for (const key of ['ATLAS_BUILD_PROXY_URL', 'atlas_build_proxy_url', 'Atlas_Build_Proxy_Url']) {
    const inherited = { [key]: 'http://127.0.0.1:12345', atlas_build_controller: 'outer-controller' };
    const environment = isolatedBuildEnvironment({}, 'workspace', inherited);
    assert.equal(environment.ATLAS_BUILD_PROXY_URL, inherited[key]);
    assert.deepEqual(Object.keys(environment).filter(name => name.toUpperCase().startsWith('ATLAS_BUILD_')), ['ATLAS_BUILD_PROXY_URL']);
    for (const selectedKey of ['ATLAS_BUILD_PROXY_URL', 'Atlas_Build_Proxy_Url']) {
      const selected = isolatedBuildEnvironment({ [selectedKey]: 'http://127.0.0.1:23456' }, 'workspace', inherited);
      assert.equal(selected.ATLAS_BUILD_PROXY_URL, 'http://127.0.0.1:23456');
      assert.deepEqual(Object.keys(selected).filter(name => name.toUpperCase().startsWith('ATLAS_BUILD_')), ['ATLAS_BUILD_PROXY_URL']);
    }
  }
});

test('failed build preserves output, cleans workspace and reports outstanding steps', async (t) => {
  const f = fixture(t);
  await assert.rejects(runIsolatedUpdate({ ...f, buildOverride: () => { throw new Error('fixture failure'); } }), /fixture failure/);
  assert.deepEqual(fs.readdirSync(path.join(f.stateDirectory, 'workspaces')), []);
  assert.equal(fs.existsSync(path.join(f.stateDirectory, 'isolated-state.json')), false);
  assert.ok(f.logs.some((line) => line.startsWith('Outstanding:')));
});

test('an Extension-only rebuild requests no Rust target or reservation', async (t) => {
  const f = fixture(t);
  await runIsolatedUpdate(f);
  fs.rmSync(f.repos[0].artifact, { recursive: true });
  let options;
  await runIsolatedUpdate({ ...f, scopeFactory: async (...args) => {
    options = args[2];
    return { environment: {}, close: async () => {} };
  } });
  assert.deepEqual(options, { rust: false, stableSnapshots: true });
});

test('dry run does not create state or workspaces', async (t) => {
  const f = fixture(t);
  await runIsolatedUpdate({ ...f, dryRun: true });
  assert.equal(fs.existsSync(f.stateDirectory), false);
});

test('managed snapshot path holds both sources and is cleaned only after scope closure', async (t) => {
  const f = fixture(t);
  let control, workspace, closed = false;
  const plans = await runIsolatedUpdate({ ...f, scopeFactory: async (_root, directory, options) => {
    assert.equal(options.stableSnapshots, true);
    control = directory;
    workspace = path.join(path.dirname(directory), 'run-stable-fixture');
    fs.mkdirSync(workspace);
    return { workspace, environment: { CARGO_TARGET_DIR: path.join(f.root, 'target') }, close: async () => {
      assert.ok(fs.existsSync(path.join(workspace, 'desktop', 'source.txt')));
      assert.ok(fs.existsSync(path.join(workspace, 'extension', 'source.txt')));
      assert.ok(fs.existsSync(control));
      closed = true;
    } };
  } });
  assert.ok(plans.every(repo => path.dirname(repo.snapshot) === workspace));
  assert.equal(closed, true);
  assert.equal(fs.existsSync(workspace), false);
  assert.equal(fs.existsSync(control), false);
});

test('failed scope cleanup retains workspaces for managed recovery', async (t) => {
  const f = fixture(t);
  let workspace;
  await assert.rejects(runIsolatedUpdate({ ...f, scopeFactory: async (_root, directory) => {
    workspace = directory;
    return { environment: { CARGO_TARGET_DIR: path.join(f.root, 'target') },
      close: async () => { throw new Error('scope fixture cleanup failed'); } };
  } }), /scope fixture cleanup failed/);
  assert.ok(fs.existsSync(workspace));
});

test('managed scope cleanup preserves pinned snapshots and a subsequent owner of the same path', async (t) => {
  for (const scenario of ['surviving-child', 'subsequent-owner']) {
    const f = fixture(t);
    let workspace, control;
    await runIsolatedUpdate({ ...f, scopeFactory: async (_root, directory) => {
      control = directory;
      workspace = path.join(path.dirname(directory), 'run-managed-fixture');
      fs.mkdirSync(workspace);
      return { workspace, managedWorkspaces: true,
        environment: { CARGO_TARGET_DIR: path.join(f.root, 'target') }, close: async () => {
          // A successful close releases the updater scope. A child's lease can
          // retain its source, or the next scope can already own this slot.
          assert.ok(fs.existsSync(path.join(workspace, 'desktop', 'source.txt')));
          fs.writeFileSync(path.join(workspace, 'owner.txt'), scenario);
          fs.writeFileSync(path.join(control, 'owner.txt'), scenario);
          if (scenario === 'subsequent-owner') {
            fs.writeFileSync(path.join(workspace, 'desktop', 'source.txt'), 'next captured revision');
          }
        } };
    } });
    assert.equal(fs.readFileSync(path.join(workspace, 'owner.txt'), 'utf8'), scenario);
    assert.equal(fs.readFileSync(path.join(control, 'owner.txt'), 'utf8'), scenario);
    assert.equal(fs.readFileSync(path.join(workspace, 'desktop', 'source.txt'), 'utf8'),
      scenario === 'subsequent-owner' ? 'next captured revision' : 'committed');
  }
});

test('older managed controller environment retains pinned workspaces without ownership flag', async (t) => {
  const f = fixture(t);
  let workspace;
  await runIsolatedUpdate({ ...f, scopeFactory: async (_root, directory) => {
    workspace = directory;
    return { environment: { CARGO_TARGET_DIR: path.join(f.root, 'target'),
      // Child Git commands use the inherited managed launcher when present.
      // Keep its real lease; fixture identifiers only model unmanaged test runs.
      ATLAS_BUILD_CONNECTION: process.env.ATLAS_BUILD_CONNECTION ?? '{"fixture":"connection"}',
      ATLAS_BUILD_PARENT_SCOPE: process.env.ATLAS_BUILD_PARENT_SCOPE ?? 'fixture-parent' },
      close: async () => {} };
  } });
  assert.equal(fs.readFileSync(path.join(workspace, 'desktop', 'source.txt'), 'utf8'), 'committed');
  assert.equal(fs.readFileSync(path.join(workspace, 'extension', 'source.txt'), 'utf8'), 'committed');
});

test('publication recovers interrupted rename and rejects incomplete replacement', (t) => {
  const f = fixture(t);
  const destination = path.join(f.root, 'published');
  fs.mkdirSync(`${destination}.atlas-previous`);
  fs.writeFileSync(path.join(`${destination}.atlas-previous`, 'manifest.json'), 'old');
  recoverPublication(destination);
  assert.equal(fs.readFileSync(path.join(destination, 'manifest.json'), 'utf8'), 'old');
  assert.throws(() => publishExtension(f.repos[0].root, destination), /missing its manifest/);
  assert.equal(fs.readFileSync(path.join(destination, 'manifest.json'), 'utf8'), 'old');
  assert.throws(() => removeWorkspace(f.root, f.repos[0].root), /Refusing cleanup/);
});

test('moving both main refs during the build does not change either captured revision', async (t) => {
  const f = fixture(t);
  let moved = false;
  const original = f.execute;
  const plans = await runIsolatedUpdate({ ...f, execute: async (...args) => {
    if (!moved) {
      moved = true;
      for (const repo of f.repos) {
        git(repo.root, ['add', '.']);
        git(repo.root, ['commit', '-m', 'ongoing work committed later']);
        git(repo.root, ['update-ref', 'refs/heads/main', 'HEAD']);
      }
    }
    return original(...args);
  } });
  for (const repo of plans) assert.notEqual(git(repo.root, ['rev-parse', 'main']), repo.head);
});

test('command keeps raw output in the log and emits only recognized status', async (t) => {
  const f = fixture(t);
  const logFile = path.join(f.root, 'command.log');
  const statuses = [];
  await command(process.execPath, ['-e', 'console.log("compiler chatter"); console.log("Installing and reopening Atlas silently...")'],
    { cwd: f.root, env: process.env, logFile, status: (value) => statuses.push(value) });
  assert.deepEqual(statuses, ['Desktop: installing and reopening']);
  assert.match(fs.readFileSync(logFile, 'utf8'), /compiler chatter/);
});

test('a main revision without a lockfile uses npm install only inside its snapshot', async (t) => {
  const f = fixture(t);
  const repo = f.repos[0];
  git(repo.root, ['rm', 'package-lock.json']);
  git(repo.root, ['commit', '-m', 'omit lockfile']);
  git(repo.root, ['update-ref', 'refs/heads/main', 'HEAD']);
  let usedFallback = false;
  await assert.rejects(runIsolatedUpdate({ ...f, execute: async (name, args, options) => {
    if (name === 'pwsh.exe') {
      assert.match(args.join(' '), /npm.cmd install --no-audit/);
      assert.notEqual(options.cwd, repo.root);
      usedFallback = true;
      throw new Error('fixture stop after install selection');
    }
    return command(name, args, options);
  } }), /fixture stop/);
  assert.equal(usedFallback, true);
  assert.equal(fs.existsSync(path.join(repo.root, 'package-lock.json')), false);
});

test('command logs are bounded and declare truncation while status still arrives', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-log-test-'));
  t.after(() => { assert.equal(path.dirname(root), fs.realpathSync(os.tmpdir())); fs.rmSync(root, {recursive:true, force:true}); });
  const logFile = path.join(root, 'command.log'), statuses = [];
  await command(process.execPath, ['-e', 'process.stdout.write("x".repeat(17*1024**2)); console.log("Installing and reopening Atlas silently...")'],
    {cwd:root,env:process.env,logFile,status:value=>statuses.push(value)});
  assert.ok(fs.statSync(logFile).size <= 16*1024**2);
  assert.match(fs.readFileSync(logFile,'utf8'), /Atlas log truncated/);
  assert.deepEqual(statuses, ['Desktop: installing and reopening']);
});

test('Desktop Rust tests receive committed provider snapshots inside the update workspace', async t => {
  const f = fixture(t);
  const provider = path.join(f.root, 'atlas-civitai');
  fs.mkdirSync(provider);
  git(provider, ['init', '-b', 'main']);
  git(provider, ['config', 'user.email', 'test@example.invalid']);
  git(provider, ['config', 'user.name', 'Test']);
  fs.writeFileSync(path.join(provider, 'manifest.json'), '{"id":"civitai"}');
  fs.writeFileSync(path.join(provider, 'Cargo.toml'), '# committed provider');
  git(provider, ['add', '.']);
  git(provider, ['commit', '-m', 'provider fixture']);
  fs.writeFileSync(path.join(provider, 'Cargo.toml'), '# unfinished provider');
  const desktop = f.repos.find(repo => repo.kind === 'desktop');
  fs.mkdirSync(path.join(desktop.root, 'scripts'));
  fs.writeFileSync(path.join(desktop.root, 'scripts', 'provider-test-sources.mjs'),
    `export function providerTestSources(root) {
      if (root !== ${JSON.stringify(desktop.root)}) throw new Error("Wrong source root");
      return [{id:"civitai", source:${JSON.stringify(provider)}}];
    }`);
  git(desktop.root, ['add', 'scripts/provider-test-sources.mjs']);
  git(desktop.root, ['commit', '--only', 'scripts/provider-test-sources.mjs', '-m', 'declare external test fixture']);
  git(desktop.root, ['update-ref', 'refs/heads/main', 'HEAD']);
  let checked = false;
  await runIsolatedUpdate({ ...f, execute: async (name, args, options) => {
    if (name === 'pwsh.exe' && args.join(' ').includes('npm.cmd run test:rust')) {
      const sources = JSON.parse(options.env.ATLAS_TEST_PROVIDER_SOURCES);
      assert.equal(path.dirname(path.dirname(sources.civitai)), path.dirname(options.cwd));
      assert.notEqual(sources.civitai, provider);
      assert.equal(fs.readFileSync(path.join(sources.civitai, 'Cargo.toml'), 'utf8'), '# committed provider');
      checked = true;
    }
    return f.execute(name, args, options);
  } });
  assert.equal(checked, true);
  assert.equal(fs.readFileSync(path.join(provider, 'Cargo.toml'), 'utf8'), '# unfinished provider');
  assert.deepEqual(fs.readdirSync(path.join(f.stateDirectory, 'workspaces')), []);
});

test('Rust timing detail is retained on its existing stage and stale reports are never reused', async t => {
  for (const kind of ['v3', 'v2', 'missing', 'invalid', 'failed']) {
    const f = fixture(t);
    const file = path.join(f.stateDirectory, 'rust-test-timings.json');
    fs.mkdirSync(f.stateDirectory);
    fs.writeFileSync(file, JSON.stringify({ version: 3, elapsedMs: 999999, stages: [], cargoPhases: [] }));
    const originalError = new Error('original command failure');
    const operation = runIsolatedUpdate({ ...f, execute: async (name, args, options) => {
      if (name === 'pwsh.exe' && args.join(' ').includes('npm.cmd run test:rust')) {
        assert.equal(fs.existsSync(file), false);
        if (kind !== 'missing') fs.writeFileSync(file, kind === 'invalid' ? '{' : JSON.stringify({
          version: kind === 'v2' ? 2 : 3, elapsedMs: 10, outcome: kind === 'failed' ? 'failed' : 'passed',
          stages: [{ name: 'rust-workspace', elapsedMs: 10, outcome: kind === 'failed' ? 'failed' : 'passed' }],
          cargoPhases: [{ name: 'rust-workspace', compilationMs: 4, executionMs: 6, unattributedMs: 0,
            outcome: kind === 'failed' ? 'failed' : 'passed', boundary: 'build-finished', executionIncludesDoctestCompilation: true }],
        }));
        if (kind === 'failed') throw originalError;
      }
      return f.execute(name, args, options);
    } });
    if (kind === 'failed') await assert.rejects(operation, error => {
      assert.deepEqual(error.cause.failures, [{ check: 'test:rust', error: originalError }]);
      return true;
    });
    else await operation;
    const report = JSON.parse(fs.readFileSync(path.join(f.stateDirectory, 'updater-timings.json'), 'utf8'));
    const stages = report.stages.filter(stage => stage.name.endsWith(': run Rust tests'));
    assert.equal(stages.length, 1);
    assert.equal(stages[0].rustTests.status, kind === 'v2' ? 'legacy' : ['missing', 'invalid'].includes(kind) ? 'unavailable' : 'available');
    assert.equal(stages[0].outcome, kind === 'failed' ? 'failed' : 'passed');
    if (kind === 'v3') assert.ok(f.logs.some(line => line.includes('Rust test compilation:')));
  }
});
