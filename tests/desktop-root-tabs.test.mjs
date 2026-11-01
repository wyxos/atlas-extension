import assert from 'node:assert/strict';
import test from 'node:test';
import { createDesktopEventClient } from '../src/background/desktop-event-client.js';

const command = { type: 'browser.root_tab.open', requestId: '71388238-f0bf-4060-a071-96a2c4b13f03', url: 'https://example.test/source/1' };
const flush = () => new Promise((resolve) => globalThis.setImmediate(resolve));

async function fixture({ capable = true } = {}) {
  const sockets = [];
  const checkpoints = [];
  const downloads = [];
  const creates = [];
  const tabsApi = {
    query(_query, callback) { callback([{ windowId: 8 }]); },
    create(options, callback) { creates.push(options); callback({ id: 100 }); },
  };
  const client = createDesktopEventClient({
    credentials: { capabilities: capable ? ['browser-root-tabs-v1'] : [] },
    tabsApi, runtime: {},
    setIntervalImpl: () => 1, clearIntervalImpl: () => {},
    getSequence: async () => 5,
    onCheckpoint: (checkpoint) => checkpoints.push(checkpoint),
    onEvent: (event) => downloads.push(event),
    transport: { baseUrl: 'http://127.0.0.1:17420', eventTicket: async () => ({ websocket_url: 'ws://127.0.0.1:17420/v1/events?ticket=synthetic' }) },
    WebSocketImpl: class FakeSocket {
      constructor() { this.listeners = new Map(); this.sent = []; sockets.push(this); }
      addEventListener(type, callback) { this.listeners.set(type, callback); }
      close() {}
      send(value) { this.sent.push(JSON.parse(value)); }
      frame(value) { this.listeners.get('message')?.({ data: JSON.stringify(value) }); }
    },
  });
  await client.start();
  return { client, sockets, checkpoints, downloads, creates, tabsApi };
}

test('negotiates root opening after ready, acknowledges privately, and never advances event checkpoints', async (t) => {
  const f = await fixture(); t.after(() => f.client.stop());
  const socket = f.sockets[0];
  socket.frame(command);
  await flush();
  assert.deepEqual(f.creates, []);
  socket.frame({ type: 'ready', sequence: 5 });
  assert.deepEqual(socket.sent, [{ type: 'browser.root_tabs.ready', version: 1 }]);
  socket.frame(command);
  await flush();
  assert.equal(f.creates.length, 1);
  assert.equal(f.creates[0].openerTabId, undefined);
  assert.deepEqual(socket.sent[1], { type: 'browser.root_tab.result', requestId: command.requestId, opened: true });
  socket.frame(command);
  await flush();
  assert.equal(f.creates.length, 1);
  assert.equal(f.checkpoints.length, 1);
  assert.deepEqual(f.downloads, []);
});

test('old Desktop connections neither advertise nor execute root commands', async (t) => {
  const f = await fixture({ capable: false }); t.after(() => f.client.stop());
  f.sockets[0].frame({ type: 'ready', sequence: 5 });
  f.sockets[0].frame(command);
  await flush();
  assert.deepEqual(f.sockets[0].sent, []);
  assert.deepEqual(f.creates, []);
});

test('malformed or replay-shaped commands cannot open tabs or echo their payloads', async (t) => {
  const f = await fixture(); t.after(() => f.client.stop());
  const socket = f.sockets[0];
  socket.frame({ type: 'ready', sequence: 5 });
  socket.frame({ ...command, sequence: 99 });
  socket.frame({ ...command, requestId: { url: 'https://example.test/private' } });
  socket.frame({ ...command, url: 'file:///private' });
  await flush();
  assert.equal(socket.sent.length, 1);
  assert.deepEqual(f.creates, []);
  assert.equal(f.checkpoints.length, 1);
});

test('never sends an old operation result on a replacement socket', async (t) => {
  const f = await fixture(); t.after(() => f.client.stop());
  const oldSocket = f.sockets[0];
  let finish;
  f.tabsApi.create = (_options, callback) => { finish = callback; };
  oldSocket.frame({ type: 'ready', sequence: 5 });
  oldSocket.frame(command);
  await flush();
  await f.client.reconnect();
  f.sockets[1].frame({ type: 'ready', sequence: 5 });
  finish({ id: 100 });
  await flush();
  assert.equal(oldSocket.sent.length, 1);
  assert.deepEqual(f.sockets[1].sent, [{ type: 'browser.root_tabs.ready', version: 1 }]);
  f.sockets[1].frame(command);
  await flush();
  assert.deepEqual(f.sockets[1].sent[1], { type: 'browser.root_tab.result', requestId: command.requestId, opened: true });
});
