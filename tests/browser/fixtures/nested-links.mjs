import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { createServer } from 'node:http';
import { WebSocketServer } from 'ws';

// Only Desktop is simulated. Chromium runs the built extension's actual
// service worker, content scripts, tab events, WebSocket and Vue badge renderer.
export async function nestedLinksFixture(runtimeId) {
  const events = new EventEmitter();
  const sockets = new Set();
  let reloadCommand;
  const reactions = [];
  const failures = [];
  const unexpected = [];
  let sequence = 0;
  let current = null;
  let origin;
  const image = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="240" height="140"><rect width="240" height="140" fill="#486b91"/></svg>`);
  const server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url, origin);
      if (url.pathname === '/favicon.ico') {
        response.writeHead(204);
        response.end();
        return;
      }
      if (url.pathname.startsWith('/media/')) {
        response.setHeader('Access-Control-Allow-Origin', '*');
        response.setHeader('Access-Control-Allow-Headers', 'Authorization, X-Media-Token');
        response.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
        if (request.method === 'OPTIONS') { response.writeHead(204); response.end(); return; }
        if (url.pathname.endsWith('.m3u8')) {
          response.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' });
          response.end(`#EXTM3U\n#EXTINF:1,\nhttp://localhost:${server.address().port}/media/fragment.ts\n#EXT-X-ENDLIST`);
        } else {
          response.writeHead(200, { 'Content-Type': 'image/svg+xml' });
          response.end(image);
        }
        return;
      }
      if (url.pathname.startsWith('/pages/')) {
        const name = url.pathname.split('/').at(-1);
        const links = name === 'a' ? [1, 2, 3, 4] : name === '2' ? [1, 3] : [];
        const cards = links.map(number => `<a id="link-${number}" href="/pages/${number}" target="_blank" rel="opener"><img width="240" height="140" src="/media/thumb-${number}.svg" alt="Link ${number}"></a>`).join('');
        const files = name === 'dismissal' ? [1, 2].map(number => `<div id="asset-${number}"><img width="240" height="140" src="/media/full-3.svg" alt="File ${number}"></div>`).join('')
          : '<img id="file-3" width="240" height="140" src="/media/full-3.svg" alt="File 3">';
        response.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' });
        response.end(`<!doctype html><html><head><title>Atlas nested links fixture</title><style>body{margin:20px;font-family:sans-serif}main{display:flex;flex-wrap:wrap;gap:16px}a{display:block;width:240px}img{display:block}</style></head><body><h1>Tab ${name.toUpperCase()}</h1><main>${cards || files}</main></body></html>`);
        return;
      }
      const body = await readBody(request);
      const json = data => {
        response.writeHead(200, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify({ ok: true, data }));
      };
      if (url.pathname === '/v1/hello') {
        json({ app: { channel: 'dev', runtime_id: runtimeId }, protocol_version: 1,
          capabilities: ['browser-provider-resolution-v1', 'background-tab-open-v1', 'close-tab-mode', 'batch-provider-preference', 'browser-authenticated-download-v1', 'extension-diagnostics-v1'] });
        return;
      }
      if (url.pathname === '/v1/pairings') {
        json({ client_id: 'fixture-client', client_token: 'fixture-token' });
        return;
      }
      assert.equal(request.headers.authorization, 'Bearer fixture-token');
      if (url.pathname === '/v1/runtime-policy') {
        json({ revision: 1, settings: { schemaVersion: 1, settings: {
          assetSourcePreferences: { version: 3, domains: ['127.0.0.1'], profiles: [] },
          closeTabPreferences: { version: 1, modesBySiteDomain: {} },
        } } });
      } else if (url.pathname === '/v1/browser/resolve') {
        json({ pages: body.pages.map(({ url: pageUrl }) => ({ url: pageUrl,
          canonicalPage: pageUrl, provider: null, identity: null, gallery: null })) });
      } else if (url.pathname === '/v1/events/tickets') {
        json({ websocket_url: `${origin.replace('http:', 'ws:')}/v1/events?ticket=fixture` });
      } else if (url.pathname === '/v1/assets/status') {
        // Only seeded downloads have initial link status. Other fixtures rely on pushed events.
        const assets = current && body.asset_urls?.includes(current.assetUrl)
          ? { [current.assetUrl]: { file: current.file, reaction: current.reaction, download: current.download } }
          : {};
        const referrers = {};
        const matches = {};
        if (current?.saved) {
          const state = { file: current.file, reaction: current.reaction, download: current.download };
          if (body.referrer_urls?.includes(current.referrerUrl)) referrers[current.referrerUrl] = state;
          for (const item of body.match_items ?? []) {
            if ([current.referrerUrl, current.assetUrl].includes(item.match_url)) matches[item.lookup_id] = state;
          }
        }
        json({ assets, referrers, matches });
        events.emit('status', body);
      } else if (url.pathname === '/v1/files/103/open') {
        json({ opened: true });
        events.emit('open', url.searchParams.get('activate'));
      } else if (url.pathname === '/v1/diagnostics/reaction-failures') {
        failures.push(body);
        json({ recorded: true });
        events.emit('failure', body);
      } else if (url.pathname === '/v1/reactions') {
        reactions.push(body);
        if (current?.saved && body.download_action === 'skip') {
          current.reaction = { type: body.type };
          events.emit('reaction', body);
          await once(events, 'release');
          // Older Desktop versions return no transfer details on a skip.
          json({ asset_url: current.assetUrl, file: current.file, reaction: current.reaction,
            download: { file_id: 103, requested: false, status: null, progress_percent: null, downloaded_at: null } });
          return;
        }
        current = { assetUrl: body.asset_url, referrerUrl: body.referrer_url,
          file: { id: 103, url: body.asset_url, referrer_url: body.referrer_url,
            preview_url: body.asset_url }, reaction: { type: body.type },
          download: { file_id: 103, transfer_id: 503, generation: 1,
            status: 'queued', progress_percent: 0 } };
        json({ queued: true, asset_url: current.assetUrl, file: current.file,
          reaction: current.reaction, download: current.download });
        events.emit('reaction', body);
      } else {
        unexpected.push(`${request.method} ${url.pathname}`);
        response.writeHead(404);
        response.end();
      }
    } catch (error) {
      unexpected.push(error.message);
      response.writeHead(500);
      response.end();
    }
  });
  const websocket = new WebSocketServer({ server, path: '/v1/events' });
  websocket.on('connection', socket => {
    sockets.add(socket);
    socket.on('message', data => {
      const frame = JSON.parse(data.toString());
      if (frame.type === 'browser.extension.reloaded') events.emit('reloaded', frame, socket);
    });
    if (reloadCommand) socket.send(reloadCommand);
    socket.on('close', () => { sockets.delete(socket); events.emit('disconnected'); });
    events.emit('connected');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
  return {
    origin, port: server.address().port, reactions, failures, unexpected,
    resetFile: () => { current = null; },
    seedSaved() {
      const assetUrl = origin + '/media/full-3.svg';
      const referrerUrl = origin + '/pages/3';
      current = { saved: true, assetUrl, referrerUrl, file: { id: 103, url: assetUrl, referrer_url: referrerUrl },
        reaction: null, download: { file_id: 103, status: 'completed', progress_percent: 100,
          downloaded_at: '2026-10-30T12:00:00Z' } };
    },
    release: () => events.emit('release'),
    connected: () => sockets.size ? Promise.resolve() : once(events, 'connected'),
    disconnected: () => sockets.size ? once(events, 'disconnected') : Promise.resolve(),
    async reloadExtension(requestId, signal) {
      const previous = new Set(sockets);
      assert.ok(previous.size);
      reloadCommand = JSON.stringify({ type: 'browser.extension.reload', requestId });
      try {
        for (const socket of previous) socket.send(reloadCommand);
        const [receipt, socket] = await once(events, 'reloaded', { signal });
        assert.ok(!previous.has(socket), 'Only a newly connected worker should report success');
        assert.equal(receipt.requestId, requestId);
        return receipt;
      } finally { reloadCommand = undefined; }
    },
    nextReaction: () => once(events, 'reaction'),
    nextFailure: () => once(events, 'failure'),
    nextOpen: () => once(events, 'open'),
    nextStatus: predicate => new Promise(resolve => {
      const listener = body => {
        if (!predicate || predicate(body)) {
          events.off('status', listener);
          resolve(body);
        }
      };
      events.on('status', listener);
    }),
    push(status, percent, { reaction = false } = {}) {
      assert.ok(current, 'React in C before publishing transfer events');
      assert.ok(sockets.size, 'The real extension WebSocket must be connected');
      const download = { ...current.download, status, progress_percent: percent,
        ...(status === 'completed' ? { downloaded_at: '2026-10-30T12:00:00Z' } : {}) };
      current.download = download;
      const data = { assetUrl: current.assetUrl, referrerUrl: current.referrerUrl,
        file: current.file, download, ...(reaction ? { reaction: current.reaction } : {}) };
      const frame = JSON.stringify({ sequence: ++sequence,
        type: status === 'queued' ? 'download.queued' : 'download.progress',
        occurred_at: new Date().toISOString(), data });
      for (const socket of sockets) socket.send(frame);
    },
    async close() {
      for (const socket of sockets) socket.terminate();
      await new Promise(resolve => websocket.close(resolve));
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    },
  };
}

async function readBody(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {};
}
