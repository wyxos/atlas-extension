import { collectCookiesForUrls } from './reaction-runtime-context.js';

const maxUrls = 8;
const maxUrlLength = 2048;

// Desktop asks for the current cookies of a download's pages when the session
// it saved has expired. It sends page addresses without their queries.
export function validSessionRefreshRequest(frame) {
  return frame?.type === 'browser.session.refresh'
    && frame.sequence === undefined
    && typeof frame.requestId === 'string' && /^[0-9a-f-]{36}$/.test(frame.requestId)
    && Array.isArray(frame.urls) && frame.urls.length > 0 && frame.urls.length <= maxUrls
    && frame.urls.every(validPageUrl);
}

function validPageUrl(value) {
  if (typeof value !== 'string' || value.length > maxUrlLength) return false;
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && url.search === '' && !url.username && !url.password;
  } catch {
    return false;
  }
}

export function createSessionRefresh({
  urlAllowed = () => true,
  collectCookies = collectCookiesForUrls,
  userAgent = () => globalThis.navigator?.userAgent,
  chromeApi,
} = {}) {
  return async function refresh(frame) {
    const urls = frame.urls.filter(url => urlAllowed(url));
    let cookies = [];
    if (urls.length > 0) {
      try {
        // No tab: the browser's default cookie store, as a signed-in visit uses.
        cookies = await collectCookies(urls, chromeApi ? { chromeApi } : {});
      } catch {
        cookies = [];
      }
    }
    const agent = typeof userAgent() === 'string' ? userAgent().trim() : '';
    return {
      type: 'browser.session.refreshed',
      requestId: frame.requestId,
      cookies,
      ...(agent ? { userAgent: agent } : {}),
    };
  };
}
