import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { waitForChoice } from '../../scripts/smart-rebuild/main-changes.mjs';

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-restart-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

test('a local choice cleans up, but cannot proceed after losing a cancellation race', async t => {
  const dir = fixture(t);
  assert.equal(await waitForChoice(dir, async () => 's'), 's');
  assert.deepEqual(fs.readdirSync(dir), []);
  await assert.rejects(waitForChoice(dir, async () => {
    fs.unlinkSync(path.join(dir, fs.readdirSync(dir)[0]));
    return 'c';
  }), /cancelled by another/);
});

test('Dev hosts are exempt only while running the managed debug app', { skip: process.platform !== 'win32' }, () => {
  const result = spawnSync('pwsh.exe', ['-NoProfile', '-Command', `
    $ErrorActionPreference = 'Stop'
    . ./scripts/update-processes.ps1
    $desktop = [IO.Path]::GetFullPath((Join-Path $PWD '../atlas-desktop'))
    # The checkout itself may be under the real AtlasBuild/workspaces directory.
    $env:LOCALAPPDATA = Join-Path $PWD 'mock-local-app-data'
    $launcher = [pscustomobject]@{ Name='node.exe'; ProcessId=1; CreationDate=1
      CommandLine="node $desktop/node_modules/@tauri-apps/cli/tauri.js dev --config test".Replace('/', '\\') }
    $cargo = [pscustomobject]@{ Name='cargo.exe'; ProcessId=2; ParentProcessId=1; CreationDate=2
      CommandLine='"cargo" run --no-default-features --color always --' }
    $app = [pscustomobject]@{ Name='atlas-desktop.exe'; ProcessId=3; ParentProcessId=2; CreationDate=3
      ExecutablePath="$desktop/.cache/atlas-build/resources/$(New-Guid)/debug/atlas-desktop.exe".Replace('/', '\\') }
    Assert-RecoverySafe @($launcher,$cargo,$app) 456 $false
    $updater = [pscustomobject]@{ Name='node.exe'; ProcessId=4
      CommandLine="node $(Join-Path $env:LOCALAPPDATA 'AtlasBuild/workspaces/test/update.js')" }
    $launcher | Add-Member NoteProperty ParentProcessId 4
    try {
      Assert-RecoverySafe @($updater,$launcher,$cargo,$app) 456 $false
      throw 'Updater descendants must block recovery'
    } catch {
      if ($_.Exception.Message -notlike '*PID 2 cargo.exe (Atlas update)*') { throw }
    }
    if (Get-AtlasDevHosts @($launcher,$cargo)) { throw 'No running app' }
    $cargo.CommandLine = 'cargo build'
    if (Get-AtlasDevHosts @($launcher,$cargo,$app)) { throw 'Active build' }
  `], { windowsHide: true, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stdout + result.stderr);
});

test('an opaque service shell needs matching task, action and children', { skip: process.platform !== 'win32' }, () => {
  const result = spawnSync('pwsh.exe', ['-NoProfile', '-Command', `
    $ErrorActionPreference = 'Stop'
    . ./scripts/update-processes.ps1
    $shell = [pscustomobject]@{ Name='pwsh.exe'; ProcessId=23; SessionId=0 }
    $child = [pscustomobject]@{ Name='ollama.exe'; ParentProcessId=23; SessionId=0 }
    $instance = [pscustomobject]@{ EnginePID=23; CurrentAction='C:\\PowerShell\\pwsh.exe'; Path='\\Service' }
    $action = [pscustomobject]@{ Path=$instance.CurrentAction; Arguments='-File C:\\Service\\Run-Ollama.ps1' }
    $scheduler = [pscustomobject]@{}
    $scheduler | Add-Member ScriptMethod Connect {}
    $scheduler | Add-Member ScriptMethod GetRunningTasks { $instance }
    $scheduler | Add-Member ScriptMethod GetFolder { $this }
    $scheduler | Add-Member ScriptMethod GetTask { @{ Definition=@{ Actions=@($action) } } }
    function New-Object { return $scheduler }
    if (-not (Test-ScheduledOllamaHost $shell @($child))) { throw 'Expected verified host' }
    $extra = [pscustomobject]@{ Name='helper.exe'; ParentProcessId=23; SessionId=0 }
    if (Test-ScheduledOllamaHost $shell @($child,$extra)) { throw 'Unexpected child' }
    $instance.EnginePID = 24
    if (Test-ScheduledOllamaHost $shell @($child)) { throw 'Wrong PID' }
    $instance.EnginePID = 23
    $action.Arguments = '-File C:\\Build.ps1'
    if (Test-ScheduledOllamaHost $shell @($child)) { throw 'Wrong action' }
  `], { windowsHide: true, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stdout + result.stderr);
});

test('only a confirmed idle choice can release the real owner and allow retry',
  { skip: process.platform !== 'win32', timeout: 60000 }, async t => {
    const root = fixture(t);
    const dir = path.join(root, 'AtlasBuild');
    fs.mkdirSync(dir);
    for (const file of ['recover-update-lock.ps1', 'update-lock-prompt.ps1', 'update-processes.ps1']) {
      fs.copyFileSync(path.resolve(import.meta.dirname, '../../scripts', file), path.join(root, file));
    }
    const lock = path.join(dir, 'update.lock');
    const entry = path.join(root, 'smart-rebuild.mjs');
    const source = new URL('../../scripts/smart-rebuild/main-changes.mjs', import.meta.url);
    fs.writeFileSync(entry, `
      import fs from 'node:fs';
      import { waitForChoice } from '${source.href}';
      fs.writeFileSync(${JSON.stringify(lock)}, String(process.pid));
      try {
        await waitForChoice(${JSON.stringify(dir)}, signal => new Promise((resolve, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason));
          console.log('waiting');
        }));
      } catch (error) {
        if (!error.message.includes('cancelled by another')) throw error;
      } finally { fs.unlinkSync(${JSON.stringify(lock)}); }
    `);
    const child = spawn(process.execPath, [entry], { windowsHide: true });
    const done = once(child, 'exit');
    t.after(() => { if (child.exitCode === null) child.kill(); });
    await once(child.stdout, 'data');
    const runner = path.join(root, 'exercise.ps1');
    fs.writeFileSync(runner, `
      $ErrorActionPreference = 'Stop'
      . "$PSScriptRoot/update-lock-prompt.ps1"
      function Read-Host { if ($env:CASE -eq 'decline') { return 'n' }; return 'y' }
      $global:scans = 0
      function Get-CimInstance {
        $global:scans++
        $entry = Join-Path $PSScriptRoot 'smart-rebuild.mjs'
        if ($env:CASE -eq 'foreign') { $entry += '.other' }
        [pscustomobject]@{ ProcessId = ${child.pid}; Name = 'node.exe'; ExecutablePath = $env:NODE_EXE
          CommandLine = ('"' + $env:NODE_EXE + '" "' + $entry + '"'); CreationDate = (Get-Process -Id ${child.pid}).StartTime }
        if ($env:CASE -eq 'busy' -or ($env:CASE -eq 'race' -and $global:scans -gt 1)) {
          [pscustomobject]@{ ProcessId = 123; ParentProcessId = ${child.pid}; Name = 'helper.exe' }
        }
        if ($env:CASE -eq 'install') { [pscustomobject]@{ ProcessId = 124; Name = 'Atlas-setup.exe' } }
      }
      if (Confirm-UpdateLockRecovery -UpdateExitCode 73 -Interactive $true -ReadAnswer { 'y' }) { Write-Host 'RETRY' }
    `);
    for (const scenario of ['decline', 'foreign', 'busy', 'install', 'race', 'confirm']) {
      const result = spawnSync('pwsh.exe', ['-NoProfile', '-File', runner], {
        windowsHide: true, timeout: 15000, encoding: 'utf8',
        env: { ...process.env, LOCALAPPDATA: root, NODE_EXE: process.execPath, CASE: scenario },
      });
      assert.ifError(result.error);
      if (scenario === 'confirm') {
        assert.equal(result.status, 0, result.stdout + result.stderr);
        assert.match(result.stdout, /RETRY/);
      } else {
        assert.notEqual(result.status, 0, scenario);
        assert.equal(fs.readFileSync(lock, 'utf8'), String(child.pid));
        assert.equal(fs.readdirSync(dir).filter(file => file.endsWith('.waiting')).length, 1);
      }
    }
    assert.equal((await done)[0], 0);
    assert.deepEqual(fs.readdirSync(dir), []);
  });
