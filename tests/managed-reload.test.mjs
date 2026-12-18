import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { createManagedReload } from '../src/background/managed-reload.js';

function area() {
  const values = {};
  return { get: async () => values, set: async entries => Object.assign(values, entries) };
}

for (const channel of ['stable', 'dev']) {
  test(`${channel} reload requires the staged marker and a new extension session`, async () => {
    const requestId = randomUUID();
    const proof = randomUUID();
    const marker = { requestId, proof, channel, version: '4.6.0', expires: Date.now() + 30_000 };
    let current;
    let reloads = 0;
    let version = '4.5.1';
    const storage = { local: area(), session: area() };
    const options = {
      channel, storage, runtime: { getURL: file => file, getManifest: () => ({ version }) },
      read: async file => file === `atlas-reload-${requestId}.json` ? current : null,
      reload: async () => { reloads++; },
    };
    const handle = createManagedReload(options);
    const connected = () => true;
    for (current of [null, { ...marker, proof: requestId }, { ...marker, expires: 1 },
      { ...marker, channel: channel === 'dev' ? 'stable' : 'dev' }, { ...marker, requestId: randomUUID() }]) {
      assert.equal(await handle(requestId, connected), undefined);
    }
    current = marker;
    await handle(requestId, () => false);
    await handle('../manifest', connected);
    await handle(randomUUID(), connected);
    assert.equal(reloads, 0);
    await Promise.all([handle(requestId, connected), handle(requestId, connected)]);
    assert.equal(reloads, 1);
    // Worker restart or a socket reconnect alone cannot acknowledge a reload.
    assert.equal(await createManagedReload(options)(requestId, connected), undefined);
    storage.session = area();
    assert.equal(await handle(requestId, connected), undefined);
    version = marker.version;
    assert.deepEqual(await handle(requestId, connected),
      { type: 'browser.extension.reloaded', requestId, proof, version });
    assert.equal(reloads, 1);
  });
}
