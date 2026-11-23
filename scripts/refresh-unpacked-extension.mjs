import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import { loadBuildEnv } from '../src/build-config.mjs';

const run = promisify(execFile);

export async function refreshConfiguredUnpackedExtensions(root) {
  if (process.platform !== 'win32') return;

  try {
    const configuration = loadBuildEnv(root).ATLAS_EXTENSION_UNPACKED_CONFIG;
    if (!configuration) return;

    const { stdout } = await run('pwsh.exe', [
      '-NoProfile', '-NonInteractive', '-File',
      path.join(root, 'scripts', 'update-unpacked-extension.ps1'),
      '-Configuration', path.resolve(root, configuration),
    ], { cwd: root, windowsHide: true, timeout: 180_000 });
    if (stdout.trim()) console.log(stdout.trim());
  } catch (error) {
    if (error.stdout?.trim()) console.log(error.stdout.trim());
    console.warn('Could not refresh the configured unpacked Atlas copies. The catalog is still available. '
      + 'Rerun update-unpacked-extension.ps1 with the same configuration to retry.');
    if (error.stderr?.trim()) console.warn(error.stderr.trim());
  }
}
