import fs from 'node:fs';
import path from 'node:path';
import { artifactFingerprint, compareVersions, readVersion, saveState } from './repository.mjs';

export function catalogBuildDirectory(statePath) {
  return path.resolve(path.dirname(statePath), 'catalog-pending-extension');
}

export function catalogCheckpoint(repo, previous, host) {
  if (repo.kind !== 'extension' || !host) return previous;

  const version = readVersion({ ...repo, root: repo.artifact });
  compareVersions(version, version);
  if (previous?.host === host && compareVersions(version, previous.version) <= 0) return previous;
  return { host, version, pending: true };
}

export async function publishPendingCatalog({ repo, host, state, statePath, publish, log }) {
  if (!repo) return;
  const receipt = state.repos[repo.key];
  const pending = receipt?.catalog;
  if (!pending?.pending) return;

  if (host !== pending.host) throw new Error('Restore the configured Atlas catalog destination to resume publication.');

  const directory = catalogBuildDirectory(statePath);
  const fingerprint = artifactFingerprint(directory);
  if (fingerprint !== receipt.artifact) {
    throw new Error('The verified Atlas catalog build has changed. Restore the recorded build before retrying publication.');
  }

  log(`Extension: publish Stable ${pending.version} to the catalog`, 'blue');
  try {
    await publish({ host, root: repo.root, directory, fingerprint, revision: receipt.head, version: pending.version });
  } catch (error) {
    throw new Error(`Atlas catalog publication failed. Rerun Update Atlas to retry the verified build. ${error.message}`, { cause: error });
  }
  receipt.catalog = { host, version: pending.version };
  saveState(statePath, state);
  try { fs.rmSync(directory, { recursive: true, force: true }); }
  catch { log('Cleanup pending for the retained catalog build.', 'yellow'); }
  log(`  OK  Atlas Stable ${pending.version} catalog publication`, 'green');
}
