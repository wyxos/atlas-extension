import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { command } from '../scripts/smart-rebuild/command.mjs';

test('command resource mode is explicit and suppresses inherited bypass flags', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-command-resources-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const env = { ...process.env, ATLAS_BUILD_CONTROLLER: '', atlas_command_frontend_only: '1' };
  const options = { cwd: root, env, logFile: path.join(root, 'command.log'), captureStdout: true };
  const args = ['-e', "process.stdout.write(process.env.ATLAS_COMMAND_FRONTEND_ONLY ?? 'native');"];
  assert.equal((await command(process.execPath, args, options)).stdout, 'native');
  assert.equal((await command(process.execPath, args, { ...options, frontendOnly: true })).stdout, '1');
  assert.equal((await command(process.execPath, args, options)).stdout, 'native');
  await assert.rejects(command(process.execPath, args, { ...options, frontendOnly: '1' }), /Invalid command resource mode/);
});
