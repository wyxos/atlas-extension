import { createDesktopContractError } from '../shared/desktop-contract.js';
import { cookieAccessFailureDetails } from '../shared/browser-session-error.js';

export async function collectReactionRuntimeContext(message, options = {}) {
  options.assertPageActive?.();
  const context = {};
  const userAgent = normalizeUserAgent(options.userAgent ?? globalThis.navigator?.userAgent);

  if (userAgent !== null) {
    context.user_agent = userAgent;
  }

  if (message?.reactionType === 'blacklist') {
    return context;
  }

  const scope = await resolveCookieScope(options);
  options.assertPageActive?.();
  const urlAllowed = options.urlAllowed ?? (() => true);
  const urls = reactionCookieUrls(message).filter(urlAllowed);
  const requestHeaders = (options.requestCapture?.snapshot(options.tabId, urls, {
    frameId: options.frameId ?? 0, documentId: options.documentId,
  }) ?? []).filter(record => urlAllowed(record.url));
  const cookies = await collectCookiesForUrls([...urls, ...requestHeaders.map(record => record.url)], { ...options, scope });
  options.assertPageActive?.();

  if (cookies.length > 0) {
    context.cookies = cookies;
  }
  context.browser_session = {
    version: 1,
    captured_at: Math.floor((options.now?.() ?? Date.now()) / 1000),
    cookie_scope: {
      partition_supported: Boolean(scope.partitionKey),
      ...(scope.partitionKey ? {
        top_level_site: scope.partitionKey.topLevelSite,
        ...(typeof scope.partitionKey.hasCrossSiteAncestor === 'boolean'
          ? { has_cross_site_ancestor: scope.partitionKey.hasCrossSiteAncestor } : {}),
      } : {}),
    },
    request_headers: requestHeaders,
  };
  if (new globalThis.TextEncoder().encode(JSON.stringify(context)).length > 256 * 1024) {
    throw sessionError('BROWSER_SESSION_TOO_LARGE', 'The browser session exceeds supported limits.');
  }

  return context;
}

export async function collectCookiesForUrls(urls, options = {}) {
  const normalizedUrls = uniqueCookieUrls(urls);

  if (normalizedUrls.length === 0) {
    return [];
  }

  const scope = options.scope ?? await resolveCookieScope(options);
  options.assertPageActive?.();
  const cookieLists = await Promise.all(normalizedUrls.flatMap(url => [
    readCookiesForUrl({ url, ...(scope.storeId ? { storeId: scope.storeId } : {}) }, options.chromeApi ?? globalThis.chrome),
    ...(scope.partitionKey ? [readCookiesForUrl({ url, storeId: scope.storeId, partitionKey: scope.partitionKey },
      options.chromeApi ?? globalThis.chrome)] : []),
  ]));
  const byKey = new Map();
  const candidates = cookieLists.flat().filter(cookie => {
    const partition = cookie.partition_key;
    return !partition || (scope.partitionKey && partition.top_level_site === scope.partitionKey.topLevelSite
      && partition.has_cross_site_ancestor === scope.partitionKey.hasCrossSiteAncestor);
  });
  const baseKey = cookie => JSON.stringify([cookie.domain, cookie.path, cookie.name]);
  // Keep the existing frame-partition preference across all host/domain scopes
  // in a base group before flattening into a downloader's unpartitioned jar.
  const partitionedKeys = new Set(candidates.filter(cookie => cookie.partition_key).map(baseKey));
  for (const cookie of candidates) {
    if (!cookie.partition_key && partitionedKeys.has(baseKey(cookie))) continue;
    // Chromium keeps host-only and domain cookies as distinct identities.
    // Normalizing the leading dot must not collapse their different scopes.
    const key = JSON.stringify([cookie.domain, cookie.path, cookie.name, cookie.host_only]);
    const previous = byKey.get(key);
    if (previous && cookieKey(previous) !== cookieKey(cookie)) {
      const cookieFlags = [['secure', 'SECURE'], ['http_only', 'HTTP_ONLY'], ['host_only', 'HOST_ONLY']]
        .filter(([field]) => previous[field] !== cookie[field]).map(([, flag]) => flag);
      throw sessionError('BROWSER_SESSION_AMBIGUOUS', 'The browser returned conflicting session cookies. Refresh the page and retry.', {
        reason: previous.value !== cookie.value ? 'COOKIE_VALUE_CONFLICT' : 'COOKIE_SECURITY_ATTRIBUTE_CONFLICT',
        ...(previous.value === cookie.value && cookieFlags.length ? { cookieFlags } : {}),
      });
    }
    byKey.set(key, cookie);
  }

  const result = [...byKey.values()];
  if (result.length > 300 || new globalThis.TextEncoder().encode(JSON.stringify(result)).length > 256 * 1024) {
    throw sessionError('BROWSER_SESSION_TOO_LARGE', 'The browser session exceeds supported limits.');
  }
  return result;
}

async function resolveCookieScope(options) {
  const chromeApi = options.chromeApi ?? globalThis.chrome;
  if (!Number.isInteger(options.tabId)) {
    if (options.requireTab === true) throw sessionError('BROWSER_SESSION_UNAVAILABLE', 'The originating browser tab is unavailable.');
    return {};
  }
  const stores = await chromeCookieCall(chromeApi, 'getAllCookieStores');
  options.assertPageActive?.();
  const store = Array.isArray(stores) ? stores.find(value => value.tabIds?.includes(options.tabId)) : null;
  if (!store || typeof store.id !== 'string' || !store.id) {
    throw sessionError('BROWSER_SESSION_UNAVAILABLE', 'The originating browser cookie store is unavailable. Refresh the page and retry.');
  }
  let partitionKey;
  if (typeof chromeApi?.cookies?.getPartitionKey === 'function') {
    try {
      const result = await chromeApi.cookies.getPartitionKey({ tabId: options.tabId, frameId: options.frameId ?? 0,
        ...(options.documentId ? { documentId: options.documentId } : {}),
      });
      partitionKey = result?.partitionKey;
      if (!partitionKey || typeof partitionKey.topLevelSite !== 'string' || !partitionKey.topLevelSite) throw new Error();
    } catch (error) {
      throw sessionError('BROWSER_SESSION_UNAVAILABLE', 'The browser cookie partition is unavailable. Refresh the page and retry.',
        cookieAccessFailureDetails(error));
    }
  }
  return { storeId: store.id, partitionKey };
}

function sessionError(code, message, details) { return createDesktopContractError(code, message, true, details); }

function chromeCookieCall(chromeApi, method, details) {
  return new Promise((resolve, reject) => {
    if (typeof chromeApi?.cookies?.[method] !== 'function') {
      reject(sessionError('BROWSER_SESSION_UNAVAILABLE', 'Browser cookie access is unavailable. Check extension permissions and retry.'));
      return;
    }
    const done = value => {
      if (chromeApi.runtime?.lastError || !Array.isArray(value)) {
        reject(sessionError('BROWSER_SESSION_UNAVAILABLE', 'Browser cookies could not be read. Check extension permissions and retry.',
          cookieAccessFailureDetails(chromeApi.runtime?.lastError)));
      } else resolve(value);
    };
    try {
      if (details === undefined) chromeApi.cookies[method](done);
      else chromeApi.cookies[method](details, done);
    } catch (error) {
      reject(sessionError('BROWSER_SESSION_UNAVAILABLE', 'Browser cookies could not be read. Check extension permissions and retry.',
        cookieAccessFailureDetails(error)));
    }
  });
}

function reactionCookieUrls(message) {
  if (message?.type === 'atlas-extension.asset-reaction-batch') {
    return (message.items ?? []).flatMap((item) => [
      item?.asset?.source,
      item?.referrerUrl,
    ]);
  }

  return [
    message?.asset?.source,
    message?.referrerUrl,
  ];
}

function uniqueCookieUrls(urls) {
  return [...new Set((urls ?? [])
    .map((url) => normalizeCookieUrl(url))
    .filter((url) => url !== null))];
}

function normalizeCookieUrl(value) {
  if (typeof value !== 'string') {
    return null;
  }

  const trimmed = value.trim();

  if (trimmed === '') {
    return null;
  }

  try {
    const url = new URL(trimmed);

    if (!['http:', 'https:'].includes(url.protocol)) {
      return null;
    }

    url.hash = '';

    return url.href;
  } catch {
    return null;
  }
}

async function readCookiesForUrl(details, chromeApi) {
  return (await chromeCookieCall(chromeApi, 'getAll', details))
    .map(cookie => mapRuntimeCookie(cookie)).filter(cookie => cookie !== null);
}

function mapRuntimeCookie(cookie) {
  const name = typeof cookie?.name === 'string' ? cookie.name.trim() : '';
  const value = typeof cookie?.value === 'string' ? cookie.value : '';
  const domain = typeof cookie?.domain === 'string'
    ? cookie.domain.trim().toLowerCase().replace(/^\.+/, '')
    : '';
  const path = normalizeCookiePath(cookie?.path);
  const expiresAt = typeof cookie?.expirationDate === 'number' && Number.isFinite(cookie.expirationDate)
    ? Math.floor(cookie.expirationDate)
    : null;

  if (name === '' || domain === '') {
    return null;
  }

  return {
    domain,
    expires_at: expiresAt,
    host_only: cookie?.hostOnly === true,
    http_only: cookie?.httpOnly === true,
    name,
    path,
    secure: cookie?.secure === true,
    value,
    ...(cookie.partitionKey ? { partition_key: {
      top_level_site: cookie.partitionKey.topLevelSite,
      ...(typeof cookie.partitionKey.hasCrossSiteAncestor === 'boolean'
        ? { has_cross_site_ancestor: cookie.partitionKey.hasCrossSiteAncestor } : {}),
    } } : {}),
  };
}

function normalizeCookiePath(value) {
  const path = typeof value === 'string' && value.trim() !== ''
    ? value.trim()
    : '/';

  return path.startsWith('/') ? path : `/${path}`;
}

function cookieKey(cookie) {
  // Expiry may refresh between URL reads without changing the login or scope.
  // It is not a conflict; byKey retains the last collected cookie's expiry.
  return [
    cookie.domain,
    cookie.path,
    cookie.name,
    cookie.value,
    cookie.secure ? '1' : '0',
    cookie.http_only ? '1' : '0',
    cookie.host_only ? '1' : '0',
    JSON.stringify(cookie.partition_key ?? null),
  ].join('|');
}

function normalizeUserAgent(value) {
  if (typeof value !== 'string') {
    return null;
  }

  const trimmed = value.trim();

  return trimmed === '' ? null : trimmed;
}
