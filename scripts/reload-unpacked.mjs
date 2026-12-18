import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { desktopChannelBases } from '../src/shared/desktop-contract.js';

// Keep the proof out of the request. A different browser profile, channel or
// unpacked directory must not be able to confirm this copy by echoing its ID.
export async function verifyReload(folder, channel, version, {
  state = path.join(process.env.LOCALAPPDATA, 'AtlasBuild'),
  request = fetch,
} = {}) {
  if (!['dev', 'stable'].includes(channel) || !path.isAbsolute(folder) ||
      !fs.lstatSync(folder).isDirectory()) throw new Error('Invalid unpacked folder.');
  const read = file => JSON.parse(fs.readFileSync(path.join(folder, file), 'utf8'));
  const manifest = read('manifest.json');
  if (manifest.name !== 'Atlas Extension' || manifest.version !== version ||
      read('atlas-desktop-compatibility.json').channel !== channel) {
    throw new Error('The staged extension changed.');
  }
  const requestId = randomUUID();
  const proof = randomUUID();
  const marker = path.join(folder, `atlas-reload-${requestId}.json`);
  const ticket = path.join(state, `reload-${requestId}.request`);
  fs.mkdirSync(state, { recursive: true });
  fs.writeFileSync(ticket, requestId, { flag: 'wx' });
  try {
    fs.writeFileSync(marker, JSON.stringify({
      channel, version, requestId, proof, expires: Date.now() + 30_000,
    }), { flag: 'wx' });
    try {
      const response = await request(`${desktopChannelBases[channel]}/internal/extension-reload`, {
        method: 'POST', headers: { 'x-atlas-reload': requestId }, redirect: 'error',
        signal: globalThis.AbortSignal.timeout(30_000),
      });
      if (!response.ok) throw new Error(`Desktop returned HTTP ${response.status}.`);
      const receipt = await response.json();
      if (receipt.proof !== proof || receipt.version !== version) {
        throw new Error('The running copy did not confirm the expected version.');
      }
    } finally { fs.rmSync(marker, { force: true }); }
  } finally { fs.rmSync(ticket, { force: true }); }
}

export async function reloadUnpacked(folder, channel, version, options) {
  const label = channel === 'stable' ? 'Stable' : 'Dev';
  try {
    await verifyReload(folder, channel, version, options);
    console.log(`${label}: reloaded and verified Atlas Extension ${version} in ${folder}.`);
    return true;
  } catch (error) {
    console.warn(`${label}: automatic reload not verified (${error.message}). `
      + `In brave://extensions, click Reload for Atlas ${version} loaded from ${folder}.`);
    return false;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await reloadUnpacked(process.argv[2], 'stable', process.argv[3]);
}
