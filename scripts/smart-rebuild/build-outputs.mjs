import fs from 'node:fs';
import path from 'node:path';
import { artifactFingerprint } from './repository.mjs';

export function removeWorkspace(parent, directory) {
  const base = fs.realpathSync(parent);
  if (path.dirname(path.resolve(directory)) !== path.resolve(base)
    || !path.basename(directory).startsWith('run-')
    || fs.lstatSync(directory).isSymbolicLink()
    || path.dirname(fs.realpathSync(directory)) !== base) {
    throw new Error('Refusing cleanup outside the build workspace directory.');
  }
  // Node removes junctions themselves without following their targets.
  fs.rmSync(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 500 });
}

export function recoverPublication(destination) {
  const backup = `${destination}.atlas-previous`;
  const staging = `${destination}.atlas-next`;
  if (fs.existsSync(backup)) {
    if (!fs.existsSync(destination)) fs.renameSync(backup, destination);
    else fs.rmSync(backup, { recursive: true, force: true });
  }
  if (fs.existsSync(staging)) fs.rmSync(staging, { recursive: true, force: true });
}

export function publishExtension(source, destination) {
  if (!fs.existsSync(path.join(source, 'manifest.json'))) throw new Error('Extension build is missing its manifest.');
  recoverPublication(destination);
  const staging = `${destination}.atlas-next`;
  const backup = `${destination}.atlas-previous`;
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.cpSync(source, staging, { recursive: true });
  if (artifactFingerprint(source) !== artifactFingerprint(staging)) throw new Error('Extension copy verification failed.');
  if (fs.existsSync(destination)) fs.renameSync(destination, backup);
  try { fs.renameSync(staging, destination); } catch (error) {
    if (fs.existsSync(backup)) fs.renameSync(backup, destination);
    throw error;
  }
  recoverPublication(destination);
}
