import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { access, copyFile, mkdir, mkdtemp, readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { buildExtension } from '../src/release-core.mjs';

const run = promisify(execFile);
const incoming = '.local/state/extensions-catalog/incoming';

export async function buildCatalogArchive({ root, version }) {
  const archive = archivePath(root, version);
  await mkdir(path.dirname(archive), { recursive: true });
  const staging = await mkdtemp(path.join(path.dirname(archive), '.catalog-'));
  try {
    const destination = path.join(staging, 'extension');
    const stagedArchive = path.join(staging, 'extension.zip');
    await buildExtension({ channel: 'stable', destination, root });
    if (process.platform === 'win32') {
      const entries = await readdir(destination);
      await run('tar.exe', ['-a', '-cf', stagedArchive, '-C', destination, ...entries], { windowsHide: true });
    } else {
      await run('zip', ['-qr', stagedArchive, '.'], { cwd: destination });
    }
    await copyFile(stagedArchive, archive, constants.COPYFILE_EXCL);
    return archive;
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

export async function publishCatalogArchive({ host, root, version }) {
  const archive = archivePath(root, version);
  await access(archive, constants.R_OK);
  const stagedName = `atlas-${version}-${randomUUID()}.zip`;
  const sshOptions = ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10'];
  await run('scp', [...sshOptions, archive, `${host}:${incoming}/${stagedName}`], { windowsHide: true });
  const command = `"$HOME/.local/bin/extensions-catalog-publish" atlas ${version} "$HOME/${incoming}/${stagedName}"`;
  const { stdout } = await run('ssh', [...sshOptions, host, command], { windowsHide: true });
  console.log(stdout.trim());
}

function archivePath(root, version) {
  if (!/^\d+\.\d+\.\d+$/.test(version ?? '')) {
    throw new Error('A release version such as 3.8.0 is required.');
  }
  return path.join(root, 'dist', `atlas-extension-${version}-catalog.zip`);
}
