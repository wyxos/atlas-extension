import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { buildExtension, loadBuildEnv } from '../src/release-core.mjs';
import { reloadUnpacked } from './reload-unpacked.mjs';

const run = promisify(execFile);

// Unpacked dev copies are built locally: the catalog only publishes Stable.
export function readDevExtensionPaths(configurationPath) {
  const paths = JSON.parse(fs.readFileSync(configurationPath, 'utf8')).devExtensionPaths ?? [];
  if (!Array.isArray(paths) || paths.some(folder => typeof folder !== 'string' || !path.isAbsolute(folder))) {
    throw new Error('devExtensionPaths must list absolute local folders.');
  }
  return paths;
}

export function readDevBuild(directory) {
  const read = name => JSON.parse(fs.readFileSync(path.join(directory, name), 'utf8'));
  const manifest = read('manifest.json');
  const compatibility = read('atlas-desktop-compatibility.json');
  if (compatibility.channel !== 'dev' || manifest.name !== 'Atlas Extension' || manifest.manifest_version !== 3) {
    throw new Error(`Expected a dev Atlas Extension build in ${directory}.`);
  }
  return manifest;
}

function assertPlainFolder(folder) {
  const stats = fs.lstatSync(folder);
  if (!stats.isDirectory() || stats.isSymbolicLink()) throw new Error(`Expected an Atlas folder at ${folder}.`);
}

// Builds beside the target, then swaps it in. The previous build stays in a
// sibling .atlas-previous folder, which also restores an interrupted swap.
export async function refreshDevFolder(folder, { build }) {
  const target = path.resolve(folder);
  if (target === path.parse(target).root) throw new Error(`Expected an Atlas folder inside ${target}.`);
  const backup = `${target}.atlas-previous`;
  if (!fs.existsSync(target) && fs.existsSync(backup)) {
    assertPlainFolder(backup);
    readDevBuild(backup);
    fs.renameSync(backup, target);
  }
  if (fs.existsSync(target)) {
    assertPlainFolder(target);
    readDevBuild(target);
  } else {
    assertPlainFolder(path.dirname(target));
  }

  const stage = path.join(path.dirname(target), `.atlas-stage-${randomUUID()}`);
  try {
    await build(stage);
    const manifest = readDevBuild(stage);
    if (fs.existsSync(backup)) {
      assertPlainFolder(backup);
      readDevBuild(backup);
      fs.rmSync(backup, { recursive: true, force: true });
    }
    const replacing = fs.existsSync(target);
    if (replacing) fs.renameSync(target, backup);
    try {
      fs.renameSync(stage, target);
    } catch (error) {
      if (replacing) fs.renameSync(backup, target);
      throw error;
    }
    return manifest.version;
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }
}

export async function refreshDevUnpackedExtensions(root, configurationPath, {
  reload = reloadUnpacked,
  build = destination => buildExtension({ channel: 'dev', destination, root }),
  isClean = async () => !(await run('git', ['status', '--porcelain', '--untracked-files=no'], { cwd: root })).stdout.trim(),
} = {}) {
  const folders = readDevExtensionPaths(configurationPath);
  if (!folders.length) return;
  if (!await isClean()) {
    console.warn('Skipped the dev unpacked Atlas copies because the checkout has uncommitted changes. '
      + 'Commit or set them aside, then run node scripts/refresh-dev-unpacked-extension.mjs.');
    return;
  }
  let failed = false;
  for (const folder of folders) {
    try {
      const version = await refreshDevFolder(folder, { build });
      console.log(`Built dev Atlas ${version} in ${folder}.`);
      await reload(folder, 'dev', version);
    } catch (error) {
      failed = true;
      console.warn(`Could not refresh ${folder}: ${error.message}`);
    }
  }
  if (failed) throw new Error('One or more dev Atlas folders could not be updated.');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = path.resolve(import.meta.dirname, '..');
  const configuration = loadBuildEnv(root).ATLAS_EXTENSION_UNPACKED_CONFIG;
  if (!configuration) throw new Error('Set ATLAS_EXTENSION_UNPACKED_CONFIG in .env first.');
  await refreshDevUnpackedExtensions(root, path.resolve(root, configuration));
}
