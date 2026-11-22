import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { access, copyFile, mkdir, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { buildExtension } from '../src/release-core.mjs';

const run = promisify(execFile);
const incoming = '.local/state/extensions-catalog/incoming';
const sshOptions = ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10'];
const publisher = '"$HOME/.local/bin/extensions-catalog-publish"';
const versionPattern = /^\d+\.\d+\.\d+$/;

export async function buildCatalogArchive({ root, version }) {
  const archive = archivePath(root, version);
  await mkdir(path.dirname(archive), { recursive: true });
  const staging = await mkdtemp(path.join(path.dirname(archive), '.catalog-'));
  try {
    const destination = path.join(staging, 'extension');
    await buildExtension({ channel: 'stable', destination, root });
    await archiveDirectory(destination, archive);
    return archive;
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

export async function publishCatalogArchive({ host, root, version }) {
  return uploadArchive({ host, version, archive: archivePath(root, version) });
}

export async function readCatalogVersion({ host, root }) {
  validateCatalogHost(host);
  const { stdout } = await run('ssh', [...sshOptions, host, `${publisher} atlas-version`], {
    cwd: root, windowsHide: true, timeout: 30_000,
  });
  const version = stdout.trim();
  if (version && !versionPattern.test(version)) throw new Error('Invalid signed Atlas catalog version.');
  return version || null;
}

export async function publishCatalogBuild({ host, root, version, directory, revision, fingerprint }) {
  if (!versionPattern.test(version) || !/^[a-f0-9]{40}$/.test(revision) || !/^[a-f0-9]{64}$/.test(fingerprint)) {
    throw new Error('Catalog publication requires the captured version, Git revision, and output fingerprint.');
  }
  function alreadyPublished(current) {
    if (!current) return false;
    const requestedParts = version.split('.').map(Number);
    for (const [index, part] of current.split('.').map(Number).entries()) {
      if (part !== requestedParts[index]) return part > requestedParts[index];
    }
    return true;
  }
  if (alreadyPublished(await readCatalogVersion({ host, root }))) return { published: false };
  const manifest = JSON.parse(await readFile(path.join(directory, 'manifest.json'), 'utf8'));
  const compatibility = JSON.parse(await readFile(path.join(directory, 'atlas-desktop-compatibility.json'), 'utf8'));
  if (manifest.version !== version || compatibility.channel !== 'stable') {
    throw new Error('Captured catalog output is not the expected Stable version.');
  }
  const archive = path.join(root, 'dist', 'catalog-releases', `atlas-${version}-${revision}-${fingerprint}.zip`);
  try {
    await access(archive, constants.R_OK);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    await mkdir(path.dirname(archive), { recursive: true });
    await archiveDirectory(directory, archive);
  }
  try {
    await uploadArchive({ host, version, archive });
  } catch (error) {
    const current = await readCatalogVersion({ host, root }).catch(() => null);
    if (!alreadyPublished(current)) throw error;
  }
  return { published: true };
}

async function archiveDirectory(directory, archive) {
  const staging = await mkdtemp(path.join(path.dirname(archive), '.archive-'));
  try {
    const stagedArchive = path.join(staging, 'extension.zip');
    if (process.platform === 'win32') {
      const entries = (await readdir(directory)).sort();
      await run('tar.exe', ['-a', '-cf', stagedArchive, '-C', directory, ...entries], { windowsHide: true });
    } else {
      await run('zip', ['-qr', stagedArchive, '.'], { cwd: directory });
    }
    await copyFile(stagedArchive, archive, constants.COPYFILE_EXCL);
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

async function uploadArchive({ host, version, archive }) {
  validateCatalogHost(host);
  await access(archive, constants.R_OK);
  const stagedName = `atlas-${version}-${randomUUID()}.zip`;
  const settings = { windowsHide: true, timeout: 120_000 };
  await run('scp', [...sshOptions, archive, `${host}:${incoming}/${stagedName}`], settings);
  const command = `${publisher} atlas ${version} "$HOME/${incoming}/${stagedName}"`;
  const { stdout } = await run('ssh', [...sshOptions, host, command], settings);
  console.log(stdout.trim());
}

function archivePath(root, version) {
  if (!versionPattern.test(version ?? '')) {
    throw new Error('A release version such as 3.8.0 is required.');
  }
  return path.join(root, 'dist', `atlas-extension-${version}-catalog.zip`);
}

export function validateCatalogHost(host) {
  if (!/^(?:[a-zA-Z0-9][\w.-]*@)?[a-zA-Z0-9][\w.-]*$/.test(host ?? '')) {
    throw new Error('Set ATLAS_EXTENSION_CATALOG_SSH to the catalog SSH destination before releasing.');
  }
}
