import {
  assertDesktopChannel,
  assertDesktopProtocol,
  createDesktopContractError,
  defaultDesktopConnectionName,
  desktopBaseForChannel,
  resolveExtensionChannel,
} from '../shared/desktop-contract.js';
import { hasDesktopClientCredentials } from './desktop-connection-state.js';
import { desktopCapabilities, hasDesktopCapability } from '../shared/desktop-capabilities.js';
import { reactionDiagnosticCapability, reactionDiagnosticReasonCapability, reactionDiagnosticCookieFlagCapability, safeReactionDiagnostic } from '../shared/reaction-diagnostics.js';

const defaultRequestTimeoutMs = 15000;
const pairingRequestTimeoutMs = 5 * 60 * 1000;

export function createDesktopTransport(options = {}) {
  const channel = resolveExtensionChannel(options.channel);
  const baseUrl = options.baseUrl ?? desktopBaseForChannel(channel);
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const runtime = options.runtime ?? globalThis.chrome?.runtime;

  async function hello(requestOptions = {}) {
    const data = await request('/v1/hello', {
      ...requestOptions,
      authenticated: false,
      method: 'GET',
    });

    assertDesktopChannel(data, channel);
    assertDesktopProtocol(data);
    return data;
  }

  async function pair(requestOptions = {}) {
    await hello({ signal: requestOptions.signal });

    return request('/v1/pairings', {
      authenticated: false,
      body: {
        browser: detectBrowser(),
        client_name: requestOptions.connectionName ?? defaultDesktopConnectionName,
        expected_channel: channel,
        extension_origin: resolveExtensionOrigin(runtime),
        extension_version: runtime?.getManifest?.()?.version ?? 'unknown',
      },
      method: 'POST',
      signal: requestOptions.signal,
      timeoutMs: requestOptions.timeoutMs ?? pairingRequestTimeoutMs,
    });
  }

  function connectionName(credentials, name) {
    return request(`/v1/pairings/${encodeURIComponent(credentials.clientId)}`, {
      credentials,
      ...(name === undefined ? { method: 'GET' } : { method: 'PUT', body: { client_name: name } }),
    });
  }

  async function unpair(credentials, requestOptions = {}) {
    requireCredentials(credentials);
    return request(`/v1/pairings/${encodeURIComponent(credentials.clientId)}`, {
      ...requestOptions,
      credentials,
      method: 'DELETE',
      mutation: true,
    });
  }

  function resolveBrowserPages(credentials, body, requestOptions = {}) {
    return request('/v1/browser/resolve', { ...requestOptions, credentials, body, method: 'POST' });
  }

  function openBrowserContainer(credentials, body, requestOptions = {}) {
    requireBackgroundOpenCapability(credentials, body?.activate);
    if (!hasDesktopCapability(credentials, desktopCapabilities.browserContainerActions)) {
      throw createDesktopContractError('DESKTOP_CAPABILITY_REQUIRED', 'Update Atlas Desktop to open provider feeds.', false);
    }
    return request('/v1/browser/open-container', { ...requestOptions, credentials, body,
      method: 'POST', mutation: true });
  }

  function runtimePolicy(credentials, requestOptions = {}) {
    return request('/v1/runtime-policy', {
      ...requestOptions,
      credentials,
      method: 'GET',
    });
  }

  function updateWidgetPlacement(credentials, body, requestOptions = {}) {
    return request('/v1/runtime-policy/widget-placement', {
      ...requestOptions,
      body,
      credentials,
      method: 'PUT',
      mutation: true,
    });
  }

  function updateCloseTabMode(credentials, body, requestOptions = {}) {
    return request('/v1/runtime-policy/close-tab-mode', {
      ...requestOptions,
      body,
      credentials,
      method: 'PUT',
      mutation: true,
    });
  }

  function updateVideoDownload(credentials, body, requestOptions = {}) {
    return request('/v1/runtime-policy/video-download', {
      ...requestOptions,
      body,
      credentials,
      method: 'PUT',
      mutation: true,
    });
  }

  function updateBatchProviderPreference(credentials, body, requestOptions = {}) {
    return request('/v1/runtime-policy/batch-provider-preference', {
      ...requestOptions,
      body,
      credentials,
      method: 'PUT',
      mutation: true,
    });
  }

  function assetStatuses(credentials, body, requestOptions = {}) {
    return request('/v1/assets/status', {
      ...requestOptions,
      body,
      credentials,
      method: 'POST',
    });
  }

  function reaction(credentials, body, requestOptions = {}) {
    requireBrowserSessionCapability(credentials, body);
    if (body.content_rating) requireRatingCapability(credentials);
    return request('/v1/reactions', {
      ...requestOptions,
      body,
      credentials,
      method: 'POST',
      mutation: true,
    });
  }

  function reactionBatch(credentials, body, requestOptions = {}) {
    requireBrowserSessionCapability(credentials, body);
    if (body.items?.some(item => item.content_rating)) requireRatingCapability(credentials);
    return request('/v1/reactions/batch', {
      ...requestOptions,
      body,
      credentials,
      method: 'POST',
      mutation: true,
    });
  }

  function deleteFile(credentials, fileId, requestOptions = {}) {
    return request(`/v1/files/${normalizeFileId(fileId)}`, {
      ...requestOptions,
      body: {
        also_delete_record: true,
        also_from_disk: true,
      },
      credentials,
      method: 'DELETE',
      mutation: true,
    });
  }

  function rateFile(credentials, fileId, contentRating) {
    requireRatingCapability(credentials);
    return request(`/v1/files/${normalizeFileId(fileId)}/content-rating`, {
      body: { content_rating: contentRating },
      credentials,
      method: 'PATCH',
      mutation: true,
    });
  }

  function cancelDownload(credentials, fileId) {
    if (!hasDesktopCapability(credentials, desktopCapabilities.downloadCancel)) {
      throw createDesktopContractError('DESKTOP_CAPABILITY_REQUIRED', 'Update Atlas Desktop to cancel downloads from the browser.', false);
    }
    return request(`/v1/files/${normalizeFileId(fileId)}/cancel-download`, {
      credentials,
      method: 'POST',
      mutation: true,
    });
  }

  function openFile(credentials, fileId, requestOptions = {}) {
    requireBackgroundOpenCapability(credentials, requestOptions.activate);
    return request(`/v1/files/${normalizeFileId(fileId)}/open${requestOptions.activate === false ? '?activate=false' : ''}`, {
      ...requestOptions,
      credentials,
      method: 'POST',
      mutation: true,
    });
  }

  function applyAssetMatchRule(credentials, body, requestOptions = {}) {
    return request('/v1/asset-match-rules/apply', {
      ...requestOptions,
      body,
      credentials,
      method: 'POST',
      mutation: true,
    });
  }

  function eventTicket(credentials, afterSequence, requestOptions = {}) {
    return request('/v1/events/tickets', {
      ...requestOptions,
      body: { after_sequence: normalizeSequence(afterSequence) },
      credentials,
      method: 'POST',
      mutation: true,
    });
  }

  function diagnosticProbe(credentials, probeId, requestOptions = {}) {
    return request('/v1/diagnostics/event-probes', {
      ...requestOptions,
      body: { probe_id: probeId },
      credentials,
      method: 'POST',
      mutation: true,
    });
  }

  async function reactionFailure(credentials, failure) {
    const event = safeReactionDiagnostic(failure);
    if (!event) throw createDesktopContractError('INVALID_DIAGNOSTIC_REPORT', 'The diagnostic report is invalid.', false);
    // Older Desktop builds reject unknown fields. Keep local reasons, but send
    // them only after the receiving Desktop explicitly advertises support.
    const body = { ...event };
    if (!hasDesktopCapability(credentials, reactionDiagnosticReasonCapability)) delete body.reason;
    if (!body.reason || !hasDesktopCapability(credentials, reactionDiagnosticCookieFlagCapability)) delete body.cookieFlags;
    return request('/v1/diagnostics/reaction-failures', { credentials,
      body, method: 'POST' });
  }

  async function request(path, requestOptions = {}) {
    if (typeof fetchImpl !== 'function') {
      throw createDesktopContractError('DESKTOP_OFFLINE', 'Atlas Desktop is not reachable.', true);
    }

    const authenticated = requestOptions.authenticated !== false;
    const credentials = requestOptions.credentials;

    if (authenticated) {
      requireCredentials(credentials);
    }

    const controller = typeof globalThis.AbortController === 'function'
      ? new globalThis.AbortController()
      : null;
    const timeoutMs = requestOptions.timeoutMs ?? defaultRequestTimeoutMs;
    const timeoutId = controller === null ? null : globalThis.setTimeout(() => {
      controller.abort(createDesktopContractError('DESKTOP_TIMEOUT', 'Atlas Desktop did not respond in time.', true));
    }, timeoutMs);
    const signal = combineAbortSignals(controller?.signal, requestOptions.signal);

    try {
      const response = await fetchImpl(`${baseUrl}${path}`, {
        ...(requestOptions.body === undefined ? {} : { body: JSON.stringify(requestOptions.body) }),
        headers: buildHeaders({
          body: requestOptions.body,
          credentials,
          requestId: hasDesktopCapability(credentials, reactionDiagnosticCapability) ? requestOptions.requestId : null,
          idempotencyKey: requestOptions.mutation === true
            ? requestOptions.idempotencyKey ?? randomId()
            : null,
        }),
        method: requestOptions.method ?? 'GET',
        signal,
      });
      const envelope = await readEnvelope(response);

      if (!response.ok || envelope.ok !== true) {
        throw errorFromEnvelope(envelope, response.status);
      }

      return envelope.data ?? {};
    } catch (error) {
      if (error?.code) {
        if (requestOptions.requestId && !error.requestId) error.requestId = requestOptions.requestId;
        throw error;
      }

      if (signal?.aborted) {
        const reason = signal.reason;
        throw reason?.code
          ? reason
          : createDesktopContractError('REQUEST_CANCELLED', 'Atlas Desktop request was cancelled.', true);
      }

      throw createDesktopContractError('DESKTOP_OFFLINE', 'Atlas Desktop is not reachable.', true, undefined, requestOptions.requestId);
    } finally {
      if (timeoutId !== null) {
        globalThis.clearTimeout(timeoutId);
      }
    }
  }

  return {
    applyAssetMatchRule,
    assetStatuses,
    baseUrl,
    cancelDownload,
    channel,
    connectionName,
    deleteFile,
    diagnosticProbe,
    eventTicket,
    hello,
    openFile,
    openBrowserContainer,
    pair,
    rateFile,
    reaction,
    reactionFailure,
    reactionBatch,
    request,
    runtimePolicy,
    resolveBrowserPages,
    unpair,
    updateBatchProviderPreference,
    updateCloseTabMode,
    updateVideoDownload,
    updateWidgetPlacement,
  };
}

function buildHeaders({ body, credentials, idempotencyKey, requestId }) {
  return {
    Accept: 'application/json',
    ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    ...(credentials ? {
      Authorization: `Bearer ${credentials.clientToken}`,
      'X-Atlas-Client-Id': credentials.clientId,
    } : {}),
    ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
    ...(requestId ? { 'X-Atlas-Request-Id': requestId } : {}),
  };
}

function requireCredentials(credentials) {
  if (!hasDesktopClientCredentials(credentials)) {
    throw createDesktopContractError('PAIRING_REQUIRED', 'Pair this extension with Atlas Desktop first.', false);
  }
}

async function readEnvelope(response) {
  let envelope;

  try {
    envelope = await response.json();
  } catch {
    throw createDesktopContractError('INVALID_RESPONSE', 'Atlas Desktop returned an invalid response.', true);
  }

  if (!envelope || typeof envelope !== 'object' || typeof envelope.ok !== 'boolean') {
    throw createDesktopContractError('INVALID_RESPONSE', 'Atlas Desktop returned an invalid response.', true);
  }

  return envelope;
}

function errorFromEnvelope(envelope, status) {
  const error = envelope?.error;
  return createDesktopContractError(
    typeof error?.code === 'string' ? error.code : `HTTP_${status}`,
    typeof error?.message === 'string' ? error.message : 'Atlas Desktop request failed.',
    error?.retryable === true,
    error?.details,
    envelope?.request_id,
  );
}

function normalizeFileId(value) {
  const fileId = Number(value);

  if (!Number.isInteger(fileId) || fileId <= 0) {
    throw createDesktopContractError('INVALID_FILE_ID', 'Atlas file id is required.', false);
  }

  return fileId;
}

function requireBackgroundOpenCapability(credentials, activate) {
  if (activate === false && !hasDesktopCapability(credentials, desktopCapabilities.backgroundTabOpen)) {
    throw createDesktopContractError('DESKTOP_CAPABILITY_REQUIRED',
      'Update Atlas Desktop and reconnect the extension to open background tabs.', false);
  }
}

function requireRatingCapability(credentials) {
  if (!hasDesktopCapability(credentials, desktopCapabilities.assetContentRating)) {
    throw createDesktopContractError('DESKTOP_CAPABILITY_REQUIRED', 'Update Atlas Desktop to save content ratings.', false);
  }
}

function requireBrowserSessionCapability(credentials, body) {
  if (body?.browser_session && !hasDesktopCapability(credentials, desktopCapabilities.browserAuthenticatedDownload)) {
    throw createDesktopContractError('DESKTOP_CAPABILITY_REQUIRED',
      'Update Atlas Desktop and reconnect the extension to send authenticated browser downloads.', false);
  }
}

function normalizeSequence(value) {
  const sequence = Number(value);
  return Number.isInteger(sequence) && sequence >= 0 ? sequence : 0;
}

function detectBrowser() {
  const userAgent = String(globalThis.navigator?.userAgent ?? '').toLowerCase();

  if (userAgent.includes('edg/')) {
    return 'edge';
  }

  if (userAgent.includes('chrome/')) {
    return 'chrome';
  }

  return 'chromium';
}

function resolveExtensionOrigin(runtime) {
  let url;

  try {
    url = new URL(runtime?.getURL?.('') ?? '');
  } catch {
    throw createDesktopContractError(
      'INVALID_EXTENSION_IDENTITY',
      'Atlas Extension could not determine its browser identity.',
      false,
    );
  }

  if (
    !['chrome-extension:', 'moz-extension:'].includes(url.protocol)
    || url.hostname === ''
    || url.username !== ''
    || url.password !== ''
    || url.port !== ''
  ) {
    throw createDesktopContractError(
      'INVALID_EXTENSION_IDENTITY',
      'Atlas Extension could not determine its browser identity.',
      false,
    );
  }

  return `${url.protocol}//${url.hostname}`;
}

function randomId() {
  return globalThis.crypto?.randomUUID?.()
    ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function combineAbortSignals(primary, secondary) {
  if (!primary) {
    return secondary;
  }

  if (!secondary) {
    return primary;
  }

  if (typeof globalThis.AbortSignal?.any === 'function') {
    return globalThis.AbortSignal.any([primary, secondary]);
  }

  return secondary.aborted ? secondary : primary;
}
