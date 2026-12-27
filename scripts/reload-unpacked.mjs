import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { desktopChannelBases } from '../src/shared/desktop-contract.js';

// The installer confirms process launch before Desktop binds its listener.
// Retry only refused connections. Once accepted, a request can trigger a
// browser reload even if the response is lost, so never send it twice.
async function sendWhenReady(request, url, options, wait) {
  for (const pause of [500, 1000, 2000, 4000, 8000]) {
    try { return await request(url, options); }
    catch (error) {
      if (error.cause?.code !== 'ECONNREFUSED') throw error;
      await wait(pause);
    }
  }
  return request(url, options);
}

// Keep the proof out of the request. A different browser profile, channel or
// unpacked directory must not be able to confirm this copy by echoing its ID.
export async function verifyReload(folder, channel, version, {
  state = path.join(process.env.LOCALAPPDATA, 'AtlasBuild'),
  request = fetch,
  wait = delay,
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
      channel, version, requestId, proof, expires: Date.now() + 45_000,
    }), { flag: 'wx' });
    try {
      const response = await sendWhenReady(request, `${desktopChannelBases[channel]}/internal/extension-reload`, {
        method: 'POST', headers: { 'x-atlas-reload': requestId }, redirect: 'error',
        signal: globalThis.AbortSignal.timeout(45_000),
      }, wait);
      if (!response.ok) throw new Error(`Desktop returned HTTP ${response.status}.`);
      const receipt = await response.json();
      if (receipt.proof !== proof || receipt.version !== version) {
        throw new Error('The running copy did not confirm the expected version.');
      }
    } finally { fs.rmSync(marker, { force: true }); }
  } finally { fs.rmSync(ticket, { force: true }); }
}

// Atlas Dev reads this note when it starts and reloads the listed copies as
// soon as they connect. It keeps the request ID, so a repeat cannot reload twice.
export function noteMissedReload(folder, missed, { state = path.join(process.env.LOCALAPPDATA, 'AtlasBuild') } = {}) {
  const file = path.join(state, 'missed-reload-dev.json');
  let folders = [];
  try { folders = JSON.parse(fs.readFileSync(file, 'utf8')).folders.filter(value => value !== folder); }
  catch { /* There is no usable note yet. */ }
  if (missed) folders.push(folder);
  if (!folders.length) return fs.rmSync(file, { force: true });
  fs.mkdirSync(state, { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ requestId: randomUUID(), folders }));
}

export async function reloadUnpacked(folder, channel, version, options) {
  const label = channel === 'stable' ? 'Stable' : 'Dev';
  try {
    await verifyReload(folder, channel, version, options);
    if (channel === 'dev') noteMissedReload(folder, false, options);
    console.log(`${label}: reloaded and verified Atlas Extension ${version} in ${folder}.`);
    return true;
  } catch (error) {
    if (channel === 'dev') {
      noteMissedReload(folder, true, options);
      const reason = error.cause?.code === 'ECONNREFUSED' ? 'Atlas Dev is closed' : error.message;
      console.warn(`Dev: Atlas Extension ${version} in ${folder} was not reloaded (${reason}). `
        + 'It reloads by itself the next time Atlas Dev starts.');
      return false;
    }
    console.warn(`${label}: automatic reload not verified (${error.message}). `
      + `In brave://extensions, click Reload for Atlas ${version} loaded from ${folder}.`);
    return false;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await reloadUnpacked(process.argv[2], 'stable', process.argv[3]);
}
