import { randomBytes, randomUUID } from 'node:crypto';
import { EventEmitter, once } from 'node:events';
import fs from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { WebSocketServer } from 'ws';

import { renderMockLog } from './mock-log-page.mjs';
import { createSiteProfiles } from './site-profiles.mjs';

// A local stand-in for Atlas Desktop's extension API, derived from the
// atlas-desktop sources (not invented). Each handler cites its origin:
//   src/features/api/endpoints.json                  endpoint list, methods, access
//   src-tauri/src/extension_contract.rs              envelopes, HelloData, CAPABILITIES, PairingRequest
//   src-tauri/src/extension_api.rs (hello)           hello payload, pairing_required: true
//   src-tauri/src/extension_api/commands.rs          ok()/fail(), authenticate() -> 401 PAIRING_REQUIRED
//   src-tauri/src/extension_api/pairing.rs           201 IssuedExtensionClient
//   src-tauri/src/extension_clients.rs               client_token "atx_" prefix
//   src-tauri/src/extension_api/mutations.rs         POST /reactions: Idempotency-Key, 201, REACTION_FAILED
//   src-tauri/src/extension_assets.rs                ReactionRequest / AssetMetadata fields
//   src-tauri/src/extension_assets/reaction.rs       validate_reaction / download_action / http URLs, response shape
//   src-tauri/src/extension_assets/file_persistence.rs  listing_metadata persisted for a browser file
//   src-tauri/src/extension_assets/status.rs         POST /assets/status payload
//   src-tauri/src/extension_assets/download.rs       download.queued / download.progress frames
//   src-tauri/src/extension_api/events.rs            tickets (201) and websocket_url, "ready" frame
//   src-tauri/src/extension_bridge.rs                ExtensionEvent { sequence, type, occurred_at, data }
//   src-tauri/src/downloads/model.rs (source_type)   direct .mp4/.webm/.mov/.m4v URL -> "direct"; video/iframe asset_type -> "yt-dlp"
//   src-tauri/src/downloads/engine.rs + engine/ytdlp.rs  yt-dlp transfer URL: referrer_url -> url
// Native-only behavior (approval dialogs, MariaDB persistence, provider
// plugins, VPN routing, managed storage swaps) is not modeled.

export const desktopCapabilities = Object.freeze([
  'runtime-policy', 'widget-placement', 'batch-provider-preference', 'close-tab-mode', 'download-events',
  'event-diagnostics', 'extension-diagnostics-v1', 'extension-diagnostics-reasons-v1',
  'extension-diagnostics-cookie-flags-v1', 'asset-status', 'reactions', 'reaction-batches', 'file-delete',
  'file-open', 'asset-match-rules', 'browser-provider-resolution-v1', 'browser-container-actions-v1',
  'browser-authenticated-download-v1', 'pairing-name-v1',
  'asset-content-rating-v1', 'widget-placement-reset-v1', 'video-download-v1',
]);
// "save" downloads the file without writing or changing its reaction.
const reactionTypes = new Set(['love', 'like', 'funny', 'blacklist', 'save']);
const ratings = new Set(['sfw', 'sketchy', 'nsfw']);
const downloadActions = new Set(['queue', 'skip', 'force']);
// AssetMetadata in extension_assets.rs has no deny_unknown_fields: unknown
// keys are accepted and dropped. The mock records both views.
const persistedMetadataFields = ['asset_type', 'resolution', 'width', 'height'];
// atlas-desktop feat/extension-drop-metadata: src-tauri/src/extension_assets/capture.rs
// normalizes drop-zone capture details into the file_browser_captures sidecar;
// file_persistence.rs adds listing_metadata.extension.stream_fallback.
const captureTextFields = { page_title: 'page_title', alt_text: 'alt_text', title_text: 'title_text',
  link_text: 'link_text', filename: 'provided_filename' };
const captureUrlFields = ['page_url', 'element_url', 'embed_url', 'poster_url'];

export function normalizeCapture(metadata = {}) {
  const text = (value) => {
    if (typeof value !== 'string') return null;
    // eslint-disable-next-line no-control-regex
    const trimmed = value.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').trim();
    return trimmed ? [...trimmed].slice(0, 1000).join('') : null;
  };
  const url = (value) => {
    if (typeof value !== 'string' || !value.trim() || value.trim().length > 16384) return null;
    try {
      const parsed = new URL(value.trim());
      return ['http:', 'https:'].includes(parsed.protocol) && !parsed.username && !parsed.password ? value.trim() : null;
    } catch {
      return null;
    }
  };
  const method = typeof metadata.capture_method === 'string' && /^[a-z0-9_-]{1,32}$/.test(metadata.capture_method.trim())
    ? metadata.capture_method.trim() : null;
  const mime = typeof metadata.mime_type === 'string' ? metadata.mime_type.trim().toLowerCase() : '';
  const duration = typeof metadata.duration === 'number' && Number.isFinite(metadata.duration)
    && metadata.duration > 0 && metadata.duration <= 31536000 ? metadata.duration : null;
  const capture = {
    capture_method: method,
    ...Object.fromEntries(captureUrlFields.map(field => [field, url(metadata[field])])),
    ...Object.fromEntries(Object.entries(captureTextFields).map(([field, column]) => [column, text(metadata[field])])),
    mime_type: /^[^/]+\/.+$/.test(mime) && mime.length <= 255 && /^[\x20-\x7e]+$/.test(mime) ? mime : null,
    duration_seconds: duration,
    stream_fallback: metadata.stream_fallback === true,
  };
  return Object.values(capture).some(value => value !== null && value !== false) ? capture : null;
}

export async function startDesktopMock({ runtimeId = randomBytes(12).toString('hex'), downloadsDir, autoApprovePairing = true,
  downloadDelayMs = 150, resolveBrowserPage } = {}) {
  const events = new EventEmitter();
  const sockets = new Set();
  const tickets = new Map();
  const clients = new Map();
  const idempotency = new Map();
  const files = new Map();
  const log = [];
  const unexpected = [];
  const positionsBySiteDomain = {};
  const modesBySiteDomain = {};
  const siteProfiles = createSiteProfiles({ onChanged() {
    publishFrame('runtime.policy.changed', { revision: ++policyRevision });
  } });
  let policyRevision = 1;
  let sequence = 0;
  let nextFileId = 100;
  let origin;
  let offline = false;
  downloadsDir ??= await fs.mkdtemp(path.join((await import('node:os')).tmpdir(), 'atlas-e2e-downloads-'));
  await fs.mkdir(downloadsDir, { recursive: true });

  const server = createServer(async (request, response) => {
    const url = new URL(request.url, origin);
    const apiPath = url.pathname.replace(/^\/api\/v1(?=\/)/, '/v1');
    const send = (status, envelope) => {
      response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      response.end(JSON.stringify(envelope));
    };
    const ok = (status, data) => send(status, { ok: true, request_id: randomUUID(), data });
    const fail = (status, code, message, retryable = false) =>
      send(status, { ok: false, request_id: randomUUID(), error: { code, message, retryable } });
    try {
      if (apiPath.startsWith('/__mock')) return void await mockControl(url, response);
      const body = await readJson(request);
      const entry = { at: new Date().toISOString(), method: request.method, path: apiPath,
        headers: pickHeaders(request.headers), body };
      if (apiPath !== '/v1/events') log.push(entry);
      events.emit('request', entry);
      if (offline) return fail(503, 'DESKTOP_OFFLINE', 'Desktop is offline.', true);

      if (request.method === 'GET' && apiPath === '/v1/hello') {
        return ok(200, { protocol_version: 1, app: { version: 'mock', channel: 'dev', runtime_id: runtimeId },
          pairing_required: true, capabilities: desktopCapabilities });
      }
      if (request.method === 'POST' && apiPath === '/v1/pairings') {
        const required = ['client_name', 'browser', 'extension_version', 'expected_channel'];
        if (!body || required.some(key => typeof body[key] !== 'string')) return fail(400, 'INVALID_PAIRING', 'The pairing request is invalid.');
        if (body.expected_channel !== 'dev') return fail(409, 'CHANNEL_MISMATCH', 'Atlas Desktop dev is running.');
        if (!autoApprovePairing) return fail(403, 'PAIRING_DENIED', 'Pairing was denied.');
        const client = { client_id: randomUUID(), client_token: `atx_${randomBytes(24).toString('base64url')}` };
        clients.set(client.client_id, { ...client, client_name: body.client_name, origin: body.extension_origin ?? null });
        events.emit('paired', client);
        return ok(201, client);
      }
      const clientId = request.headers['x-atlas-client-id'];
      const token = String(request.headers.authorization ?? '').replace(/^Bearer /, '');
      if (!clients.has(clientId) || clients.get(clientId).client_token !== token) {
        return fail(401, 'PAIRING_REQUIRED', 'Pair this extension with Atlas first.');
      }
      const pairing = apiPath.match(/^\/v1\/pairings\/([^/]+)$/);
      if (pairing && ['GET', 'PUT'].includes(request.method)) {
        if (pairing[1] !== clientId) return fail(403, 'CLIENT_MISMATCH', 'A browser connection may only access its own name.');
        const client = clients.get(clientId);
        if (request.method === 'PUT') {
          const name = body?.client_name?.trim();
          if (!name || Buffer.byteLength(name) > 120) return fail(400, 'INVALID_CLIENT_NAME', 'Enter a valid browser name.');
          client.client_name = name;
        }
        return ok(200, { client_name: client.client_name });
      }
      if (request.method === 'GET' && apiPath === '/v1/runtime-policy') {
        return ok(200, { revision: policyRevision, settings: { schemaVersion: 1, settings: {
          assetSourcePreferences: siteProfiles.preferences(),
          closeTabPreferences: { version: 1, modesBySiteDomain },
          overlayPlacementPreferences: { version: 1, positionsBySiteDomain },
        } } });
      }
      if (request.method === 'PUT' && apiPath === '/v1/runtime-policy/widget-placement') {
        const { site_domain: site, placement } = body;
        const next = placement && { xRatio: placement.x_ratio, yRatio: placement.y_ratio };
        if (next) positionsBySiteDomain[site] = next;
        else delete positionsBySiteDomain[site];
        policyRevision += 1;
        publishFrame('runtime.policy.changed', { revision: policyRevision });
        return ok(200, { revision: policyRevision, placement: next });
      }
      if (request.method === 'PUT' && apiPath === '/v1/runtime-policy/close-tab-mode') {
        const { site_domain: site, mode } = body;
        if (body.expected_revision !== policyRevision) return fail(409, 'POLICY_REVISION_CONFLICT', 'Browser policy has changed.');
        if (mode === 'off') delete modesBySiteDomain[site];
        else modesBySiteDomain[site] = mode;
        return ok(200, { revision: ++policyRevision, mode, site_domain: site });
      }
      if (request.method === 'PUT' && apiPath === '/v1/runtime-policy/video-download') {
        const { site_domain: site, video_download: choice } = body;
        if (body.expected_revision !== policyRevision) return fail(409, 'POLICY_REVISION_CONFLICT', 'Browser policy has changed.');
        const profile = siteProfiles.setVideoDownload(site, choice);
        return ok(200, { site_domain: site, profile, revision: policyRevision });
      }
      if (request.method === 'POST' && apiPath === '/v1/browser/resolve') {
        const pages = await Promise.all((body?.pages ?? []).map(async page => ({
          url: page.url, canonicalPage: page.url, provider: null, identity: null, gallery: null,
          ...await resolveBrowserPage?.(page),
        })));
        return ok(200, { pages });
      }
      if (request.method === 'POST' && apiPath === '/v1/assets/status') {
        const assets = {};
        for (const assetUrl of body?.asset_urls ?? []) {
          const file = [...files.values()].find(record => record.url === assetUrl);
          if (file) assets[assetUrl] = statusPayload(file);
        }
        return ok(200, { assets, matches: {}, referrers: {} });
      }
      if (request.method === 'POST' && apiPath === '/v1/events/tickets') {
        const ticket = randomBytes(16).toString('hex');
        tickets.set(ticket, clientId);
        return ok(201, { ticket, websocket_url: `${origin.replace('http:', 'ws:')}/v1/events?ticket=${ticket}` });
      }
      if (request.method === 'POST' && apiPath === '/v1/diagnostics/reaction-failures') {
        return ok(200, { recorded: true });
      }
      if (request.method === 'POST' && apiPath === '/v1/reactions') {
        const key = request.headers['idempotency-key'];
        if (!key) return fail(400, 'IDEMPOTENCY_REQUIRED', 'An Idempotency-Key header is required.');
        if (idempotency.has(key)) return ok(201, idempotency.get(key));
        const error = validateReaction(body);
        if (error) return fail(400, 'REACTION_FAILED', error);
        if (body.type === 'save' && [...files.values()].some(record => record.url === body.asset_url && record.blacklisted_at)) {
          return fail(409, 'FILE_BLACKLISTED', 'This file is banned in Atlas. React to download it.');
        }
        const { file, downloadRequested } = applyReaction(body);
        const data = reactionResponse(file, body, downloadRequested);
        idempotency.set(key, data);
        entry.response = data;
        events.emit('reaction', { body, file, data });
        if (downloadRequested) void simulateDownload(file, body);
        return ok(201, data);
      }
      const rateFile = /^\/v1\/files\/(\d+)\/content-rating$/.exec(apiPath);
      if (request.method === 'PATCH' && rateFile) {
        const file = files.get(Number(rateFile[1]));
        if (!file) return fail(404, 'NOT_FOUND', 'The file was not found.');
        if (!file.reaction && !file.blacklisted_at) return fail(409, 'REACTION_REQUIRED', 'Save a reaction first.');
        if (!ratings.has(body?.content_rating)) return fail(400, 'INVALID_CONTENT_RATING', 'The content rating is invalid.');
        setRating(file, body.content_rating);
        return ok(200, { file: { id: file.id, ...ratingPayload(file) } });
      }
      const deleteFile = /^\/v1\/files\/(\d+)$/.exec(apiPath);
      if (request.method === 'DELETE' && deleteFile) {
        const id = Number(deleteFile[1]);
        const file = files.get(id);
        if (!request.headers['idempotency-key'] || body?.also_delete_record !== true || body?.also_from_disk !== true) {
          return fail(400, 'INVALID_FILE_DELETE', 'Both the record and its stored file must be deleted.');
        }
        if (!file) return fail(404, 'FILE_NOT_FOUND', 'The file was not found.');
        if (file.stored) await fs.unlink(file.stored.path);
        files.delete(id);
        return ok(200, { deleted: true, file_id: id });
      }
      unexpected.push(`${request.method} ${apiPath}`);
      return fail(404, 'NOT_FOUND', 'The Atlas API endpoint was not found.');
    } catch (error) {
      unexpected.push(error.message);
      return fail(500, 'MOCK_FAILURE', error.message, true);
    }
  });

  const websocket = new WebSocketServer({ noServer: true });
  server.on('upgrade', (request, socket, head) => {
    const url = new URL(request.url, origin);
    const ticket = url.searchParams.get('ticket');
    if (offline || !/^\/(api\/)?v1\/events$/.test(url.pathname) || !tickets.delete(ticket)) {
      socket.destroy();
      return;
    }
    websocket.handleUpgrade(request, socket, head, client => {
      sockets.add(client);
      client.on('close', () => sockets.delete(client));
      client.send(JSON.stringify({ type: 'ready', sequence }));
      events.emit('connected');
    });
  });

  function validateReaction(body) {
    if (!body || typeof body.asset_url !== 'string' || typeof body.type !== 'string') return 'The reaction request is invalid.';
    if (!httpUrl(body.asset_url)) return 'Asset URL must use HTTP or HTTPS.';
    if (body.referrer_url != null && !httpUrl(body.referrer_url)) return 'Referrer URL must use HTTP or HTTPS.';
    if (!reactionTypes.has(body.type)) return 'The reaction type is not supported.';
    if (body.content_rating !== undefined && !ratings.has(body.content_rating)) return 'The content rating is invalid.';
    if (!downloadActions.has(body.download_action ?? 'queue')) return 'The download action is not supported.';
    if ((body.cookies?.length ?? 0) > 300) return 'A request may contain at most 300 cookies.';
    return null;
  }

  function applyReaction(body) {
    let file = [...files.values()].find(record => record.url === body.asset_url);
    const metadata = body.metadata ?? {};
    const listingMetadata = { page_url: body.referrer_url ?? null,
      extension: { ...Object.fromEntries(persistedMetadataFields.map(field => [field, metadata[field] ?? null])),
        stream_fallback: metadata.stream_fallback === true ? true : null } };
    const capture = normalizeCapture(metadata);
    if (!file) {
      file = { id: ++nextFileId, url: body.asset_url, referrer_url: body.referrer_url ?? null, preview_url: null,
        source: body.source || new URL(body.asset_url).host, filename: randomBasename(), downloaded_at: null,
        listing_metadata: listingMetadata, download: null, reaction: null, blacklisted_at: null, received_metadata: metadata,
        browser_capture: null };
      files.set(file.id, file);
    } else {
      if (body.referrer_url) file.referrer_url = body.referrer_url;
      file.listing_metadata = listingMetadata;
      file.received_metadata = metadata;
    }
    // Badge reactions carry no capture details and keep the previous capture.
    if (capture) file.browser_capture = capture;
    if (body.content_rating) setRating(file, body.content_rating);
    const action = body.download_action ?? 'queue';
    let downloadRequested = false;
    if (body.type === 'blacklist') {
      file.blacklisted_at = new Date().toISOString();
      file.reaction = null;
    } else {
      if (body.type !== 'save') file.reaction = body.type;
      downloadRequested = action !== 'skip' && (action === 'force' || !file.downloaded_at);
    }
    if (downloadRequested) file.download = { status: 'queued', progress_percent: 0, transfer_id: file.id + 400, generation: 1 };
    return { file, downloadRequested };
  }

  function reactionResponse(file, body, downloadRequested) {
    return {
      asset_url: body.asset_url,
      file: { id: file.id, url: file.url, referrer_url: file.referrer_url, ...ratingPayload(file) },
      reaction: file.reaction ? { type: file.reaction } : null,
      blacklisted_at: body.type === 'blacklist' ? file.blacklisted_at : null,
      download: { requested: downloadRequested, file_id: file.id, status: downloadRequested ? 'queued' : null,
        progress_percent: downloadRequested ? 0 : null, downloaded_at: null, error: null, error_code: null,
        failure_stage: null, retryable: false, retry_disposition: null, transfer_id: null, attempt: null, generation: null },
    };
  }

  function statusPayload(file) {
    return { file: { id: file.id, url: file.url, preview_url: file.preview_url, referrer_url: file.referrer_url, ...ratingPayload(file) },
      reaction: file.reaction, blacklisted_at: file.blacklisted_at, download: downloadPayload(file) };
  }

  function downloadPayload(file) {
    const download = file.download ?? {};
    return { requested: ['queued', 'downloading'].includes(download.status), file_id: file.id,
      status: download.status ?? null, progress_percent: download.progress_percent ?? null,
      downloaded_at: file.downloaded_at, error: download.error ?? null, error_code: download.error_code ?? null,
      failure_stage: null, retryable: false, retry_disposition: null, transfer_id: download.transfer_id ?? null,
      attempt: 1, generation: download.generation ?? null };
  }

  // Stand-in for Desktop's download engine: fetch the asset like a plain
  // HTTP client and store it under a 40-character basename
  // (docs/MANAGED_DOWNLOAD_STORAGE.md), publishing the same frames.
  // Desktop's download routing, recorded on the file as `transfer`. The mock
  // cannot run yt-dlp; it always fetches asset_url (Desktop's native fallback).
  function transferFor(file, metadata = {}) {
    const assetType = String(metadata.asset_type ?? '').toLowerCase();
    const directVideo = /\.(mp4|webm|mov|m4v)$/i.test(new URL(file.url).pathname);
    const sourceType = !directVideo && ['video', 'iframe'].includes(assetType) ? 'yt-dlp' : 'direct';
    return { source_type: sourceType, url: sourceType === 'yt-dlp' ? file.referrer_url ?? file.url : file.url };
  }

  async function simulateDownload(file, body) {
    file.transfer = transferFor(file, body.metadata);
    publish('download.queued', file);
    await delay(downloadDelayMs);
    file.download = { ...file.download, status: 'downloading', progress_percent: 50 };
    publish('download.progress', file);
    try {
      const headers = body.user_agent ? { 'User-Agent': body.user_agent } : {};
      const response = await fetch(file.url, { headers });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const bytes = Buffer.from(await response.arrayBuffer());
      const contentType = response.headers.get('content-type') ?? 'application/octet-stream';
      const extension = extensionFor(contentType, file.url);
      const stored = path.join(downloadsDir, `${file.filename}${extension}`);
      await fs.writeFile(stored, bytes);
      await delay(downloadDelayMs);
      file.downloaded_at = new Date().toISOString();
      file.stored = { path: stored, bytes: bytes.length, content_type: contentType };
      file.download = { ...file.download, status: 'completed', progress_percent: 100 };
    } catch (error) {
      file.download = { ...file.download, status: 'failed', error: error.message, error_code: 'DOWNLOAD_FAILED' };
    }
    publish('download.progress', file);
    events.emit('downloaded', file);
  }

  function publish(type, file) {
    publishFrame(type, {
      assetUrl: file.url, referrerUrl: file.referrer_url,
      file: { id: file.id, url: file.url, referrer_url: file.referrer_url, preview_url: file.preview_url },
      reaction: file.reaction ? { type: file.reaction } : null, download: downloadPayload(file) });
  }

  function publishFrame(type, data) {
    const frame = { sequence: ++sequence, type, occurred_at: new Date().toISOString(), data };
    for (const socket of sockets) socket.send(JSON.stringify(frame));
  }

  async function mockControl(url, response) {
    if (url.pathname.endsWith('/state')) {
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify(snapshot(), null, 2));
      return;
    }
    const fileMatch = /\/__mock\/files\/(\d+)$/.exec(url.pathname);
    const file = fileMatch ? files.get(Number(fileMatch[1])) : null;
    if (file?.stored) {
      response.writeHead(200, { 'Content-Type': file.stored.content_type });
      response.end(await fs.readFile(file.stored.path));
      return;
    }
    if (url.pathname === '/__mock' || url.pathname === '/__mock/') {
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      response.end(renderMockLog(snapshot()));
      return;
    }
    response.writeHead(404);
    response.end();
  }

  function snapshot() {
    return {
      runtimeId, downloadsDir,
      requests: log.map(entry => ({ ...entry, headers: { ...entry.headers, authorization: entry.headers.authorization ? 'Bearer [redacted]' : undefined } })),
      files: [...files.values()].map(file => ({ ...file })),
      unexpected: [...unexpected],
    };
  }

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
  return {
    origin, port: server.address().port, runtimeId, downloadsDir, log, files, unexpected,
    snapshot,
    setVideoDownload: siteProfiles.setVideoDownload,
    reactions: () => log.filter(entry => entry.path === '/v1/reactions').map(entry => entry.body),
    connected: () => sockets.size ? Promise.resolve() : once(events, 'connected'),
    setOffline(value) {
      offline = value;
      if (offline) {
        tickets.clear();
        for (const socket of sockets) socket.terminate();
      }
    },
    nextReaction: () => once(events, 'reaction').then(([value]) => value),
    nextDownload: (predicate = () => true) => new Promise(resolve => {
      const listener = file => { if (predicate(file)) { events.off('downloaded', listener); resolve(file); } };
      events.on('downloaded', listener);
    }),
    async close() {
      for (const socket of sockets) socket.terminate();
      await new Promise(resolve => websocket.close(resolve));
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    },
  };
}

function setRating(file, rating) {
  file.content_rating = rating;
  file.content_rating_revision = (file.content_rating_revision ?? 0) + 1;
}

function ratingPayload(file) {
  return { content_rating: file.content_rating ?? null, content_rating_revision: file.content_rating_revision ?? null };
}

async function readJson(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  if (!chunks.length) return undefined;
  return JSON.parse(Buffer.concat(chunks).toString());
}

function pickHeaders(headers) {
  return Object.fromEntries(['authorization', 'x-atlas-client-id', 'idempotency-key', 'x-atlas-request-id', 'origin', 'content-type']
    .filter(name => headers[name] !== undefined).map(name => [name, headers[name]]));
}

function httpUrl(value) {
  try {
    const url = new URL(String(value).trim());
    return ['http:', 'https:'].includes(url.protocol) && url.hostname !== '';
  } catch {
    return false;
  }
}

function randomBasename() {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  return [...randomBytes(40)].map(byte => alphabet[byte % alphabet.length]).join('');
}

function extensionFor(contentType, url) {
  const known = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/gif': '.gif', 'image/webp': '.webp',
    'image/svg+xml': '.svg', 'application/pdf': '.pdf', 'text/html': '.html', 'video/webm': '.webm', 'video/mp4': '.mp4',
    'audio/ogg': '.ogg', 'audio/mpeg': '.mp3' };
  const fromType = known[contentType.split(';')[0].trim()];
  return fromType ?? (path.extname(new URL(url).pathname) || '.bin');
}

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}
