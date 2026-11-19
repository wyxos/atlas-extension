import assert from 'node:assert/strict';
import test from 'node:test';

import { createDefaultDesktopConnectionState, desktopConnectionStorageKey } from '../src/background/desktop-connection-state.js';
import { createDesktopRuntime } from '../src/background/desktop-runtime.js';
import { desktopCapabilities } from '../src/shared/desktop-capabilities.js';
import { createDesktopContractError, desktopMessageTypes } from '../src/shared/desktop-contract.js';

function pairedRuntime(connectionName) {
  let state = {
    ...createDefaultDesktopConnectionState('dev'),
    capabilities: [desktopCapabilities.pairingName],
    clientId: 'fixture-client',
    clientToken: 'fixture-token',
    connectionName: 'Studio browser',
  };
  const runtime = createDesktopRuntime({
    storage: {
      async get(key) { return { [key]: globalThis.structuredClone(state) }; },
      async set(values) { state = globalThis.structuredClone(values[desktopConnectionStorageKey]); },
    },
    transport: { connectionName },
  });
  const send = (type, name) => new Promise(resolve => runtime.handleMessage({ type, connectionName: name }, resolve));
  return { runtime, send };
}

test('a stale Desktop name lookup cannot overwrite a saved rename', async () => {
  const lookupStarted = Promise.withResolvers();
  const oldName = Promise.withResolvers();
  const { runtime, send } = pairedRuntime(async (credentials, name) => {
    assert.equal(credentials.clientId, 'fixture-client');
    assert.equal(credentials.clientToken, 'fixture-token');
    if (name !== undefined) return { client_name: name };
    lookupStarted.resolve();
    return oldName.promise;
  });

  const lookup = send(desktopMessageTypes.refreshConnectionName);
  await lookupStarted.promise;
  const save = await send(desktopMessageTypes.renameConnection, '  Review browser  ');
  assert.equal(save.payload.connectionName, 'Review browser');
  oldName.resolve({ client_name: 'Old browser name' });
  assert.equal((await lookup).payload.connectionName, 'Review browser');
  assert.equal((await runtime.diagnostics()).connectionName, 'Review browser');
});

test('a failed Desktop rename leaves the saved name and pairing intact', async () => {
  const { runtime, send } = pairedRuntime(async () => {
    throw createDesktopContractError('DESKTOP_OFFLINE', 'Offline.', true);
  });
  const response = await send(desktopMessageTypes.renameConnection, 'Review browser');
  assert.equal(response.error.code, 'DESKTOP_OFFLINE');
  const diagnostics = await runtime.diagnostics();
  assert.equal(diagnostics.connectionName, 'Studio browser');
  assert.equal(diagnostics.clientId, 'fixture-client');
});
