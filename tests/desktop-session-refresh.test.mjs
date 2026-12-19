import assert from 'node:assert/strict';
import test from 'node:test';
import { createDesktopEventClient } from '../src/background/desktop-event-client.js';
import { createSessionRefresh, validSessionRefreshRequest } from '../src/background/session-refresh.js';

const command = {
  type: 'browser.session.refresh',
  requestId: '6f0f8c1e-34d5-4ac8-9a40-2a2a9a8ad1c3',
  urls: ['https://social.example.test/reel/abc/', 'https://cdn.example.test/v/clip.mp4'],
};
const flush = () => new Promise((resolve) => globalThis.setImmediate(resolve));

async function fixture({ capable = true, refresh } = {}) {
  const sockets = [];
  const checkpoints = [];
  const asked = [];
  const client = createDesktopEventClient({
    credentials: { capabilities: capable ? ['browser-session-refresh-v1'] : [] },
    tabsApi: {}, runtime: {},
    setIntervalImpl: () => 1, clearIntervalImpl: () => {},
    getSequence: async () => 5,
    onCheckpoint: (checkpoint) => checkpoints.push(checkpoint),
    onSessionRefresh: refresh ?? (async (frame) => {
      asked.push(frame);
      return { type: 'browser.session.refreshed', requestId: frame.requestId, cookies: [{ name: 'sessionid', value: 'fixture' }] };
    }),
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
  return { client, sockets, checkpoints, asked };
}

test('answers a session refresh only after offering it on ready', async (t) => {
  const f = await fixture(); t.after(() => f.client.stop());
  const socket = f.sockets[0];
  socket.frame(command);
  await flush();
  assert.deepEqual(f.asked, []);
  socket.frame({ type: 'ready', sequence: 5 });
  assert.deepEqual(socket.sent, [{ type: 'browser.session_refresh.ready', version: 1 }]);
  socket.frame(command);
  await flush();
  assert.equal(f.asked.length, 1);
  assert.deepEqual(socket.sent[1], {
    type: 'browser.session.refreshed', requestId: command.requestId, cookies: [{ name: 'sessionid', value: 'fixture' }],
  });
  assert.equal(f.checkpoints.length, 1);
});

test('old Desktop connections are never offered refreshes', async (t) => {
  const f = await fixture({ capable: false }); t.after(() => f.client.stop());
  f.sockets[0].frame({ type: 'ready', sequence: 5 });
  f.sockets[0].frame(command);
  await flush();
  assert.deepEqual(f.sockets[0].sent, []);
  assert.deepEqual(f.asked, []);
});

test('rejects malformed requests and signed queries', () => {
  assert.equal(validSessionRefreshRequest(command), true);
  for (const frame of [
    { ...command, sequence: 9 },
    { ...command, requestId: 'not-an-id' },
    { ...command, urls: [] },
    { ...command, urls: ['https://cdn.example.test/v/clip.mp4?oh=secret'] },
    { ...command, urls: ['file:///C:/private'] },
    { ...command, urls: Array(9).fill('https://social.example.test/') },
  ]) {
    assert.equal(validSessionRefreshRequest(frame), false);
  }
});

test('reads cookies for allowed pages only and survives cookie errors', async () => {
  const read = [];
  const refresh = createSessionRefresh({
    urlAllowed: url => !url.includes('blocked'),
    collectCookies: async (urls) => { read.push(urls); return [{ name: 'sessionid', value: 'fixture' }]; },
    userAgent: () => 'Fixture Browser',
  });
  const reply = await refresh({ ...command, urls: [...command.urls, 'https://blocked.example.test/'] });
  assert.deepEqual(read, [command.urls]);
  assert.deepEqual(reply, {
    type: 'browser.session.refreshed', requestId: command.requestId,
    cookies: [{ name: 'sessionid', value: 'fixture' }], userAgent: 'Fixture Browser',
  });
  const failing = createSessionRefresh({
    collectCookies: async () => { throw new Error('permission'); },
    userAgent: () => undefined,
  });
  assert.deepEqual(await failing(command), { type: 'browser.session.refreshed', requestId: command.requestId, cookies: [] });
  const excluded = createSessionRefresh({ urlAllowed: () => false, collectCookies: async () => assert.fail('no read') });
  assert.deepEqual((await excluded(command)).cookies, []);
});
