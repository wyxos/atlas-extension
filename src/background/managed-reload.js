import { resolveExtensionChannel } from '../shared/desktop-contract.js';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const key = 'atlasManagedReload';

// An authenticated socket is not enough to authorize a reload. Only the
// unpacked copy that the updater just staged can read its one-use marker.
export function createManagedReload({
  channel = resolveExtensionChannel(),
  runtime = globalThis.chrome?.runtime,
  storage = globalThis.chrome?.storage,
  read = async url => {
    const response = await fetch(url, { cache: 'no-store' });
    return response.ok ? response.json() : null;
  },
  reload,
}) {
  let pending = Promise.resolve();

  async function handle(requestId, connected) {
    if (typeof requestId !== 'string' || !uuid.test(requestId) || !connected()) return;
    const marker = await read(runtime.getURL(`atlas-reload-${requestId}.json`));
    if (marker?.requestId !== requestId || marker.channel !== channel ||
        !uuid.test(marker.proof) || marker.proof === requestId ||
        !/^\d+\.\d+\.\d+$/.test(marker.version) || !(marker.expires > Date.now())) return;

    // Session storage survives worker sleep and reconnects, but is cleared by
    // runtime.reload(). A new socket by itself is not proof of a fresh load.
    const [local, session] = await Promise.all([storage.local.get(key), storage.session.get(key)]);
    if (!connected() || session[key] === requestId) return;
    if (local[key] === requestId) {
      const { version } = runtime.getManifest();
      if (version !== marker.version) return;
      return { type: 'browser.extension.reloaded', requestId, proof: marker.proof, version };
    }
    await storage.session.set({ [key]: requestId });
    await storage.local.set({ [key]: requestId });
    if (connected() && marker.expires > Date.now()) await reload();
  }

  return (requestId, connected) => {
    pending = pending.then(() => handle(requestId, connected)).catch(() => undefined);
    return pending;
  };
}
