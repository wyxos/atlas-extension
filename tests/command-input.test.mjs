import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { command } from '../scripts/smart-rebuild/isolated.mjs';

test('prompt commands receive EOF while the managed supervisor retains its liveness pipe', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-command-input-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const scripts = path.join(root, 'scripts');
  fs.mkdirSync(scripts);
  fs.writeFileSync(path.join(scripts, 'runtime-launcher.mjs'), `
    import { spawn } from 'node:child_process';
    if (process.argv[2] !== 'runtime:external') process.exit(2);
    process.stdin.resume();
    process.stdin.on('end', () => { console.error('Supervisor lost liveness input'); process.exit(3); });
    const child = spawn(process.argv[3], process.argv.slice(4), { stdio: 'inherit', windowsHide: true });
    child.on('close', code => process.exit(code ?? 1));
  `);
  const tool = path.join(root, 'prompt-cli.mjs');
  fs.writeFileSync(tool, `
    // A failure deadline makes an inherited open pipe fail instead of hanging the suite.
    const deadline = setTimeout(() => { console.error('CLI waited for input'); process.exit(4); }, 3000);
    process.stdin.resume();
    process.stdin.once('end', () => { clearTimeout(deadline); console.log('CLI received EOF'); });
  `);
  for (const managed of [false, true]) {
    const result = await command(process.execPath, [tool], { cwd: root,
      env: { ...process.env, ATLAS_BUILD_CONTROLLER: managed ? root : '' },
      logFile: path.join(root, `command-${managed}.log`), captureStdout: true, stdin: 'ignore' });
    assert.equal(result.stdout.trim(), 'CLI received EOF');
  }
  // The ordinary liveness/input behavior remains the default for other commands.
  await assert.rejects(command(process.execPath, [tool], { cwd: root,
    env: { ...process.env, ATLAS_BUILD_CONTROLLER: '' }, logFile: path.join(root, 'ordinary.log') }),
  error => error.exitCode === 4 && error.diagnostics.includes('CLI waited for input'));
});
