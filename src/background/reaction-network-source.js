import { normalizeSessionUrl } from './request-session-capture.js';

export function withReactionNetworkSource(message, capture, scope) {
  const asset = message.asset;
  if (!asset) return message;
  const { networkMediaCandidate } = asset;
  const original = { ...asset };
  delete original.networkMediaCandidate;
  delete original.networkMediaKind;
  // A stream reported by the page is only a lookup hint until this frame's
  // request has been verified. Never persist a stale or unobserved match.
  if (original.statusSource) delete original.matchIdentity;
  delete original.statusSource;
  const url = normalizeSessionUrl(networkMediaCandidate?.url);
  const kind = networkMediaCandidate?.kind;
  if (asset.type !== 'video' || !url || url === normalizeSessionUrl(message.referrerUrl)
    || !['direct', 'manifest'].includes(kind) || !capture.observedUrl(scope.tabId, url, scope)) {
    return { ...message, asset: original };
  }
  // The Desktop request will derive the widget rule from the verified URL.
  delete original.matchIdentity;
  return { ...message, asset: { ...original, source: url, networkMediaKind: kind } };
}
